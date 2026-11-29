//! 跑模型：onnxruntime.dll 在第一次用到时从模块目录加载（ort 的 load-dynamic），一个进程只加载一次。
//!
//! - 图片：384 的小缩略图 → 224 × 224（双线性，和 SiglipImageProcessor 的 resample=2 一样）→ 每个通道 x / 127.5 − 1
//! - 文字：分词成 64 个词元（tokenizer.rs）
//! - 输出都取 pooler_output（768 维），归一化后存，相似度直接点乘

use std::path::Path;
use std::sync::OnceLock;

use image::{DynamicImage, RgbImage};
use ort::environment::Environment;
use ort::session::Session;
use ort::value::Tensor;

use super::tokenizer::{Tokenizer, MAX_LEN};

pub const DIM: usize = 768;
const SIDE: u32 = 224;

static ENV: OnceLock<Result<Environment, String>> = OnceLock::new();

/// 加载 onnxruntime.dll（只第一次真的加载；之后换路径也没用，要重启应用）
fn env(dll: &Path) -> Result<&'static Environment, String> {
    ENV.get_or_init(|| {
        ort::init_from(dll)
            .map_err(|e| format!("加载 onnxruntime 失败：{e}"))?
            .with_name("peekit-ai")
            .build()
            .map_err(|e| format!("初始化 onnxruntime 失败：{e}"))
    })
    .as_ref()
    .map_err(Clone::clone)
}

/// 线程数：后台建索引不抢满 CPU，留一半给界面
pub fn threads() -> usize {
    let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    (n / 2).clamp(1, 4)
}

fn session(dll: &Path, model: &Path, threads: usize) -> Result<Session, String> {
    let env = env(dll)?;
    Session::builder(env)
        .map_err(|e| e.to_string())?
        .with_intra_threads(threads)
        .map_err(|e| e.to_string())?
        .commit_from_file(model)
        .map_err(|e| format!("加载模型失败：{e}"))
}

fn normalize(v: &mut [f32]) {
    let n = v.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-12);
    v.iter_mut().for_each(|x| *x /= n);
}

/// 取 pooler_output，按行归一化
fn rows(outputs: &ort::session::SessionOutputs<'_>) -> Result<Vec<Vec<f32>>, String> {
    let (_, data) = outputs["pooler_output"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    Ok(data
        .chunks(DIM)
        .map(|c| {
            let mut v = c.to_vec();
            normalize(&mut v);
            v
        })
        .collect())
}

pub struct Vision {
    session: Session,
}

impl Vision {
    pub fn load(dll: &Path, model: &Path) -> Result<Self, String> {
        Ok(Vision { session: session(dll, model, threads())? })
    }

    /// 一批图片 → 每张一个向量
    pub fn embed(&mut self, images: &[DynamicImage]) -> Result<Vec<Vec<f32>>, String> {
        if images.is_empty() {
            return Ok(Vec::new());
        }
        let plane = (SIDE * SIDE) as usize;
        let mut data = vec![0f32; images.len() * 3 * plane];
        for (k, img) in images.iter().enumerate() {
            pixels(img, &mut data[k * 3 * plane..(k + 1) * 3 * plane]);
        }
        let input = Tensor::from_array(([images.len(), 3, SIDE as usize, SIDE as usize], data)).map_err(|e| e.to_string())?;
        let outputs = self.session.run(ort::inputs!["pixel_values" => input]).map_err(|e| e.to_string())?;
        rows(&outputs)
    }
}

/// 一张图 → 3 × 224 × 224 的 CHW，数值在 −1..1
pub fn pixels(img: &DynamicImage, out: &mut [f32]) {
    let rgb = resize_bilinear(&img.to_rgb8(), SIDE, SIDE);
    let plane = (SIDE * SIDE) as usize;
    for (i, p) in rgb.pixels().enumerate() {
        for c in 0..3 {
            out[c * plane + i] = p[c] as f32 / 127.5 - 1.0;
        }
    }
}

/// 和 Pillow 的 Image.resize(size, BILINEAR) 逐像素一致的缩放（HF 的 SiglipImageProcessor 就是这么缩的，
/// 照 Pillow 的 Resample.c）：缩小时滤波范围跟着放大（抗锯齿）；权重换成 22 位定点数；
/// 先横向后纵向，每一遍都四舍五入回 8 位
fn resize_bilinear(src: &RgbImage, w: u32, h: u32) -> RgbImage {
    let (sw, sh) = src.dimensions();
    let tmp = if sw == w { src.clone() } else { pass(src, w, true) };
    if sh == h { tmp } else { pass(&tmp, h, false) }
}

const PRECISION_BITS: u32 = 32 - 8 - 2;

/// 每个输出位置：从第几个输入开始、用哪些定点权重
fn coeffs(in_size: u32, out_size: u32) -> Vec<(usize, Vec<i32>)> {
    let scale = in_size as f64 / out_size as f64;
    let filterscale = scale.max(1.0);
    let support = filterscale; // 双线性的支撑是 1
    let ss = 1.0 / filterscale;
    (0..out_size)
        .map(|xx| {
            let center = (xx as f64 + 0.5) * scale;
            let xmin = ((center - support + 0.5) as i64).max(0) as usize;
            let xmax = (((center + support + 0.5) as i64).min(in_size as i64) as usize).saturating_sub(xmin);
            let mut k: Vec<f64> = (0..xmax)
                .map(|x| {
                    let t = ((x + xmin) as f64 - center + 0.5) * ss;
                    (1.0 - t.abs()).max(0.0)
                })
                .collect();
            let sum: f64 = k.iter().sum();
            if sum != 0.0 {
                k.iter_mut().for_each(|v| *v /= sum);
            }
            let one = (1u64 << PRECISION_BITS) as f64;
            let fixed = k.iter().map(|&v| if v < 0.0 { (-0.5 + v * one) as i32 } else { (0.5 + v * one) as i32 }).collect();
            (xmin, fixed)
        })
        .collect()
}

fn pass(src: &RgbImage, out_len: u32, horizontal: bool) -> RgbImage {
    let (sw, sh) = src.dimensions();
    let cs = coeffs(if horizontal { sw } else { sh }, out_len);
    let (ow, oh) = if horizontal { (out_len, sh) } else { (sw, out_len) };
    let mut out = RgbImage::new(ow, oh);
    for y in 0..oh {
        for x in 0..ow {
            let (start, k) = &cs[if horizontal { x } else { y } as usize];
            let mut acc = [1i64 << (PRECISION_BITS - 1); 3];
            for (j, &w) in k.iter().enumerate() {
                let (px, py) = if horizontal { (*start as u32 + j as u32, y) } else { (x, *start as u32 + j as u32) };
                let p = src.get_pixel(px, py);
                for c in 0..3 {
                    acc[c] += p[c] as i64 * w as i64;
                }
            }
            let px = out.get_pixel_mut(x, y);
            for c in 0..3 {
                px[c] = (acc[c] >> PRECISION_BITS).clamp(0, 255) as u8;
            }
        }
    }
    out
}

pub struct Text {
    session: Session,
    tokenizer: Tokenizer,
}

impl Text {
    pub fn load(dll: &Path, model: &Path, tokenizer: &Path) -> Result<Self, String> {
        let tokenizer = Tokenizer::load(tokenizer)?;
        Ok(Text { session: session(dll, model, threads())?, tokenizer })
    }

    pub fn embed(&mut self, text: &str) -> Result<Vec<f32>, String> {
        let ids = self.tokenizer.encode(text).to_vec();
        let input = Tensor::from_array(([1usize, MAX_LEN], ids)).map_err(|e| e.to_string())?;
        let outputs = self.session.run(ort::inputs!["input_ids" => input]).map_err(|e| e.to_string())?;
        rows(&outputs)?.pop().ok_or_else(|| "模型没有输出".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{pack, store::dot};

    #[test]
    fn pixels_are_chw_in_minus_one_to_one() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_pixel(10, 20, image::Rgb([255, 0, 128])));
        let plane = (SIDE * SIDE) as usize;
        let mut out = vec![0f32; 3 * plane];
        pixels(&img, &mut out);
        assert!((out[0] - 1.0).abs() < 1e-6);
        assert!((out[plane] + 1.0).abs() < 1e-6);
        assert!((out[2 * plane] - (128.0 / 127.5 - 1.0)).abs() < 1e-6);
    }

    /// 和 transformers.js 算的向量对照（要本地有模块文件和参考数据，见 proto/ai-search/make-reference.mjs）：
    /// PEEKIT_AI_DIR=<模块文件目录> cargo test -- --ignored ai::
    #[test]
    #[ignore]
    fn matches_transformers_js_vectors() {
        let dir = std::path::PathBuf::from(std::env::var("PEEKIT_AI_DIR").expect("设 PEEKIT_AI_DIR"));
        #[derive(serde::Deserialize)]
        struct Refs {
            text: Vec<(String, Vec<f32>)>,
            image: Vec<(String, Vec<f32>)>,
        }
        let refs: Refs = serde_json::from_slice(&std::fs::read(dir.join("reference-vectors.json")).unwrap()).unwrap();
        let dll = dir.join(pack::RUNTIME);
        let mut text = Text::load(&dll, &dir.join(pack::TEXT), &dir.join(pack::TOKENIZER)).unwrap();
        for (t, want) in &refs.text {
            let got = text.embed(t).unwrap();
            let cos = dot(&got, want);
            println!("文字「{t}」cos = {cos:.5}");
            assert!(cos > 0.999, "文字向量不一致：{t} cos={cos}");
        }
        let mut vision = Vision::load(&dll, &dir.join(pack::VISION)).unwrap();
        let mut worst = 1f32;
        for (f, want) in &refs.image {
            // 扩展名不一定对（.png 里装的是 JPEG），按内容认格式
            let img = image::ImageReader::open(f).unwrap().with_guessed_format().unwrap().decode().unwrap();
            println!("图片 {f}：{}×{} {:?}", img.width(), img.height(), img.color());
            let got = vision.embed(&[img]).unwrap().pop().unwrap();
            // transformers.js 在 Node 里缩图不抗锯齿，和这里（以及 Python 版的 Pillow）本来就有差别，只看个大概
            println!("  和 transformers.js cos = {:.5}", dot(&got, want));
            // 正式的对照：Python 版 HF 的做法（Pillow 双线性缩到 224），见 make-pil-reference.py
            let pil = std::path::PathBuf::from(f).with_extension("pil224.rgb");
            let raw = std::fs::read(&pil).expect("先跑 make-pil-reference.py");
            // 缩出来的像素和 Pillow 一样
            let src = image::ImageReader::open(f).unwrap().with_guessed_format().unwrap().decode().unwrap().to_rgb8();
            let mine = resize_bilinear(&src, SIDE, SIDE).into_raw();
            let diff = mine.iter().zip(&raw).map(|(a, b)| (*a as i32 - *b as i32).abs()).max().unwrap();
            println!("  和 Pillow 缩图的像素最大差 {diff}");
            assert!(diff <= 1, "缩图和 Pillow 不一致：{f} 最大差 {diff}");
            let img = DynamicImage::ImageRgb8(image::RgbImage::from_raw(SIDE, SIDE, raw).unwrap());
            let official = vision.embed(&[img]).unwrap().pop().unwrap();
            let cos = dot(&got, &official);
            println!("  和 Pillow 缩图 cos = {cos:.5}");
            worst = worst.min(cos);
        }
        assert!(worst > 0.99, "图片向量和 Python 版的做法差太多：最低 cos={worst}");
    }
}
