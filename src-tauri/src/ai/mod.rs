// AI image search: text and similar-image search over works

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
    supported: bool,
    phase: &'static str,
    got: u64,
    total: u64,
    error: Option<String>,
    indexed: usize,
    scope: usize,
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

#[tauri::command]
pub fn ai_cancel(ai: AiState<'_>) {
    ai.cancel.store(true, Ordering::SeqCst);
}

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

#[tauri::command]
pub fn ai_probe() -> String {
    std::env::var("PEEKIT_AI_PROBE").unwrap_or_default()
}

#[tauri::command]
pub async fn ai_warm(ai: AiState<'_>) -> Result<(), String> {
    if ai.inner.lock().unwrap().phase != Phase::Ready || ai.text.lock().unwrap().is_some() {
        return Ok(());
    }
    let ai = Arc::clone(&ai);
    tauri::async_runtime::spawn_blocking(move || ai.text_vector("").map(|_| ())).await.map_err(|e| e.to_string())?
}
