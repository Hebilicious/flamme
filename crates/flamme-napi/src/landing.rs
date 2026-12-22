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
        "compare" => {
            let bytes = fs::read(path).map_err(|error| (op, error))?;
            if String::from_utf8_lossy(&bytes) == value {
                Ok(())
            } else {
                Err((op, io::ErrorKind::Other.into()))
            }
        }
        "open" => {
            let mut file = fs::File::create(path).map_err(|error| (op, error))?;
            file.write_all(value.as_bytes())
                .map_err(|error| ("write", error))?;
            close_file(file).map_err(|error| ("close", error))
        }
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
