// ============================================
// VLC Media Library — Main Entry Point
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

/// Holds the file watcher handle in Tauri's managed state.
/// Wrapped in Mutex<Option<...>> so it can be replaced when
/// watched folders change.
struct WatcherState(Mutex<Option<watcher::WatcherHandle>>);

fn main() {
    println!(">>> Starting VLC Media Library...");
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(WatcherState(Mutex::new(None)))
        .setup(|app| {
            println!(">>> Tauri setup hook entered!");
            let handle = app.handle();
            let windows = handle.webview_windows();
            println!(">>> Available windows: {:?}", windows.keys().collect::<Vec<_>>());
            if let Some(win) = handle.get_webview_window("main") {
                println!(">>> Window 'main' found! Visible: {:?}", win.is_visible());
                let icon = tauri::include_image!("icons/icon.png");
                if let Err(e) = win.set_icon(icon) {
                    eprintln!(">>> Failed to set window icon: {}", e);
                } else {
                    println!(">>> Window icon set successfully from include_image!");
                }
                let _ = win.show();
                let _ = win.set_focus();
            } else {
                eprintln!(">>> Window 'main' NOT found!");
            }

            // Start the file watcher with the user's watched folders
            let app_handle = handle.clone();
            std::thread::spawn(move || {
                match persistence::load_settings(&app_handle) {
                    Ok(settings) => {
                        if !settings.watched_folders.is_empty() {
                            match watcher::start_watcher(app_handle.clone(), settings.watched_folders) {
                                Ok(watcher_handle) => {
                                    let state = app_handle.state::<WatcherState>();
                                    if let Ok(mut guard) = state.0.lock() {
                                        *guard = Some(watcher_handle);
                                    }
                                    println!(">>> File watcher started successfully");
                                }
                                Err(e) => eprintln!(">>> File watcher failed to start: {}", e),
                            }
                        } else {
                            println!(">>> No watched folders — file watcher not started");
                        }
                    }
                    Err(e) => eprintln!(">>> Could not load settings for watcher: {}", e),
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::scan_folders,
            commands::get_default_folders,
            commands::get_auto_scan_locations,
            commands::detect_vlc,
            commands::launch_vlc,
            commands::load_library,
            commands::save_library,
            commands::clear_library,
            commands::load_settings,
            commands::save_settings,
            commands::pick_vlc_binary,
            commands::open_external_url,
            commands::wait_and_save_snapshot,
            commands::toggle_favorite,
            commands::clear_thumbnails,
        ])
        .run(tauri::generate_context!())
        .expect("error while running VLC Media Library");
}
