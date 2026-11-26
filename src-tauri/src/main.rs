// ============================================
// Media Library for VLC — Main Entry Point
// ============================================
//
// Registers all Tauri commands and plugins, then launches the app.

#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod commands;
mod persistence;
mod platform;
mod scanner;
mod thumbnails;
mod watcher;
mod metadata;

use std::sync::Mutex;
use tauri::Manager;
use watcher::WatcherState;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(WatcherState(Mutex::new(None)))
        .setup(|app| {
            let handle = app.handle();
            if let Some(win) = handle.get_webview_window("main") {
                if let Err(e) = win.set_icon(tauri::include_image!("icons/icon.png")) {
                    eprintln!("Failed to set window icon: {}", e);
                }
            }

            // Start the file watcher for the user's saved folders (off the main thread).
            let app_handle = handle.clone();
            std::thread::spawn(move || {
                let folders = match persistence::load_settings(&app_handle) {
                    Ok(settings) => settings.all_scan_folders(),
                    Err(e) => {
                        eprintln!("Could not load settings for watcher: {}", e);
                        return;
                    }
                };
                if folders.is_empty() {
                    return;
                }
                match watcher::start_watcher(app_handle.clone(), folders) {
                    Ok(watcher_handle) => {
                        if let Ok(mut guard) = app_handle.state::<WatcherState>().0.lock() {
                            *guard = Some(watcher_handle);
                        }
                    }
                    Err(e) => eprintln!("File watcher failed to start: {}", e),
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::scan_folders,
            commands::get_default_folders,
            commands::pick_folder,
            commands::restart_watcher,
            commands::get_scan_folders,
            commands::detect_vlc,
            commands::launch_vlc,
            commands::load_library,
            commands::clear_library,
            commands::load_settings,
            commands::save_settings,
            commands::pick_vlc_binary,
            commands::open_external_url,
            commands::show_in_folder,
            commands::wait_and_save_snapshot,
            commands::toggle_favorite,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Media Library for VLC");
}
