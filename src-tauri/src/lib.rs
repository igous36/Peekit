// Peekit Tauri backend entry

mod ai;
mod artikit;
mod asset_scope;
mod atomic;
mod color;
mod dates;
mod fonts;
mod raw;
mod ref_window;
mod scan;
mod svg;
mod thumbs;
mod ui;

#[tauri::command]
fn log_error(msg: String) {
    eprintln!("[peekit 前端] {msg}");
}

#[tauri::command]
fn log_info(msg: String) {
    println!("[peekit] {msg}");
}

#[tauri::command]
fn asset_check(app: tauri::AppHandle, path: String) -> String {
    use tauri::Manager;
    let allowed = app.asset_protocol_scope().is_allowed(&path);
    let canon = std::fs::canonicalize(&path).map(|p| p.display().to_string()).unwrap_or_else(|e| format!("canonicalize 出错: {e}"));
    let open = match std::fs::File::open(&path) {
        Ok(_) => "可以打开".to_string(),
        Err(e) => format!("打开失败 {:?}: {e}", e.kind()),
    };
    format!("范围允许={allowed}；规范路径={canon}；{open}")
}

#[tauri::command]
fn update_probe() -> String {
    std::env::var("PEEKIT_UPDATE_PROBE").unwrap_or_default()
}

#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| artikit::on_second_instance(app, argv)))
        .manage(artikit::PendingLink(std::sync::Mutex::new(artikit::parse_link(std::env::args()))))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(ref_window::plugin())
        .manage(ref_window::ClickThrough(std::sync::Mutex::new(Default::default())))
        .setup(|app| {
            ui::apply_saved_theme(app.handle());
            thumbs::prepare(app.handle());
            ai::setup(app.handle());
            artikit::register(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label().starts_with("ref-") && matches!(event, tauri::WindowEvent::Destroyed) {
                use tauri::Manager;
                ref_window::forget(window.app_handle(), window.label());
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                use tauri::Manager;
                for (label, w) in window.app_handle().webview_windows() {
                    if label.starts_with("ref-") {
                        let _ = w.close();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            scan::scan_sources,
            thumbs::make_thumbnail,
            thumbs::make_display,
            ui::set_theme_background,
            ui::save_image_as,
            ui::save_export,
            ref_window::open_reference,
            ref_window::ref_window_state,
            log_error,
            log_info,
            asset_check,
            update_probe,
            restart_app,
            ai::ai_status,
            ai::ai_install,
            ai::ai_cancel,
            ai::ai_remove,
            ai::ai_scope,
            ai::ai_search,
            ai::ai_similar,
            ai::ai_warm,
            ai::ai_probe,
            artikit::take_artikit_link,
            artikit::artikit_publish,
            artikit::artikit_activity,
            fonts::list_system_fonts
        ])
        .run(tauri::generate_context!())
        .expect("启动 Peekit 失败");
}
