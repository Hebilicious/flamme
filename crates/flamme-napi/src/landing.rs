//! Ordered compare, stage and rename over the final plugin snapshot.

use std::fs;
use std::io::{self, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use napi::bindgen_prelude::{AsyncTask, ClassInstance, Either, FnArgs, Function};
use napi::{Env, Task};
use napi_derive::napi;

use crate::{GeneratedTree, guarded_call};

#[napi(object, object_to_js = false)]
pub struct Output {
    pub path: String,
    pub source: Option<u32>,
    pub index: Option<u32>,
    pub text: Option<String>,
}

#[napi(object, object_from_js = false)]
pub struct Failure {
    pub index: u32,
    pub temporary: String,
    pub syscall: String,
    pub errno: Option<i32>,
    pub message: Option<String>,
}

#[napi(object, object_from_js = false)]
pub struct Outcome {
    pub written: Vec<u32>,
    pub failure: Option<Failure>,
}

pub struct Landing {
    entries: Vec<Output>,
    trees: Vec<Arc<Vec<String>>>,
    pid: u32,
}

/// Numbers temporaries across batches, so two runs in one process never share a name.
static TEMPORARIES: AtomicU32 = AtomicU32::new(1);

type HostFs<'a> = Function<'a, FnArgs<(String, u32, String, String)>, Option<String>>;

#[napi]
pub fn land(
    entries: Vec<Output>,
    trees: Vec<ClassInstance<'_, GeneratedTree>>,
    pid: u32,
    host: Option<HostFs<'_>>,
) -> napi::Result<Either<AsyncTask<Landing>, Outcome>> {
    let batch = Landing {
        entries,
        trees: trees.iter().map(|tree| Arc::clone(&tree.files)).collect(),
        pid,
    };
    for file in &batch.entries {
        if batch.contents(file).is_none() {
            return Err(napi::Error::from_reason("invalid generated file reference"));
        }
    }
    match host {
        Some(host) => guarded_call(|| Ok(Either::B(batch.write(Some(&host))))),
        None => Ok(Either::A(AsyncTask::new(batch))),
    }
}

impl Task for Landing {
    type Output = Outcome;
    type JsValue = Outcome;

    fn compute(&mut self) -> napi::Result<Outcome> {
        guarded_call(|| Ok(self.write(None)))
    }

    fn resolve(&mut self, _: Env, output: Outcome) -> napi::Result<Outcome> {
        Ok(output)
    }
}

/// Cached Linux parent directory listing and open directory fd for `O_TMPFILE` publication.
#[cfg(target_os = "linux")]
struct LinuxDirCache {
    dir: std::path::PathBuf,
    entries: Option<std::collections::HashSet<std::ffi::OsString>>,
    dir_fd: Option<OwnedDirFd>,
    tmpfile_supported: bool,
}

#[cfg(target_os = "linux")]
impl LinuxDirCache {
    fn open(dir: &std::path::Path) -> Self {
        let entries = fs::read_dir(dir).ok().and_then(|iter| {
            iter.map(|entry| entry.map(|item| item.file_name()))
                .collect::<io::Result<std::collections::HashSet<_>>>()
                .ok()
        });
        let dir_fd = OwnedDirFd::open(dir);
        Self {
            dir: dir.to_path_buf(),
            entries,
            tmpfile_supported: dir_fd.is_some(),
            dir_fd,
        }
    }

    fn may_exist(&self, name: &std::ffi::OsStr) -> bool {
        self.entries
            .as_ref()
            .is_none_or(|existing| existing.contains(name))
    }

    fn mark_present(&mut self, name: std::ffi::OsString) {
        if let Some(existing) = &mut self.entries {
            existing.insert(name);
        }
    }
}

impl Landing {
    fn contents<'a>(&'a self, file: &'a Output) -> Option<&'a str> {
        match file.source {
            Some(source) => self
                .trees
                .get(source as usize)?
                .get(file.index? as usize)
                .map(String::as_str),
            None => file.text.as_deref(),
        }
    }

    fn write(&self, host: Option<&HostFs<'_>>) -> Outcome {
        if host.is_some() {
            return self.write_host(host);
        }
        let mut written = Vec::with_capacity(self.entries.len());
        let mut failure = None;
        #[cfg(target_os = "linux")]
        let mut cached_dir: Option<LinuxDirCache> = None;
        for (index, file) in self.entries.iter().enumerate() {
            let contents = self.contents(file).expect("validated file reference");
            #[cfg(target_os = "linux")]
            {
                let path = std::path::Path::new(&file.path);
                if let (Some(parent), Some(file_name)) = (path.parent(), path.file_name()) {
                    let cache = match &mut cached_dir {
                        Some(existing) if existing.dir == parent => existing,
                        slot => slot.insert(LinuxDirCache::open(parent)),
                    };
                    if !cache.may_exist(file_name) && cache.tmpfile_supported {
                        match try_land_tmpfile(cache, file_name, contents) {
                            TmpfileResult::Written => {
                                written.push(index as u32);
                                cache.mark_present(file_name.to_os_string());
                                continue;
                            }
                            TmpfileResult::PublishedFailed(syscall, error) => {
                                written.push(index as u32);
                                cache.mark_present(file_name.to_os_string());
                                failure.get_or_insert_with(|| Failure {
                                    index: index as u32,
                                    temporary: file.path.clone(),
                                    syscall: syscall.into(),
                                    errno: error.raw_os_error(),
                                    message: error
                                        .raw_os_error()
                                        .is_none()
                                        .then(|| error.to_string()),
                                });
                                continue;
                            }
                            TmpfileResult::Failed(syscall, error) => {
                                if compare_native(&file.path, contents).is_ok() {
                                    cache.mark_present(file_name.to_os_string());
                                    continue;
                                }
                                failure.get_or_insert_with(|| Failure {
                                    index: index as u32,
                                    temporary: file.path.clone(),
                                    syscall: syscall.into(),
                                    errno: error.raw_os_error(),
                                    message: error
                                        .raw_os_error()
                                        .is_none()
                                        .then(|| error.to_string()),
                                });
                                continue;
                            }
                            TmpfileResult::Fallback => {}
                        }
                    }
                }
            }
            if compare_native(&file.path, contents).is_ok() {
                continue;
            }
            let counter = TEMPORARIES.fetch_add(1, Ordering::Relaxed);
            let temporary = format!("{}.{}-{counter}.tmp", file.path, self.pid);
            let result = write_temp_native(&temporary, contents)
                .and_then(|()| fs::rename(&temporary, &file.path).map_err(|error| ("rename", error)));
            match result {
                Ok(()) => {
                    written.push(index as u32);
                    #[cfg(target_os = "linux")]
                    {
                        let path = std::path::Path::new(&file.path);
                        if let (Some(cache), Some(file_name)) = (&mut cached_dir, path.file_name())
                            && path.parent() == Some(cache.dir.as_path())
                        {
                            cache.mark_present(file_name.to_os_string());
                        }
                    }
                }
                Err((syscall, error)) => {
                    let _ = fs::remove_file(&temporary);
                    failure.get_or_insert_with(|| Failure {
                        index: index as u32,
                        temporary,
                        syscall: syscall.into(),
                        errno: error.raw_os_error(),
                        message: error.raw_os_error().is_none().then(|| error.to_string()),
                    });
                }
            }
        }
        Outcome { written, failure }
    }

    fn write_host(&self, host: Option<&HostFs<'_>>) -> Outcome {
        let mut written = Vec::with_capacity(self.entries.len());
        let mut failure = None;
        let changed: Vec<_> = self
            .entries
            .iter()
            .enumerate()
            .filter_map(|(index, file)| {
                let contents = self.contents(file).expect("validated file reference");
                operate(host, index, "compare", &file.path, contents)
                    .is_err()
                    .then_some((index, &file.path, contents))
            })
            .collect();
        for (index, path, contents) in changed {
            let counter = TEMPORARIES.fetch_add(1, Ordering::Relaxed);
            let temporary = format!("{path}.{}-{counter}.tmp", self.pid);
            let result = operate(host, index, "open", &temporary, contents)
                .and_then(|()| operate(host, index, "rename", &temporary, path));
            match result {
                Ok(()) => written.push(index as u32),
                Err((syscall, error)) => {
                    let _ = operate(host, index, "remove", &temporary, "");
                    failure.get_or_insert_with(|| Failure {
                        index: index as u32,
                        temporary,
                        syscall: syscall.into(),
                        errno: error.raw_os_error(),
                        message: error.raw_os_error().is_none().then(|| error.to_string()),
                    });
                }
            }
        }
        Outcome { written, failure }
    }
}

/// Checks whether the existing file at `path` already matches `value`.
fn compare_native(path: &str, value: &str) -> Result<(), (&'static str, io::Error)> {
    let bytes = fs::read(path).map_err(|error| ("compare", error))?;
    if bytes == value.as_bytes()
        || (value.contains('\u{FFFD}') && String::from_utf8_lossy(&bytes) == value)
    {
        Ok(())
    } else {
        Err(("compare", io::ErrorKind::Other.into()))
    }
}

/// Creates, writes, and explicitly closes a temporary file before rename.
fn write_temp_native(path: &str, value: &str) -> Result<(), (&'static str, io::Error)> {
    let mut file = fs::File::create(path).map_err(|error| ("open", error))?;
    file.write_all(value.as_bytes())
        .map_err(|error| ("write", error))?;
    close_file(file).map_err(|error| ("close", error))
}

#[cfg(target_os = "linux")]
struct OwnedDirFd(i32);

#[cfg(target_os = "linux")]
impl OwnedDirFd {
    fn open(dir: &std::path::Path) -> Option<Self> {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        let c_path = CString::new(dir.as_os_str().as_bytes()).ok()?;
        let fd = unsafe {
            libc::open(
                c_path.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC,
            )
        };
        (fd >= 0).then_some(Self(fd))
    }
}

#[cfg(target_os = "linux")]
impl Drop for OwnedDirFd {
    fn drop(&mut self) {
        unsafe {
            libc::close(self.0);
        }
    }
}

#[cfg(target_os = "linux")]
enum TmpfileResult {
    Written,
    PublishedFailed(&'static str, io::Error),
    Failed(&'static str, io::Error),
    Fallback,
}

/// Atomically creates a brand-new file via Linux `O_TMPFILE` + `linkat` without inserting a
/// temporary directory entry, falling back to compare + `tmp + rename` on `EEXIST` or unsupported
/// filesystems.
#[cfg(target_os = "linux")]
fn try_land_tmpfile(
    cache: &mut LinuxDirCache,
    name: &std::ffi::OsStr,
    value: &str,
) -> TmpfileResult {
    use std::ffi::CString;
    use std::os::fd::FromRawFd;
    use std::os::unix::ffi::OsStrExt;

    let Some(dir_fd) = cache.dir_fd.as_ref().map(|owned| owned.0) else {
        cache.tmpfile_supported = false;
        return TmpfileResult::Fallback;
    };
    let Ok(c_name) = CString::new(name.as_bytes()) else {
        return TmpfileResult::Fallback;
    };
    let fd = unsafe {
        libc::openat(
            dir_fd,
            c".".as_ptr(),
            libc::O_WRONLY | libc::O_TMPFILE | libc::O_CLOEXEC,
            0o666,
        )
    };
    if fd < 0 {
        let error = io::Error::last_os_error();
        if matches!(
            error.raw_os_error(),
            Some(libc::EOPNOTSUPP | libc::EINVAL | libc::EISDIR | libc::ENOENT | libc::EPERM)
        ) {
            cache.tmpfile_supported = false;
        }
        return TmpfileResult::Fallback;
    }

    let mut file = unsafe { fs::File::from_raw_fd(fd) };
    if let Err(error) = file.write_all(value.as_bytes()) {
        drop(file);
        return TmpfileResult::Failed("write", error);
    }

    let proc_fd = format!("/proc/self/fd/{fd}\0");
    let linked = unsafe {
        libc::linkat(
            libc::AT_FDCWD,
            proc_fd.as_ptr().cast(),
            dir_fd,
            c_name.as_ptr(),
            libc::AT_SYMLINK_FOLLOW,
        )
    };
    if linked != 0 {
        let error = io::Error::last_os_error();
        drop(file);
        match error.raw_os_error() {
            Some(libc::EEXIST) => {
                cache.mark_present(name.to_os_string());
                return TmpfileResult::Fallback;
            }
            Some(libc::ENOENT | libc::EOPNOTSUPP | libc::EINVAL | libc::EPERM | libc::EACCES) => {
                cache.tmpfile_supported = false;
                return TmpfileResult::Fallback;
            }
            _ => return TmpfileResult::Failed("link", error),
        }
    }

    match close_file(file) {
        Ok(()) => TmpfileResult::Written,
        Err(error) => TmpfileResult::PublishedFailed("close", error),
    }
}

fn operate(
    host: Option<&HostFs<'_>>,
    index: usize,
    op: &'static str,
    path: &str,
    value: &str,
) -> Result<(), (&'static str, io::Error)> {
    if let Some(host) = host {
        let result = host.call(
            (
                op.to_owned(),
                index as u32,
                path.to_owned(),
                value.to_owned(),
            )
                .into(),
        );
        return match result {
            Ok(None) => Ok(()),
            Ok(Some(message)) => Err((op, io::Error::other(message))),
            Err(error) => Err((op, io::Error::other(error.to_string()))),
        };
    }
    match op {
        "compare" => compare_native(path, value),
        "open" => write_temp_native(path, value),
        "rename" => fs::rename(path, value).map_err(|error| (op, error)),
        "remove" => fs::remove_file(path).map_err(|error| (op, error)),
        _ => unreachable!(),
    }
}

/// File::drop discards close errors. Transfer the descriptor once and check close before rename.
/// An interrupted close has released the descriptor and is a success, as in libuv.
#[cfg(unix)]
fn close_file(file: fs::File) -> io::Result<()> {
    use std::os::fd::IntoRawFd;
    unsafe extern "C" {
        fn close(fd: i32) -> i32;
    }
    if unsafe { close(file.into_raw_fd()) } == 0 {
        return Ok(());
    }
    match io::Error::last_os_error() {
        error if error.kind() == io::ErrorKind::Interrupted => Ok(()),
        error => Err(error),
    }
}

#[cfg(not(unix))]
fn close_file(file: fs::File) -> io::Result<()> {
    drop(file);
    Ok(())
}
