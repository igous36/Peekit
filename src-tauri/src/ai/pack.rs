// Downloads and verifies the AI module files

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

pub const PACK: &str = "siglip2-1";
const BASE_URL: &str = "https://github.com/igous36/Peekit/releases/download/ai-siglip2-1";
const MARKER: &str = "installed";
const REMOVED: &str = "removed";

pub struct PackFile {
    pub name: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

pub const FILES: &[PackFile] = &[
    PackFile { name: "vcruntime140.dll", size: 124544, sha256: "d5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066" },
    PackFile { name: "vcruntime140_1.dll", size: 49792, sha256: "1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f" },
    PackFile { name: "msvcp140.dll", size: 557728, sha256: "0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9" },
    PackFile { name: "msvcp140_1.dll", size: 35952, sha256: "bfad5aef4c63a669e3c140655cdfdf395b6c979b400a447bd5dcb65ed8826c3d" },
    PackFile { name: "onnxruntime.dll", size: 16021504, sha256: "cf96b2b7de5328adafe79f9b1d818abdc04931cbcb39c6a6c9ae2ddc872ef63b" },
    PackFile { name: "siglip2-tokenizer.json", size: 34363039, sha256: "cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322" },
    PackFile { name: "siglip2-vision-uint8.onnx", size: 94553333, sha256: "5f2b401c1a4fc095702a5d45348e17ad46c4f87064085365b43c6e8eaa5c0070" },
    PackFile { name: "siglip2-text-int8.onnx", size: 283438275, sha256: "3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400" },
];

pub const RUNTIME_DEPS: &[&str] = &["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "msvcp140_1.dll"];
pub const RUNTIME: &str = "onnxruntime.dll";
pub const TOKENIZER: &str = "siglip2-tokenizer.json";
pub const VISION: &str = "siglip2-vision-uint8.onnx";
pub const TEXT: &str = "siglip2-text-int8.onnx";

pub fn total_size() -> u64 {
    FILES.iter().map(|f| f.size).sum()
}

pub const SUPPORTED: bool = cfg!(all(windows, target_arch = "x86_64"));

pub fn root(app_local_data: &Path) -> PathBuf {
    app_local_data.join("ai")
}

pub fn dir(app_local_data: &Path) -> PathBuf {
    root(app_local_data).join(PACK)
}

pub fn index_path(app_local_data: &Path) -> PathBuf {
    root(app_local_data).join(format!("{PACK}-index.bin"))
}

pub fn installed(dir: &Path) -> bool {
    dir.join(MARKER).exists()
        && FILES.iter().all(|f| std::fs::metadata(dir.join(f.name)).map(|m| m.len() == f.size).unwrap_or(false))
}

pub fn cleanup(app_local_data: &Path) {
    let root = root(app_local_data);
    let Ok(entries) = std::fs::read_dir(&root) else { return };
    for e in entries.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if p.is_dir() && (name != PACK || p.join(REMOVED).exists()) {
            let _ = std::fs::remove_dir_all(&p);
        } else if p.is_file() && name.ends_with("-index.bin") && name != format!("{PACK}-index.bin") {
            let _ = std::fs::remove_file(&p);
        }
    }
}

pub fn remove(app_local_data: &Path) -> Result<(), String> {
    let dir = dir(app_local_data);
    let _ = std::fs::remove_file(index_path(app_local_data));
    if !dir.exists() {
        return Ok(());
    }
    if std::fs::remove_dir_all(&dir).is_err() {
        std::fs::write(dir.join(REMOVED), b"").map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(dir.join(MARKER));
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for e in entries.flatten() {
                if e.file_name() != REMOVED {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
    }
    Ok(())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub async fn download(dir: &Path, cancel: &AtomicBool, mut progress: impl FnMut(u64, u64)) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(dir.join(REMOVED));
    let base = std::env::var("PEEKIT_AI_BASE").unwrap_or_else(|_| BASE_URL.to_string());
    let base = base.trim_end_matches('/');
    let total = total_size();
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut before = 0u64;
    let mut last = Instant::now() - Duration::from_secs(1);
    for f in FILES {
        let dest = dir.join(f.name);
        if std::fs::metadata(&dest).map(|m| m.len() == f.size).unwrap_or(false) {
            before += f.size;
            continue;
        }
        let part = dir.join(format!("{}.part", f.name));
        let mut hasher = Sha256::new();
        let mut have = 0u64;
        if let Ok(mut file) = std::fs::File::open(&part) {
            let mut buf = vec![0u8; 1 << 20];
            loop {
                let n = file.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
                have += n as u64;
            }
        }
        if have > f.size {
            let _ = std::fs::remove_file(&part);
            hasher = Sha256::new();
            have = 0;
        }
        if have < f.size {
            let mut req = client.get(format!("{base}/{}", f.name));
            if have > 0 {
                req = req.header(reqwest::header::RANGE, format!("bytes={have}-"));
            }
            let mut resp = req.send().await.map_err(|e| format!("连接失败：{e}"))?;
            if have > 0 && resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
                hasher = Sha256::new();
                have = 0;
                let _ = std::fs::remove_file(&part);
            }
            if !resp.status().is_success() {
                return Err(format!("下载 {} 失败：HTTP {}", f.name, resp.status().as_u16()));
            }
            let mut out = std::fs::OpenOptions::new().create(true).append(true).open(&part).map_err(|e| e.to_string())?;
            while let Some(chunk) = resp.chunk().await.map_err(|e| format!("下载中断：{e}"))? {
                if cancel.load(Ordering::Relaxed) {
                    return Err("cancelled".into());
                }
                out.write_all(&chunk).map_err(|e| e.to_string())?;
                hasher.update(&chunk);
                have += chunk.len() as u64;
                if last.elapsed() >= Duration::from_millis(150) {
                    last = Instant::now();
                    progress(before + have.min(f.size), total);
                }
            }
            out.flush().map_err(|e| e.to_string())?;
        }
        let sum = hex(&hasher.finalize());
        if have != f.size || sum != f.sha256 {
            let _ = std::fs::remove_file(&part);
            return Err(format!("{} 校验失败，请重新下载", f.name));
        }
        std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
        before += f.size;
        progress(before, total);
    }
    std::fs::write(dir.join(MARKER), PACK).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_is_sane() {
        assert!(FILES.iter().all(|f| f.sha256.len() == 64 && f.size > 0));
        for name in RUNTIME_DEPS.iter().chain([RUNTIME, TOKENIZER, VISION, TEXT].iter()) {
            assert!(FILES.iter().any(|f| f.name == *name), "清单里缺 {name}");
        }
        assert!((400_000_000..460_000_000).contains(&total_size()));
    }

    #[test]
    fn cleanup_removes_old_and_removed_packs() {
        let base = std::env::temp_dir().join(format!("peekit-ai-pack-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let old = root(&base).join("clip-0");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(root(&base).join("clip-0-index.bin"), b"x").unwrap();
        let cur = dir(&base);
        std::fs::create_dir_all(&cur).unwrap();
        std::fs::write(cur.join("a.part"), b"x").unwrap();
        cleanup(&base);
        assert!(!old.exists());
        assert!(!root(&base).join("clip-0-index.bin").exists());
        assert!(cur.join("a.part").exists());
        std::fs::write(cur.join(REMOVED), b"").unwrap();
        cleanup(&base);
        assert!(!cur.exists());
        let _ = std::fs::remove_dir_all(&base);
    }
}
