//! Bidirectional `file://` URI and posix filesystem path helpers.

use flamme_core::offsets::to_posix;

/// Converts a filesystem path into a canonical `file://` URI.
pub fn path_to_uri(path: &str) -> String {
    let posix = to_posix(path);
    let normalized = if is_windows_drive_path(&posix) {
        format!("/{posix}")
    } else if posix.starts_with('/') {
        posix
    } else {
        format!("/{posix}")
    };
    let mut out = String::from("file://");
    for byte in normalized.bytes() {
        if is_uri_path_safe(byte) {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push(hex_upper(byte >> 4));
            out.push(hex_upper(byte & 0x0F));
        }
    }
    out
}

/// Converts a `file://` URI into a posix filesystem path.
pub fn uri_to_path(uri: &str) -> Option<String> {
    let stripped = uri.strip_prefix("file://")?;
    let path_part = match stripped.strip_prefix("localhost") {
        Some(rest) if rest.starts_with('/') => rest,
        _ => stripped,
    };
    let decoded = percent_decode(path_part)?;
    let posix = to_posix(&decoded);
    if posix.starts_with('/') && is_windows_drive_path(&posix[1..]) {
        return Some(posix[1..].to_string());
    }
    Some(posix)
}

/// Computes a project-relative posix path when `absolute` lies under `project_dir`.
pub fn relative_to_project(project_dir: &str, absolute: &str) -> String {
    let root = to_posix(project_dir).trim_end_matches('/').to_string();
    let target = to_posix(absolute);
    if let Some(rest) = target.strip_prefix(&format!("{root}/")) {
        return rest.to_string();
    }
    if target == root {
        return String::new();
    }
    target
}

/// Resolves a project-relative path against `project_dir` in posix form.
pub fn join_project_path(project_dir: &str, relative: &str) -> String {
    let posix_rel = to_posix(relative);
    if posix_rel.starts_with('/') || is_windows_drive_path(&posix_rel) {
        return posix_rel;
    }
    let root = to_posix(project_dir).trim_end_matches('/').to_string();
    let trimmed = posix_rel.trim_start_matches("./");
    format!("{root}/{trimmed}")
}

/// True when `path` begins with a Windows drive prefix (`C:/...`).
fn is_windows_drive_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'/' || bytes[2] == b'\\')
}

/// True for bytes left unencoded in `file://` path segments.
fn is_uri_path_safe(byte: u8) -> bool {
    byte.is_ascii_alphanumeric()
        || matches!(byte, b'/' | b'-' | b'_' | b'.' | b'~' | b':' | b'@' | b'+')
}

fn hex_upper(nibble: u8) -> char {
    match nibble {
        0..=9 => (b'0' + nibble) as char,
        10..=15 => (b'A' + (nibble - 10)) as char,
        _ => '0',
    }
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// Percent-decodes a UTF-8 URI path.
fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0usize;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
            {
                out.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_unix_paths_with_spaces_and_brackets() {
        let path = "/home/dev/my app/src/pages/[[id]]/+page.gql";
        let uri = path_to_uri(path);
        assert_eq!(
            uri,
            "file:///home/dev/my%20app/src/pages/%5B%5Bid%5D%5D/+page.gql"
        );
        assert_eq!(uri_to_path(&uri).as_deref(), Some(path));
    }

    #[test]
    fn round_trips_windows_drive_paths() {
        let uri = path_to_uri("C:\\work\\app\\src\\Info.gql");
        assert_eq!(uri, "file:///C:/work/app/src/Info.gql");
        assert_eq!(
            uri_to_path(&uri).as_deref(),
            Some("C:/work/app/src/Info.gql")
        );
    }
}
