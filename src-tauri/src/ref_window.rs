// Pinned reference windows: creation, native opacity, click-through and its release shortcut

use std::collections::HashSet;
use std::sync::Mutex;

use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub struct ClickThrough(pub Mutex<HashSet<String>>);

pub fn release_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyT)
}

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() == ShortcutState::Pressed && *shortcut == release_shortcut() {
                release_all(app);
            }
        })
        .build()
}

fn saved_dark(app: &AppHandle) -> bool {
    crate::ui::theme_file(app).and_then(|f| std::fs::read_to_string(f).ok()).map(|s| s.trim() == "dark").unwrap_or(false)
}

#[tauri::command]
pub async fn open_reference(app: AppHandle, query: String, width: f64, height: f64, title: String) -> Result<(), String> {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    if query.contains('#') {
        return Err("参数不对".into());
    }
    let label = format!("ref-{}", N.fetch_add(1, Ordering::Relaxed) + 1);
    let native = cfg!(windows);
    let query = if native { format!("{query}&native=1") } else { query };
    let url = tauri::WebviewUrl::App(format!("index.html?{query}").into());
    let builder = tauri::WebviewWindowBuilder::new(&app, &label, url)
        .title(title)
        .inner_size(width.clamp(200.0, 1600.0), height.clamp(160.0, 1200.0))
        .min_inner_size(160.0, 120.0)
        .decorations(false)
        .always_on_top(true)
        .shadow(true)
        .resizable(true)
        .focused(true);
    let builder = if native {
        builder.background_color(if saved_dark(&app) { crate::ui::BG_DARK } else { crate::ui::BG_LIGHT })
    } else {
        builder.transparent(true).background_color(Color(0, 0, 0, 0))
    };
    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn ref_window_state(app: AppHandle, window: WebviewWindow, opacity: f64, click_through: bool) -> Result<(), String> {
    if !window.label().starts_with("ref-") {
        return Err("只能用于参考小窗".into());
    }
    apply_native(&window, opacity, click_through)?;
    track(&app, window.label(), click_through);
    Ok(())
}

fn track(app: &AppHandle, label: &str, on: bool) {
    let Some(state) = app.try_state::<ClickThrough>() else { return };
    let Ok(mut set) = state.0.lock() else { return };
    let before = set.is_empty();
    if on {
        set.insert(label.to_string());
    } else {
        set.remove(label);
    }
    let after = set.is_empty();
    drop(set);
    let gs = app.global_shortcut();
    if before && !after {
        if let Err(e) = gs.register(release_shortcut()) {
            eprintln!("[peekit] 注册恢复鼠标操作的快捷键失败: {e}");
        }
    } else if !before && after {
        let _ = gs.unregister(release_shortcut());
    }
}

pub fn forget(app: &AppHandle, label: &str) {
    track(app, label, false);
}

pub fn release_all(app: &AppHandle) {
    let labels: Vec<String> = match app.try_state::<ClickThrough>() {
        Some(state) => state.0.lock().map(|s| s.iter().cloned().collect()).unwrap_or_default(),
        None => Vec::new(),
    };
    for label in labels {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.emit_to(label.as_str(), "peekit:ref-release", ());
        }
        track(app, &label, false);
    }
}

#[cfg(windows)]
fn apply_native(window: &WebviewWindow, opacity: f64, click_through: bool) -> Result<(), String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW, GWL_EXSTYLE, LWA_ALPHA, WS_EX_LAYERED, WS_EX_TRANSPARENT,
    };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as windows_sys::Win32::Foundation::HWND;
    let alpha = (opacity.clamp(0.05, 1.0) * 255.0).round() as u8;
    let layered = alpha < 255 || click_through;
    unsafe {
        let mut ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if layered {
            ex |= WS_EX_LAYERED as isize;
        } else {
            ex &= !(WS_EX_LAYERED as isize);
        }
        if click_through {
            ex |= WS_EX_TRANSPARENT as isize;
        } else {
            ex &= !(WS_EX_TRANSPARENT as isize);
        }
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
        if layered && SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA) == 0 {
            return Err("设置窗口不透明度失败".into());
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn apply_native(window: &WebviewWindow, _opacity: f64, click_through: bool) -> Result<(), String> {
    window.set_ignore_cursor_events(click_through).map_err(|e| e.to_string())
}
