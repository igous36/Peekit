use std::fs::File;
use std::io::{self, Write};
use std::path::Path;

// A preview and an export can request the same cache key concurrently.
// Each producer owns its staging file until the complete image is ready.
pub fn publish(path: &Path, encode: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let dir = path.parent().ok_or_else(|| io::Error::other("路径没有上级目录"))?;
    let mut staged = tempfile::Builder::new().suffix(".tmp").tempfile_in(dir)?;
    encode(staged.as_file_mut())?;
    staged.persist(path).map(|_| ()).map_err(|err| err.error)
}

pub fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    publish(path, |file| file.write_all(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encoding_failure_keeps_previous_image() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("image.png");
        write(&path, b"old").unwrap();
        let result = publish(&path, |file| {
            file.write_all(b"partial")?;
            Err(io::Error::other("encoder failed"))
        });
        assert!(result.is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn overlapping_producers_use_separate_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preview.webp");
        publish(&path, |file| {
            file.write_all(b"first")?;
            write(&path, b"second")?;
            assert_eq!(std::fs::read(&path)?, b"second");
            file.write_all(b"-complete")
        }).unwrap();
        assert_eq!(std::fs::read(path).unwrap(), b"first-complete");
    }
}
