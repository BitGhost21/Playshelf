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

use tauri::Manager;

fn main() {
    println!(">>> Starting VLC Media Library...");
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            println!(">>> Tauri setup hook entered!");
            let handle = app.handle();
            let windows = handle.webview_windows();
            println!(">>> Available windows: {:?}", windows.keys().collect::<Vec<_>>());
            if let Some(win) = handle.get_webview_window("main") {
                println!(">>> Window 'main' found! Visible: {:?}", win.is_visible());
                let _ = win.show();
                let _ = win.set_focus();
            } else {
                eprintln!(">>> Window 'main' NOT found!");
            }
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running VLC Media Library");
}
