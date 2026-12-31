// Scans imported files and folders for images

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::dates;

pub const IMAGE_EXTS: [&str; 9] = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "svg"];

const PAIR_EXTS: [&str; 2] = ["jpg", "jpeg"];

#[derive(Deserialize)]
pub struct Source {
    pub path: String,
    pub kind: String,
}

#[derive(Deserialize)]
pub struct Known {
    pub mtime: f64,
    pub size: u64,
    pub date: Option<String>,
    pub ts: f64,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScanItem {
    pub path: String,
    pub file_name: String,
    pub title: String,
    pub folder: Option<String>,
    pub folder_name: Option<String>,
    pub date: Option<String>,
    pub ts: f64,
    pub mtime: f64,
    pub size: u64,
    pub width: u32,
    pub height: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub items: Vec<ScanItem>,
    pub missing: Vec<String>,
}

fn ext_of(p: &Path) -> Option<String> {
    p.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase)
}

pub fn is_image(p: &Path) -> bool {
    ext_of(p).is_some_and(|e| IMAGE_EXTS.contains(&e.as_str())) || crate::raw::is_raw(p)
}

pub fn is_svg(p: &Path) -> bool {
    ext_of(p).is_some_and(|e| e == "svg")
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.') || name.eq_ignore_ascii_case("thumbs.db")
}

struct Found {
    path: PathBuf,
    folder: Option<PathBuf>,
    series: Option<String>,
    raw: Option<PathBuf>,
}

fn pair_raw_with_jpeg(files: Vec<Found>) -> Vec<Found> {
    let key = |p: &Path| {
        let dir = p.parent().map(|d| d.to_string_lossy().to_lowercase()).unwrap_or_default();
        let stem = p.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
        (dir, stem)
    };
    let mut jpegs: HashMap<(String, String), usize> = HashMap::new();
    for (i, f) in files.iter().enumerate() {
        if ext_of(&f.path).is_some_and(|e| PAIR_EXTS.contains(&e.as_str())) {
            jpegs.entry(key(&f.path)).or_insert(i);
        }
    }
    if jpegs.is_empty() {
        return files;
    }
    let mut raw_of: HashMap<usize, PathBuf> = HashMap::new();
    let mut paired = vec![false; files.len()];
    for (i, f) in files.iter().enumerate() {
        if crate::raw::is_raw(&f.path) {
            if let Some(&j) = jpegs.get(&key(&f.path)) {
                if !raw_of.contains_key(&j) {
                    raw_of.insert(j, f.path.clone());
                    paired[i] = true;
                }
            }
        }
    }
    files
        .into_iter()
        .enumerate()
        .filter(|(i, _)| !paired[*i])
        .map(|(i, mut f)| {
            if let Some(r) = raw_of.remove(&i) {
                f.raw = Some(r);
            }
            f
        })
        .collect()
}

pub fn folder_series_name(root: &Path, folder: &Path) -> String {
    let root_name = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| root.to_string_lossy().trim_end_matches(['\\', '/']).to_string());
    let mut parts = Vec::new();
    if !root_name.is_empty() {
        parts.push(root_name);
    }
    if let Ok(rel) = folder.strip_prefix(root) {
        parts.extend(rel.components().filter_map(|c| match c {
            std::path::Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        }));
    }
    if parts.is_empty() { root.to_string_lossy().into_owned() } else { parts.join("-") }
}

fn collect(source: &Source) -> Vec<Found> {
    let root = PathBuf::from(&source.path);
    if root.is_dir() {
        walkdir::WalkDir::new(&root)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| e.depth() == 0 || !is_hidden(&e.file_name().to_string_lossy()))
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_file() && is_image(e.path()))
            .map(|e| {
                let folder = e.path().parent().map(Path::to_path_buf);
                let series = folder.as_deref().map(|f| folder_series_name(&root, f));
                Found { path: e.into_path(), folder, series, raw: None }
            })
            .collect()
    } else if root.is_file() && is_image(&root) {
        vec![Found { path: root, folder: None, series: None, raw: None }]
    } else {
        vec![]
    }
}

fn read_item(found: &Found, known: Option<&Known>) -> Option<ScanItem> {
    let path = found.path.as_path();
    let folder = found.folder.as_deref();
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0);
    let size = meta.len();
    let file_name = path.file_name()?.to_string_lossy().into_owned();
    let title = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| file_name.clone());
    let folder_name = found.series.clone();
    let base = |date: Option<String>, ts: f64, width: u32, height: u32| ScanItem {
        path: path.to_string_lossy().into_owned(),
        file_name: file_name.clone(),
        title: title.clone(),
        folder: folder.map(|f| f.to_string_lossy().into_owned()),
        folder_name: folder_name.clone(),
        date,
        ts,
        mtime,
        size,
        width,
        height,
        raw: found.raw.as_ref().map(|r| r.to_string_lossy().into_owned()),
    };

    if let Some(k) = known {
        if k.mtime == mtime && k.size == size && k.width > 0 {
            return Some(base(k.date.clone(), k.ts, k.width, k.height));
        }
    }

    if is_svg(path) {
        let (w, h) = crate::svg::svg_size(path).unwrap_or((0, 0));
        let (date, ts) = match dates::read_xmp_date(path) {
            Some(d) => (Some(d.display), d.ts),
            None => (None, mtime),
        };
        return Some(base(date, ts, w, h));
    }

    if crate::raw::is_raw(path) {
        let info = crate::raw::probe(path, false).unwrap_or_default();
        let (w, h) = info.display_size();
        let (date, ts) = match info.date {
            Some(d) => (Some(d.display), d.ts),
            None => (None, mtime),
        };
        return Some(base(date, ts, w, h));
    }

    let (mut w, mut h) = image::ImageReader::open(path).ok()?.with_guessed_format().ok()?.into_dimensions().ok()?;
    let exif = dates::read_exif(path);
    if (5..=8).contains(&exif.orientation) {
        std::mem::swap(&mut w, &mut h);
    }
    let found = exif.date.or_else(|| dates::read_xmp_date(path));
    let (date, ts) = match found {
        Some(d) => (Some(d.display), d.ts),
        None => (None, mtime),
    };
    Some(base(date, ts, w, h))
}

#[tauri::command]
pub async fn scan_sources(
    app: AppHandle,
    sources: Vec<Source>,
    known: HashMap<String, Known>,
) -> Result<ScanResult, String> {
    for s in &sources {
        let p = Path::new(&s.path);
        crate::asset_scope::allow(&app, p, p.is_dir() || s.kind == "folder");
    }

    tauri::async_runtime::spawn_blocking(move || {
        let missing: Vec<String> =
            sources.iter().filter(|s| !Path::new(&s.path).exists()).map(|s| s.path.clone()).collect();
        let mut seen = std::collections::HashSet::new();
        let mut files: Vec<Found> = Vec::new();
        for s in &sources {
            for f in collect(s) {
                if seen.insert(f.path.clone()) {
                    files.push(f);
                }
            }
        }
        let files = pair_raw_with_jpeg(files);
        let items: Vec<ScanItem> = files
            .par_iter()
            .filter_map(|f| {
                let key = f.path.to_string_lossy();
                read_item(f, known.get(key.as_ref()))
            })
            .collect();
        ScanResult { items, missing }
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_extensions() {
        assert!(is_image(Path::new("a/b/C.PNG")));
        assert!(is_image(Path::new("x.jpeg")));
        assert!(is_image(Path::new("x.webp")));
        for e in ["a.gif", "a.BMP", "a.tif", "a.TIFF", "a.svg"] {
            assert!(is_image(Path::new(e)), "{e}");
        }
        assert!(is_svg(Path::new("x.SVG")) && !is_svg(Path::new("x.png")));
        assert!(!is_image(Path::new("x.psd")));
        assert!(!is_image(Path::new("noext")));
    }

    #[test]
    fn scans_folder_with_dimensions_and_parent() {
        let dir = std::env::temp_dir().join(format!("peekit-scan-{}", std::process::id()));
        let sub = dir.join("夏日");
        std::fs::create_dir_all(&sub).unwrap();
        image::RgbImage::new(40, 50).save(sub.join("a.png")).unwrap();
        image::RgbImage::new(30, 20).save(dir.join("b.jpg")).unwrap();
        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        std::fs::create_dir_all(dir.join(".hidden")).unwrap();
        image::RgbImage::new(10, 10).save(dir.join(".hidden").join("c.png")).unwrap();

        let files = collect(&Source { path: dir.to_string_lossy().into(), kind: "folder".into() });
        assert_eq!(files.len(), 2);
        let root_name = dir.file_name().unwrap().to_string_lossy().into_owned();
        let a = files.iter().find(|f| f.path.ends_with("a.png")).unwrap();
        let item = read_item(a, None).unwrap();
        assert_eq!((item.width, item.height), (40, 50));
        assert_eq!(item.title, "a");
        assert_eq!(item.folder_name, Some(format!("{root_name}-夏日")));
        assert!(item.date.is_none());
        assert_eq!(item.ts, item.mtime);
        let b = files.iter().find(|f| f.path.ends_with("b.jpg")).unwrap();
        assert_eq!(read_item(b, None).unwrap().folder_name, Some(root_name));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn pairs_raw_with_same_name_jpeg() {
        let f = |p: &str| Found { path: PathBuf::from(p), folder: None, series: None, raw: None };
        let out = pair_raw_with_jpeg(vec![
            f(r"D:\a\IMG_1.CR3"),
            f(r"D:\a\img_1.JPG"),
            f(r"D:\a\IMG_2.CR3"),
            f(r"D:\b\IMG_1.NEF"),
            f(r"D:\a\IMG_3.jpg"),
        ]);
        let names: Vec<_> = out.iter().map(|x| x.path.to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec![r"D:\a\img_1.JPG", r"D:\a\IMG_2.CR3", r"D:\b\IMG_1.NEF", r"D:\a\IMG_3.jpg"]);
        assert_eq!(out[0].raw.as_deref(), Some(Path::new(r"D:\a\IMG_1.CR3")));
        assert!(out[1].raw.is_none() && out[2].raw.is_none() && out[3].raw.is_none());
        assert!(is_image(Path::new("x.CR3")) && is_image(Path::new("x.nef")));
    }

    #[test]
    fn folder_series_names_follow_the_tree() {
        let root = Path::new("画/插画");
        assert_eq!(folder_series_name(root, root), "插画");
        assert_eq!(folder_series_name(root, &root.join("2024")), "插画-2024");
        assert_eq!(folder_series_name(root, &root.join("2024").join("夏")), "插画-2024-夏");
        #[cfg(windows)]
        assert_eq!(folder_series_name(Path::new(r"D:\"), Path::new(r"D:\草稿")), "D:-草稿");
        #[cfg(unix)]
        {
            assert_eq!(folder_series_name(Path::new("/"), Path::new("/草稿")), "草稿");
            assert_eq!(folder_series_name(Path::new("/"), Path::new("/")), "/");
        }
    }
}
