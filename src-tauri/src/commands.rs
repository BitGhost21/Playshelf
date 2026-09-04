// ============================================
// VLC Media Library — Tauri Commands
// ============================================
//
// Each function here is a single-purpose Tauri command exposed to
// the frontend via `invoke()`. Kept thin — delegates to scanner,
// platform, and persistence modules.

use crate::persistence::Settings;
use crate::scanner::VideoFile;
use crate::{persistence, platform, scanner};
use tauri::AppHandle;

/// Scan the given folders for video files.
#[tauri::command]
pub fn scan_folders(
    folders: Vec<String>,
    recursive: Option<bool>,
    min_size_mb: Option<u64>,
) -> Result<Vec<VideoFile>, String> {
    Ok(scanner::scan_folders(
        &folders,
        recursive.unwrap_or(true),
        min_size_mb.unwrap_or(0),
    ))
}

/// Get the platform's default video folders (e.g. ~/Videos, ~/Downloads).
#[tauri::command]
pub fn get_default_folders() -> Vec<String> {
    platform::get_default_video_folders()
}

/// Get all auto-detected storage locations across the PC (user media folders + drives).
#[tauri::command]
pub fn get_auto_scan_locations() -> Vec<String> {
    platform::get_auto_scan_locations()
}

/// Auto-detect VLC's install path on the current OS.
/// Returns the path string if found, null otherwise.
#[tauri::command]
pub fn detect_vlc() -> Option<String> {
    platform::detect_vlc()
}

/// Launch VLC as a subprocess to play the given file.
#[tauri::command]
pub fn launch_vlc(
    vlc_path: String,
    file_path: String,
    extra_args: Option<Vec<String>>,
) -> Result<(), String> {
    platform::launch_vlc(&vlc_path, &file_path, extra_args)
}

/// Load the cached video library from disk.
#[tauri::command]
pub fn load_library(app: AppHandle) -> Result<Vec<VideoFile>, String> {
    persistence::load_library(&app)
}

/// Save the video library to disk (cache scan results).
#[tauri::command]
pub fn save_library(app: AppHandle, videos: Vec<VideoFile>) -> Result<(), String> {
    persistence::save_library(&app, &videos)
}

/// Clear the video library cache from disk.
#[tauri::command]
pub fn clear_library(app: AppHandle) -> Result<(), String> {
    persistence::save_library(&app, &[])
}

/// Load app settings from disk.
#[tauri::command]
pub fn load_settings(app: AppHandle) -> Result<Settings, String> {
    persistence::load_settings(&app)
}

/// Open a file dialog to pick the VLC executable.
#[tauri::command]
pub fn pick_vlc_binary(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let file = app.dialog().file().blocking_pick_file();
    Ok(file.map(|p| p.to_string()))
}

/// Open an external URL in the default browser.
#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_shell::ShellExt;
    app.shell().open(url, None).map_err(|e| e.to_string())
}

/// Save app settings to disk.
#[tauri::command]
pub fn save_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    persistence::save_settings(&app, &settings)
}
