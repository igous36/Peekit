//! 接入 Artikit（画师工具箱，github.com/igous36/artikit），2026-12-02。
//!
//! Peekit 自己单独用，Artikit 没装也完全不受影响。装了 Artikit 时：
//! - 启动时登记自己：公共目录 `apps/peekit.json`（exe 路径、磁贴尺寸），Artikit 主页上就能放 Peekit 的小组件
//! - 作品库变了时写一份作品摘要 `shared/peekit/feed.json`，缩略图复制到 `shared/peekit/thumbs/`
//!   （摘要由前端 data/artikit-feed.ts 算，这里只写盘）
//! - Artikit 点小组件时带参数启动 Peekit：`--open-work <id>`、`--open-board <id>`、`--pin-work <id>`。
//!   Peekit 是单实例的（tauri-plugin-single-instance）：已经开着就把参数转给开着的那个，前端跳过去
//!
//! 公共目录和 Artikit 仓库 crates/artikit-link 一致：Windows `%APPDATA%\Artikit`，macOS `~/Library/Application Support/Artikit`，
//! Linux `~/.local/share/Artikit`；环境变量 `ARTIKIT_HOME` 可以改。格式很小，这里直接写 JSON，不依赖那个仓库。
//! 所有写入都是“先写临时文件再改名”，Artikit 不会读到写了一半的文件。

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

const ID: &str = "peekit";
/// 摘要的大小上限（和 Artikit 读的一方一致）
const MAX_FEED: usize = 512 * 1024;
/// 从 Artikit 跳过来的动作（和 artikit-link 的 LINK_VERBS 一致）
const VERBS: [&str; 3] = ["open-work", "open-board", "pin-work"];

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Link {
    pub verb: String,
    pub target: String,
}

/// 启动时带的跳转（第一次启动时前端还没准备好，先存着等它来取）
#[derive(Default)]
pub struct PendingLink(pub Mutex<Option<Link>>);

fn root(app: &AppHandle) -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("ARTIKIT_HOME").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(p));
    }
    app.path().data_dir().ok().map(|d| d.join("Artikit"))
}

fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if std::fs::read(path).is_ok_and(|old| old == bytes) {
        return Ok(());
    }
    let dir = path.parent().ok_or_else(|| std::io::Error::other("路径没有上级目录"))?;
    std::fs::create_dir_all(dir)?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// 启动时登记（内容没变不写盘）。失败了不影响 Peekit 本身
pub fn register(app: &AppHandle) {
    let Some(root) = root(app) else { return };
    let Ok(exe) = std::env::current_exe() else { return };
    let reg = serde_json::json!({
        "id": ID,
        "name": "Peekit",
        "summary": "插画预览与情绪板",
        "version": app.package_info().version.to_string(),
        "hostApi": 1,
        "kind": "app",
        "exec": exe,
        "args": [],
        "provides": ["library"],
        "tile": { "sizes": ["1x1", "2x1", "2x2", "4x2"], "default": "2x2" },
        "homepage": "https://github.com/igous36/Peekit",
        "license": "GPL-3.0-or-later",
    });
    let bytes = serde_json::to_vec_pretty(&reg).unwrap_or_default();
    if let Err(e) = write_atomic(&root.join("apps").join(format!("{ID}.json")), &bytes) {
        eprintln!("[peekit] 登记到 Artikit 失败：{e}");
    }
}

/// 从启动参数里找跳转：`--open-work <id>` 这样的一对；目标是字母或数字开头的简单 id
pub fn parse_link<I: IntoIterator<Item = String>>(args: I) -> Option<Link> {
    let args: Vec<String> = args.into_iter().collect();
    args.windows(2).find_map(|p| {
        let verb = p[0].strip_prefix("--")?;
        let target = &p[1];
        let ok = VERBS.contains(&verb)
            && target.len() <= 64
            && target.as_bytes().first().is_some_and(|c| c.is_ascii_alphanumeric())
            && target.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_');
        ok.then(|| Link { verb: verb.to_string(), target: target.clone() })
    })
}

/// 已经开着时又被启动（tauri-plugin-single-instance 转过来的参数）：把窗口叫到前面，有跳转就交给前端
pub fn on_second_instance(app: &AppHandle, argv: Vec<String>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    if let Some(link) = parse_link(argv) {
        let _ = app.emit_to("main", "artikit:link", link);
    }
}

/// 前端准备好以后来取启动时带的跳转（只给一次）
#[tauri::command]
pub fn take_artikit_link(state: tauri::State<'_, PendingLink>) -> Option<Link> {
    state.0.lock().ok().and_then(|mut l| l.take())
}

#[derive(Deserialize)]
pub struct ThumbSource {
    name: String,
    path: String,
    mtime: f64,
    size: u64,
}

/// 缩略图文件名：十六进制哈希 + -384.webp（和 thumbs::mini_cache_name 一样）
fn valid_thumb_name(n: &str) -> bool {
    n.len() <= 40
        && n.strip_suffix("-384.webp").is_some_and(|h| !h.is_empty() && h.bytes().all(|c| c.is_ascii_hexdigit()))
}

/// 写作品摘要和缩略图。缩略图优先复制 Peekit 自己缓存里的小缩略图，没有就现做一张；摘要里不再用的缩略图删掉
#[tauri::command]
pub async fn artikit_publish(app: AppHandle, feed: serde_json::Value, thumbs: Vec<ThumbSource>) -> Result<(), String> {
    let root = root(&app).ok_or("找不到用户数据目录")?;
    let cache = crate::thumbs::thumbs_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || publish(&root.join("shared").join(ID), &cache, &feed, &thumbs))
        .await
        .map_err(|e| e.to_string())?
}

fn publish(dir: &Path, cache: &Path, feed: &serde_json::Value, thumbs: &[ThumbSource]) -> Result<(), String> {
    let bytes = serde_json::to_vec(feed).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_FEED {
        return Err("摘要超过 512 KB".into());
    }
    let out = dir.join("thumbs");
    std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
    let mut keep = std::collections::HashSet::new();
    for t in thumbs {
        if !valid_thumb_name(&t.name) || keep.len() >= 512 {
            continue;
        }
        keep.insert(t.name.clone());
        let dest = out.join(&t.name);
        if dest.exists() {
            continue;
        }
        let mini = cache.join(crate::thumbs::mini_cache_name(&t.path, t.mtime, t.size));
        let done = if mini.exists() {
            std::fs::copy(&mini, &dest).map(|_| ()).map_err(|e| e.to_string())
        } else {
            let big = cache.join(crate::thumbs::cache_name(&t.path, t.mtime, t.size));
            crate::thumbs::generate_mini(Path::new(&t.path), Some(&big), &dest).map(|_| ())
        };
        if let Err(e) = done {
            eprintln!("[peekit] 给 Artikit 做缩略图失败 {}: {e}", t.path);
        }
    }
    // 不再用的缩略图删掉（只删我们自己命名的文件）
    if let Ok(rd) = std::fs::read_dir(&out) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if valid_thumb_name(&name) && !keep.contains(&name) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    write_atomic(&dir.join("feed.json"), &bytes).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn links_are_parsed_and_checked() {
        assert_eq!(
            parse_link(args(&["peekit.exe", "--open-work", "a1b2c3d4e5f60718"])),
            Some(Link { verb: "open-work".into(), target: "a1b2c3d4e5f60718".into() })
        );
        assert_eq!(parse_link(args(&["peekit.exe", "--open-board", "b-1"])).unwrap().verb, "open-board");
        assert!(parse_link(args(&["peekit.exe"])).is_none());
        assert!(parse_link(args(&["peekit.exe", "--delete", "x"])).is_none());
        assert!(parse_link(args(&["peekit.exe", "--open-work", "--pin-work"])).is_none());
        assert!(parse_link(args(&["peekit.exe", "--open-work", "C:\\x.png"])).is_none());
        assert!(parse_link(args(&["peekit.exe", "--open-work"])).is_none());
    }

    #[test]
    fn thumb_name_matches_frontend() {
        // 和 src/data/artikit-feed.test.ts 同一个例子：前端算的文件名要和这里缓存的文件名对得上
        assert_eq!(crate::thumbs::mini_cache_name("C:\\画\\a.png", 1_700_000_000_123.9, 42), "b8c3677981eaa46c-384.webp");
    }

    #[test]
    fn thumb_names_are_ours_only() {
        assert!(valid_thumb_name("0123abcd0123abcd-384.webp"));
        assert!(!valid_thumb_name("../x-384.webp"));
        assert!(!valid_thumb_name("feed.json"));
        assert!(!valid_thumb_name("-384.webp"));
    }

    #[test]
    fn publish_writes_feed_and_prunes_old_thumbs() {
        let base = std::env::temp_dir().join(format!("peekit-artikit-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let dir = base.join("shared/peekit");
        let cache = base.join("cache");
        std::fs::create_dir_all(dir.join("thumbs")).unwrap();
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::write(dir.join("thumbs/ffffffffffffffff-384.webp"), b"old").unwrap();
        std::fs::write(dir.join("thumbs/keep.txt"), b"x").unwrap();
        let path = base.join("a.png").to_string_lossy().into_owned();
        let name = crate::thumbs::mini_cache_name(&path, 1.0, 2);
        std::fs::write(cache.join(&name), b"mini").unwrap();
        let t = ThumbSource { name: name.clone(), path, mtime: 1.0, size: 2 };
        publish(&dir, &cache, &serde_json::json!({ "version": 1 }), &[t]).unwrap();
        assert_eq!(std::fs::read(dir.join("thumbs").join(&name)).unwrap(), b"mini");
        assert!(!dir.join("thumbs/ffffffffffffffff-384.webp").exists());
        assert!(dir.join("thumbs/keep.txt").exists());
        assert_eq!(std::fs::read_to_string(dir.join("feed.json")).unwrap(), r#"{"version":1}"#);
        let _ = std::fs::remove_dir_all(&base);
    }
}
