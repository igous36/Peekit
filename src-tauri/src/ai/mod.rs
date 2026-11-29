//! AI 搜图（2026-11-29，附加模块）：按文字描述搜作品、找相似的作品。
//!
//! 模型是 SigLIP 2 base（多语言）。模块文件（onnxruntime + 模型 + 分词，约 430MB）不随安装包，
//! 在偏好设置里点下载才下（pack.rs）。装好后：
//!
//! - 前端把当前预览集的作品交过来（ai_scope），后台线程从 384 的小缩略图逐批算图片向量，存进索引文件（store.rs）
//! - 搜文字（ai_search）：文字向量和范围里每幅的图片向量点乘，取最高的几个
//! - 找相似（ai_similar）：拿那一幅的图片向量去比；不在索引里的（情绪板上的照片）现算
//!
//! 文字模型第一次搜时加载，闲置 10 分钟卸掉；图片模型只在建索引、现算时加载，用完就卸。
//! 状态有变化时发 ai-status 事件（下载、建索引的进度最多每 150ms 一次）。

mod model;
mod pack;
mod store;
mod tokenizer;

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use model::{Text, Vision, DIM};
use store::Store;

const BATCH: usize = 8;
const TEXT_IDLE: Duration = Duration::from_secs(600);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Missing,
    Downloading,
    Ready,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// 这台电脑能不能用（目前只有 Windows x64）
    supported: bool,
    /// missing / downloading / ready
    phase: &'static str,
    /// 下载进度（字节）
    got: u64,
    total: u64,
    /// 下载或建索引出的错（下载取消不算错）
    error: Option<String>,
    /// 当前范围里已经有向量的幅数、能算的幅数（读不了的不算）
    indexed: usize,
    scope: usize,
    /// 正在后台建索引
    indexing: bool,
}

#[derive(Deserialize, Clone)]
pub struct Item {
    path: String,
    mtime: f64,
    size: u64,
}

impl Item {
    fn key(&self) -> u64 {
        crate::thumbs::cache_key(&self.path, self.mtime, self.size)
    }
}

#[derive(Serialize)]
pub struct Hit {
    /// 在范围（ai_scope 交来的列表）里的序号
    i: usize,
    score: f32,
}

struct Inner {
    phase: Phase,
    got: u64,
    error: Option<String>,
    gen: u64,
    items: Vec<Item>,
    keys: Vec<u64>,
    /// 读不了的（SVG、坏图），这次运行里不再试
    failed: HashSet<u64>,
    indexing: bool,
    last_emit: Instant,
}

pub struct Ai {
    dir: PathBuf,
    index: PathBuf,
    local: PathBuf,
    inner: Mutex<Inner>,
    store: Mutex<Option<Store>>,
    text: Mutex<Option<Text>>,
    vision: Mutex<Option<Vision>>,
    text_used: Mutex<Instant>,
    janitor: AtomicBool,
    cancel: AtomicBool,
}

type AiState<'a> = State<'a, Arc<Ai>>;

/// 启动时：清理旧文件，看模块装没装
pub fn setup(app: &AppHandle) {
    let local = match app.path().app_local_data_dir() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("找不到应用本地数据目录：{e}");
            std::env::temp_dir().join("peekit")
        }
    };
    pack::cleanup(&local);
    let dir = pack::dir(&local);
    let phase = if pack::SUPPORTED && pack::installed(&dir) { Phase::Ready } else { Phase::Missing };
    app.manage(Arc::new(Ai {
        index: pack::index_path(&local),
        dir,
        local,
        inner: Mutex::new(Inner {
            phase,
            got: 0,
            error: None,
            gen: 0,
            items: Vec::new(),
            keys: Vec::new(),
            failed: HashSet::new(),
            indexing: false,
            last_emit: Instant::now(),
        }),
        store: Mutex::new(None),
        text: Mutex::new(None),
        vision: Mutex::new(None),
        text_used: Mutex::new(Instant::now()),
        janitor: AtomicBool::new(false),
        cancel: AtomicBool::new(false),
    }));
}

impl Ai {
    fn status(&self) -> Status {
        let inner = self.inner.lock().unwrap();
        let (indexed, scope) = if inner.phase == Phase::Ready {
            let store = self.store.lock().unwrap();
            let has = |k: &u64| store.as_ref().is_some_and(|s| s.has(*k));
            let indexed = inner.keys.iter().filter(|k| has(k)).count();
            let failed = inner.keys.iter().filter(|k| inner.failed.contains(k) && !has(k)).count();
            (indexed, inner.keys.len() - failed)
        } else {
            (0, inner.keys.len())
        };
        Status {
            supported: pack::SUPPORTED,
            phase: match inner.phase {
                Phase::Missing => "missing",
                Phase::Downloading => "downloading",
                Phase::Ready => "ready",
            },
            got: inner.got,
            total: pack::total_size(),
            error: inner.error.clone(),
            indexed,
            scope,
            indexing: inner.indexing,
        }
    }

    /// 发状态事件；throttle 时 150ms 内最多一次（进度用）
    fn emit(&self, app: &AppHandle, throttle: bool) {
        {
            let mut inner = self.inner.lock().unwrap();
            if throttle && inner.last_emit.elapsed() < Duration::from_millis(150) {
                return;
            }
            inner.last_emit = Instant::now();
        }
        let _ = app.emit("ai-status", self.status());
    }

    fn file(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    /// 先载入 VC++ 运行库（onnxruntime.dll 依赖它们），只做一次
    fn preload(&self) {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            for name in pack::RUNTIME_DEPS {
                if let Err(e) = ort::util::preload_dylib(self.file(name)) {
                    eprintln!("[peekit] 预加载 {name} 失败（系统里有的话不影响）：{e}");
                }
            }
        });
    }

    fn with_store<R>(&self, f: impl FnOnce(&mut Store) -> R) -> R {
        let mut guard = self.store.lock().unwrap();
        let store = guard.get_or_insert_with(|| Store::open(&self.index, DIM));
        f(store)
    }

    fn ensure_vision(&self) -> Result<(), String> {
        let mut v = self.vision.lock().unwrap();
        if v.is_none() {
            self.preload();
            *v = Some(Vision::load(&self.file(pack::RUNTIME), &self.file(pack::VISION))?);
        }
        Ok(())
    }

    fn text_vector(self: &Arc<Self>, text: &str) -> Result<Vec<f32>, String> {
        let mut t = self.text.lock().unwrap();
        if t.is_none() {
            self.preload();
            *t = Some(Text::load(&self.file(pack::RUNTIME), &self.file(pack::TEXT), &self.file(pack::TOKENIZER))?);
            self.start_janitor();
        }
        *self.text_used.lock().unwrap() = Instant::now();
        t.as_mut().unwrap().embed(text)
    }

    /// 文字模型闲置久了卸掉（约 300MB 内存）
    fn start_janitor(self: &Arc<Self>) {
        if self.janitor.swap(true, Ordering::SeqCst) {
            return;
        }
        let ai = Arc::clone(self);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(60));
            if ai.text_used.lock().unwrap().elapsed() >= TEXT_IDLE {
                *ai.text.lock().unwrap() = None;
                ai.janitor.store(false, Ordering::SeqCst);
                return;
            }
        });
    }

    /// 一幅作品的小缩略图（没有就生成），解码成图片
    fn load_mini(&self, app: &AppHandle, it: &Item) -> Result<image::DynamicImage, String> {
        let dir = crate::thumbs::thumbs_dir(app)?;
        let mini = dir.join(crate::thumbs::mini_cache_name(&it.path, it.mtime, it.size));
        if !mini.exists() {
            let big = dir.join(crate::thumbs::cache_name(&it.path, it.mtime, it.size));
            crate::thumbs::generate_mini(Path::new(&it.path), Some(&big), &mini)?;
            crate::asset_scope::allow_real_file(app, &mini);
        }
        image::open(&mini).map_err(|e| e.to_string())
    }

    /// 后台建索引：没在跑就起一个线程，把范围里还没有向量的逐批算完
    fn kick(self: &Arc<Self>, app: &AppHandle) {
        {
            let mut inner = self.inner.lock().unwrap();
            if inner.phase != Phase::Ready || inner.indexing {
                return;
            }
            inner.indexing = true;
        }
        self.emit(app, false);
        let ai = Arc::clone(self);
        let app = app.clone();
        std::thread::spawn(move || {
            let err = ai.index_loop(&app).err();
            *ai.vision.lock().unwrap() = None;
            {
                let mut inner = ai.inner.lock().unwrap();
                inner.indexing = false;
                if err.is_some() {
                    inner.error = err;
                }
            }
            ai.emit(&app, false);
        });
    }

    fn index_loop(&self, app: &AppHandle) -> Result<(), String> {
        loop {
            let batch: Vec<(u64, Item)> = {
                let inner = self.inner.lock().unwrap();
                if inner.phase != Phase::Ready {
                    return Ok(());
                }
                let store = self.store.lock().unwrap();
                let has = |k: u64| store.as_ref().is_some_and(|s| s.has(k));
                inner
                    .keys
                    .iter()
                    .zip(&inner.items)
                    .filter(|(k, _)| !has(**k) && !inner.failed.contains(k))
                    .take(BATCH)
                    .map(|(k, it)| (*k, it.clone()))
                    .collect()
            };
            if batch.is_empty() {
                return Ok(());
            }
            self.ensure_vision()?;
            let mut keys = Vec::with_capacity(batch.len());
            let mut imgs = Vec::with_capacity(batch.len());
            for (key, it) in &batch {
                match self.load_mini(app, it) {
                    Ok(img) => {
                        keys.push(*key);
                        imgs.push(img);
                    }
                    Err(_) => {
                        self.inner.lock().unwrap().failed.insert(*key);
                    }
                }
            }
            let vecs = self.vision.lock().unwrap().as_mut().ok_or("图片模型没加载")?.embed(&imgs)?;
            // 算的时候模块被删了：不再写索引（不然会把删掉的索引文件又建出来）
            if self.inner.lock().unwrap().phase != Phase::Ready {
                return Ok(());
            }
            self.with_store(|s| -> Result<(), String> {
                for (k, v) in keys.iter().zip(&vecs) {
                    s.insert(*k, v)?;
                }
                s.flush();
                Ok(())
            })?;
            self.emit(app, true);
        }
    }
}

#[tauri::command]
pub fn ai_status(ai: AiState<'_>) -> Status {
    ai.status()
}

/// 开始下载模块（已经在下或装好了就什么也不做）
#[tauri::command]
pub fn ai_install(app: AppHandle, ai: AiState<'_>) {
    if !pack::SUPPORTED {
        return;
    }
    {
        let mut inner = ai.inner.lock().unwrap();
        if inner.phase != Phase::Missing {
            return;
        }
        inner.phase = Phase::Downloading;
        inner.error = None;
        inner.got = 0;
    }
    ai.cancel.store(false, Ordering::SeqCst);
    ai.emit(&app, false);
    let ai = Arc::clone(&ai);
    tauri::async_runtime::spawn(async move {
        let progress = |got: u64, _total: u64| {
            ai.inner.lock().unwrap().got = got;
            ai.emit(&app, true);
        };
        let result = pack::download(&ai.dir, &ai.cancel, progress).await;
        {
            let mut inner = ai.inner.lock().unwrap();
            match &result {
                Ok(()) => inner.phase = Phase::Ready,
                Err(e) => {
                    inner.phase = Phase::Missing;
                    inner.error = (e != "cancelled").then(|| e.clone());
                }
            }
        }
        ai.emit(&app, false);
        if result.is_ok() {
            ai.kick(&app);
        }
    });
}

/// 取消下载（已经下的部分留着，下次接着下）
#[tauri::command]
pub fn ai_cancel(ai: AiState<'_>) {
    ai.cancel.store(true, Ordering::SeqCst);
}

/// 删除模块和索引
#[tauri::command]
pub async fn ai_remove(app: AppHandle, ai: AiState<'_>) -> Result<(), String> {
    ai.cancel.store(true, Ordering::SeqCst);
    {
        let mut inner = ai.inner.lock().unwrap();
        inner.phase = Phase::Missing;
        inner.error = None;
        inner.got = 0;
        inner.failed.clear();
    }
    *ai.text.lock().unwrap() = None;
    *ai.vision.lock().unwrap() = None;
    *ai.store.lock().unwrap() = None;
    let local = ai.local.clone();
    let res = tauri::async_runtime::spawn_blocking(move || pack::remove(&local)).await.map_err(|e| e.to_string())?;
    ai.emit(&app, false);
    res
}

/// 搜索和建索引的范围（当前预览集的作品），返回这一版范围的编号；搜索时带上，范围换了就不算
#[tauri::command]
pub fn ai_scope(app: AppHandle, ai: AiState<'_>, items: Vec<Item>) -> u64 {
    let gen = {
        let mut inner = ai.inner.lock().unwrap();
        inner.gen += 1;
        inner.keys = items.iter().map(Item::key).collect();
        inner.items = items;
        inner.gen
    };
    ai.emit(&app, false);
    ai.kick(&app);
    gen
}

fn check_gen(ai: &Ai, gen: u64) -> Result<(Vec<u64>, Phase), String> {
    let inner = ai.inner.lock().unwrap();
    if inner.gen != gen {
        return Err("stale".into());
    }
    Ok((inner.keys.clone(), inner.phase))
}

/// 按文字描述搜：范围里最像的 k 幅
#[tauri::command]
pub async fn ai_search(ai: AiState<'_>, gen: u64, text: String, k: usize) -> Result<Vec<Hit>, String> {
    let (keys, phase) = check_gen(&ai, gen)?;
    if phase != Phase::Ready {
        return Err("not-ready".into());
    }
    let ai = Arc::clone(&ai);
    tauri::async_runtime::spawn_blocking(move || {
        let q = ai.text_vector(&text)?;
        Ok(ai.with_store(|s| s.top(&keys, &q, k, None)).into_iter().map(|(i, score)| Hit { i, score }).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 找和 item 相似的：范围里最像的 k 幅（不含它自己）。item 没算过向量就现算（情绪板上的照片可能不在范围里）
#[tauri::command]
pub async fn ai_similar(app: AppHandle, ai: AiState<'_>, gen: u64, item: Item, k: usize) -> Result<Vec<Hit>, String> {
    let (keys, phase) = check_gen(&ai, gen)?;
    if phase != Phase::Ready {
        return Err("not-ready".into());
    }
    let ai = Arc::clone(&ai);
    tauri::async_runtime::spawn_blocking(move || {
        let key = item.key();
        let q = match ai.with_store(|s| s.get(key).map(<[f32]>::to_vec)) {
            Some(v) => v,
            None => {
                let img = ai.load_mini(&app, &item)?;
                ai.ensure_vision()?;
                let v = ai.vision.lock().unwrap().as_mut().ok_or("图片模型没加载")?.embed(&[img])?.pop().ok_or("模型没有输出")?;
                ai.with_store(|s| s.insert(key, &v).map(|_| s.flush()))?;
                // 后台没在建索引时，现算用的图片模型不留着
                if !ai.inner.lock().unwrap().indexing {
                    *ai.vision.lock().unwrap() = None;
                }
                v
            }
        };
        Ok(ai.with_store(|s| s.top(&keys, &q, k, Some(key))).into_iter().map(|(i, score)| Hit { i, score }).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 自测（环境变量 PEEKIT_AI_PROBE=1）：前端装模块、等索引、搜几个词，结果打到终端（app.ts 的 runAiProbe）
#[tauri::command]
pub fn ai_probe() -> String {
    std::env::var("PEEKIT_AI_PROBE").unwrap_or_default()
}

/// 提前加载文字模型（打开命令面板时），第一次搜就不用等
#[tauri::command]
pub async fn ai_warm(ai: AiState<'_>) -> Result<(), String> {
    if ai.inner.lock().unwrap().phase != Phase::Ready || ai.text.lock().unwrap().is_some() {
        return Ok(());
    }
    let ai = Arc::clone(&ai);
    tauri::async_runtime::spawn_blocking(move || ai.text_vector("").map(|_| ())).await.map_err(|e| e.to_string())?
}
