// Adds folders and files to the asset protocol scope

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

pub fn allow(app: &AppHandle, path: &Path, directory: bool) {
    add(app, path, directory);
    if let Some(real) = real_path_if_different(path) {
        add(app, &real, directory);
    }
}

pub fn allow_real_file(app: &AppHandle, path: &Path) {
    if let Some(real) = real_path_if_different(path) {
        add(app, &real, false);
    }
}

fn add(app: &AppHandle, p: &Path, directory: bool) {
    let scope = app.asset_protocol_scope();
    let r = if directory { scope.allow_directory(p, true) } else { scope.allow_file(p) };
    if let Err(e) = r {
        eprintln!("asset 访问范围加入 {} 失败: {e}", p.display());
    }
}

fn real_path_if_different(path: &Path) -> Option<PathBuf> {
    let real = std::fs::canonicalize(path).ok()?;
    let plain = strip_verbatim(&real);
    let same = plain.to_string_lossy().eq_ignore_ascii_case(path.to_string_lossy().trim_end_matches(['\\', '/']));
    if same { None } else { Some(real) }
}

fn strip_verbatim(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => p.to_path_buf(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_verbatim_disk_prefix_only() {
        assert_eq!(strip_verbatim(Path::new(r"\\?\C:\a\b.webp")), PathBuf::from(r"C:\a\b.webp"));
        assert_eq!(strip_verbatim(Path::new(r"\\?\UNC\srv\share")), PathBuf::from(r"\\?\UNC\srv\share"));
        assert_eq!(strip_verbatim(Path::new(r"D:\x")), PathBuf::from(r"D:\x"));
    }

    #[test]
    fn same_path_is_not_reported() {
        let dir = std::env::temp_dir().join(format!("peekit-scope-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let plain = strip_verbatim(&std::fs::canonicalize(&dir).unwrap());
        assert!(real_path_if_different(&plain).is_none());
        assert!(real_path_if_different(&dir.join("不存在.webp")).is_none());
        std::fs::remove_dir_all(&dir).ok();
    }
}
