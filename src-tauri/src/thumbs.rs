// WebP thumbnail cache and dominant color

use std::path::{Path, PathBuf};

use image::{DynamicImage, GenericImageView, ImageDecoder};
use serde::Serialize;
use tauri::{AppHandle, Manager};

pub const THUMB_EDGE: u32 = 1600;
const WEBP_QUALITY: f32 = 82.0;
pub const MINI_EDGE: u32 = 384;
const MINI_QUALITY: f32 = 78.0;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thumb {
    pub path: String,
    pub color: Option<String>,
}

pub fn fnv1a(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

pub fn cache_key(path: &str, mtime: f64, size: u64) -> u64 {
    fnv1a(format!("{path}\u{0}{}\u{0}{size}", mtime as u64).as_bytes())
}

pub fn cache_name(path: &str, mtime: f64, size: u64) -> String {
    format!("{:016x}.webp", cache_key(path, mtime, size))
}

pub fn mini_cache_name(path: &str, mtime: f64, size: u64) -> String {
    cache_name(path, mtime, size).replace(".webp", "-384.webp")
}

pub fn decode_with_icc(src: &Path, min_edge: Option<u32>) -> Result<(DynamicImage, Option<Vec<u8>>), String> {
    if crate::raw::is_raw(src) {
        return crate::raw::decode_with_icc(src, min_edge);
    }
    let reader = image::ImageReader::open(src).map_err(|e| e.to_string())?;
    let reader = reader.with_guessed_format().map_err(|e| e.to_string())?;
    let mut decoder = reader.into_decoder().map_err(|e| e.to_string())?;
    let orientation = decoder.orientation().map_err(|e| e.to_string())?;
    let icc = decoder.icc_profile().ok().flatten();
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| e.to_string())?;
    img.apply_orientation(orientation);
    Ok((img, icc))
}

fn write_webp(img: &DynamicImage, out: &Path, quality: f32) -> Result<(), String> {
    let (w, h) = img.dimensions();
    let encoded = if img.color().has_alpha() {
        let rgba = img.to_rgba8();
        webp::Encoder::from_rgba(&rgba, w, h).encode(quality)
    } else {
        let rgb = img.to_rgb8();
        webp::Encoder::from_rgb(&rgb, w, h).encode(quality)
    };
    crate::atomic::write(out, &encoded).map_err(|e| e.to_string())
}

pub fn generate(src: &Path, out: &Path) -> Result<String, String> {
    let (mut img, icc) = decode_with_icc(src, Some(THUMB_EDGE))?;
    let (w, h) = img.dimensions();
    if w.max(h) > THUMB_EDGE {
        img = img.thumbnail(THUMB_EDGE, THUMB_EDGE);
    }
    let img = crate::color::to_srgb(img, icc.as_deref());
    let color = dominant_color(&img);
    write_webp(&img, out, WEBP_QUALITY)?;
    Ok(color)
}

pub fn generate_mini(src: &Path, thumb: Option<&Path>, out: &Path) -> Result<String, String> {
    let (mut img, icc) = match thumb.filter(|t| t.exists()) {
        Some(t) => (image::open(t).map_err(|e| e.to_string())?, None),
        None => decode_with_icc(src, Some(MINI_EDGE))?,
    };
    let (w, h) = img.dimensions();
    if w.max(h) > MINI_EDGE {
        img = img.thumbnail(MINI_EDGE, MINI_EDGE);
    }
    let img = crate::color::to_srgb(img, icc.as_deref());
    let color = dominant_color(&img);
    write_webp(&img, out, MINI_QUALITY)?;
    Ok(color)
}

pub const DISPLAY_EDGE: u32 = 4096;
const DISPLAY_QUALITY: f32 = 90.0;

pub fn display_cache_name(path: &str, mtime: f64, size: u64, full: bool) -> String {
    let key = format!("{path}\u{0}{}\u{0}{size}\u{0}{}", mtime as u64, if full { "png" } else { "display" });
    format!("{:016x}.{}", fnv1a(key.as_bytes()), if full { "png" } else { "webp" })
}

pub fn generate_display(src: &Path, out: &Path, full: bool) -> Result<(), String> {
    let (img, icc) = decode_with_icc(src, if full { None } else { Some(DISPLAY_EDGE) })?;
    if full {
        return crate::atomic::publish(out, |file| {
            use std::io::{BufWriter, Write};
            let mut writer = BufWriter::new(file);
            img.write_to(&mut writer, image::ImageFormat::Png).map_err(std::io::Error::other)?;
            writer.flush()
        }).map_err(|e| e.to_string());
    }
    let (w, h) = img.dimensions();
    let img = if w.max(h) > DISPLAY_EDGE {
        img.resize(DISPLAY_EDGE, DISPLAY_EDGE, image::imageops::FilterType::CatmullRom)
    } else {
        img
    };
    let img = crate::color::to_srgb(img, icc.as_deref());
    write_webp(&img, out, DISPLAY_QUALITY)
}

#[tauri::command]
pub async fn make_display(app: AppHandle, path: String, mtime: f64, size: u64, full: bool) -> Result<String, String> {
    let out = thumbs_dir(&app)?.join(display_cache_name(&path, mtime, size, full));
    if !out.exists() {
        let target = out.clone();
        tauri::async_runtime::spawn_blocking(move || generate_display(Path::new(&path), &target, full))
            .await
            .map_err(|e| e.to_string())??;
    }
    crate::asset_scope::allow_real_file(&app, &out);
    Ok(out.to_string_lossy().into_owned())
}

pub fn dominant_color(img: &DynamicImage) -> String {
    let small = img.thumbnail_exact(8, 8).to_rgba8();
    let (mut r, mut g, mut b, mut wsum) = (0f64, 0f64, 0f64, 0f64);
    for p in small.pixels() {
        let a = p[3] as f64 / 255.0;
        r += p[0] as f64 * a;
        g += p[1] as f64 * a;
        b += p[2] as f64 * a;
        wsum += a;
    }
    if wsum < 1e-6 {
        return "#F2F2F0".into();
    }
    format!("#{:02X}{:02X}{:02X}", (r / wsum) as u8, (g / wsum) as u8, (b / wsum) as u8)
}

pub fn prepare(app: &AppHandle) {
    match thumbs_dir(app) {
        Ok(dir) => {
            crate::asset_scope::allow(app, &dir, true);
            if let Some(old) = dir.parent().map(Path::to_path_buf) {
                std::thread::spawn(move || remove_old_cache(&old));
            }
        }
        Err(e) => eprintln!("建缩略图目录失败: {e}"),
    }
}

const CACHE_VERSION: &str = "c1";

pub(crate) fn thumbs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("thumbs").join(CACHE_VERSION);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn remove_old_cache(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut n = 0;
    for e in entries.flatten() {
        let p = e.path();
        let old = p.is_file()
            && p.extension().and_then(|x| x.to_str()).is_some_and(|x| matches!(x, "webp" | "png" | "tmp"));
        if old && std::fs::remove_file(&p).is_ok() {
            n += 1;
        }
    }
    if n > 0 {
        println!("[peekit] 清掉旧版缩略图缓存 {n} 个");
    }
}

#[tauri::command]
pub async fn make_thumbnail(app: AppHandle, path: String, mtime: f64, size: u64, edge: Option<u32>) -> Result<Thumb, String> {
    if crate::scan::is_svg(Path::new(&path)) {
        return Ok(Thumb { path, color: None });
    }
    let dir = thumbs_dir(&app)?;
    let mini = edge.is_some_and(|e| e <= MINI_EDGE);
    let out = dir.join(if mini { mini_cache_name(&path, mtime, size) } else { cache_name(&path, mtime, size) });
    if out.exists() {
        crate::asset_scope::allow_real_file(&app, &out);
        return Ok(Thumb { path: out.to_string_lossy().into_owned(), color: None });
    }
    let target = out.clone();
    let big = dir.join(cache_name(&path, mtime, size));
    let thumb = tauri::async_runtime::spawn_blocking(move || {
        let color = if mini { generate_mini(Path::new(&path), Some(&big), &target)? } else { generate(Path::new(&path), &target)? };
        Ok::<_, String>(Thumb { path: target.to_string_lossy().into_owned(), color: Some(color) })
    })
    .await
    .map_err(|e| e.to_string())??;
    crate::asset_scope::allow_real_file(&app, &out);
    Ok(thumb)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fnv_is_stable() {
        assert_eq!(fnv1a(b""), 0xcbf2_9ce4_8422_2325);
        assert_eq!(fnv1a(b"a"), 0xaf63_dc4c_8601_ec8c);
        assert_ne!(cache_name("a.png", 1.0, 2), cache_name("a.png", 1.0, 3));
    }

    #[test]
    fn makes_mini_from_thumbnail() {
        let dir = std::env::temp_dir().join(format!("peekit-mini-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("big.png");
        image::RgbImage::from_pixel(2000, 3200, image::Rgb([40, 120, 200])).save(&src).unwrap();
        let thumb = dir.join("t.webp");
        generate(&src, &thumb).unwrap();
        let mini = dir.join("m.webp");
        generate_mini(&src, Some(&thumb), &mini).unwrap();
        assert_eq!(image::open(&mini).unwrap().dimensions(), (240, 384));
        let mini2 = dir.join("m2.webp");
        generate_mini(&src, None, &mini2).unwrap();
        assert_eq!(image::open(&mini2).unwrap().dimensions(), (240, 384));
        assert_ne!(mini_cache_name("a.png", 1.0, 2), cache_name("a.png", 1.0, 2));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn makes_webp_thumbnail_and_color() {
        let dir = std::env::temp_dir().join(format!("peekit-thumb-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("big.png");
        image::RgbImage::from_pixel(2000, 3200, image::Rgb([200, 120, 40])).save(&src).unwrap();
        let out = dir.join("t.webp");
        let color = generate(&src, &out).unwrap();
        assert_eq!(color, "#C87828");
        let t = image::open(&out).unwrap();
        assert_eq!(t.dimensions(), (1000, 1600));

        let small = dir.join("small.png");
        image::RgbaImage::new(300, 200).save(&small).unwrap();
        let out2 = dir.join("s.webp");
        generate(&small, &out2).unwrap();
        assert_eq!(image::open(&out2).unwrap().dimensions(), (300, 200));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn gif_bmp_tiff_make_thumbnails() {
        let dir = std::env::temp_dir().join(format!("peekit-fmt-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let img = image::RgbImage::from_pixel(64, 48, image::Rgb([40, 120, 200]));
        for ext in ["gif", "bmp", "tif"] {
            let src = dir.join(format!("a.{ext}"));
            img.save(&src).unwrap();
            assert!(crate::scan::is_image(&src), "{ext}");
            let out = dir.join(format!("{ext}.webp"));
            let color = generate(&src, &out).unwrap_or_else(|e| panic!("{ext}: {e}"));
            assert_eq!(image::open(&out).unwrap().dimensions(), (64, 48), "{ext}");
            assert!(color.starts_with('#'), "{ext}");
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    #[ignore]
    fn real_samples() {
        let dir = std::env::var("PEEKIT_SAMPLES").expect("设置 PEEKIT_SAMPLES 为图片文件夹");
        let out_dir = std::env::temp_dir().join(format!("peekit-samples-{}", std::process::id()));
        std::fs::create_dir_all(&out_dir).unwrap();
        for e in std::fs::read_dir(&dir).unwrap() {
            let p = e.unwrap().path();
            if !crate::scan::is_image(&p) {
                continue;
            }
            let name = p.file_name().unwrap().to_string_lossy().into_owned();
            if crate::scan::is_svg(&p) {
                println!("{name}: SVG 尺寸 {:?}", crate::svg::svg_size(&p));
                continue;
            }
            let out = out_dir.join(format!("{name}.webp"));
            let t = std::time::Instant::now();
            match generate(&p, &out) {
                Ok(c) => println!("{name}: 缩略图 {:?} 主色 {c}，{} ms", image::open(&out).unwrap().dimensions(), t.elapsed().as_millis()),
                Err(err) => panic!("{name}: {err}"),
            }
        }
        std::fs::remove_dir_all(&out_dir).ok();
    }

    #[test]
    fn thumbnails_convert_icc_to_srgb() {
        use image::ImageEncoder;
        let dir = std::env::temp_dir().join(format!("peekit-icc-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let px = image::RgbImage::from_pixel(64, 64, image::Rgb([200, 100, 50]));
        let p3 = moxcms::ColorProfile::new_display_p3().encode().unwrap();
        let tagged = dir.join("p3.png");
        {
            let f = std::fs::File::create(&tagged).unwrap();
            let mut enc = image::codecs::png::PngEncoder::new(f);
            enc.set_icc_profile(p3).unwrap();
            enc.write_image(px.as_raw(), 64, 64, image::ExtendedColorType::Rgb8).unwrap();
        }
        let plain = dir.join("plain.png");
        px.save(&plain).unwrap();

        let (t1, t2) = (dir.join("p3.webp"), dir.join("plain.webp"));
        let c1 = generate(&tagged, &t1).unwrap();
        let c2 = generate(&plain, &t2).unwrap();
        let a = image::open(&t1).unwrap().get_pixel(32, 32);
        let b = image::open(&t2).unwrap().get_pixel(32, 32);
        assert!(a[0] > 205 && a[2] < 45, "转换后 {a:?}");
        assert!(b[0].abs_diff(200) <= 3 && b[2].abs_diff(50) <= 3, "没有配置文件 {b:?}");
        assert_ne!(c1, c2, "主色也按转过的算");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn display_images_for_tiff() {
        let dir = std::env::temp_dir().join(format!("peekit-disp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("big.tiff");
        image::RgbImage::from_pixel(5000, 2500, image::Rgb([10, 20, 30])).save(&src).unwrap();
        let view = dir.join("v.webp");
        generate_display(&src, &view, false).unwrap();
        assert_eq!(image::open(&view).unwrap().dimensions(), (4096, 2048));
        let full = dir.join("f.png");
        generate_display(&src, &full, true).unwrap();
        assert_eq!(image::open(&full).unwrap().dimensions(), (5000, 2500));
        assert_ne!(display_cache_name("a", 1.0, 2, false), display_cache_name("a", 1.0, 2, true));
        assert!(display_cache_name("a", 1.0, 2, true).ends_with(".png"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
