// ============================================
// Media Library for VLC — Tauri Commands
// ============================================
//
// Each function here is a single-purpose Tauri command exposed to
// the frontend via `invoke()`. Kept thin — delegates to scanner,
// platform, and persistence modules.

use crate::persistence::Settings;
use crate::scanner::VideoFile;
use crate::{persistence, platform, scanner, watcher};
use tauri::{AppHandle, Manager};

/// Scan the given folders for video files, save the result as the library
/// (keeping favorites and thumbnails) and return it.
/// Runs on a background thread so a large scan never freezes the window.
#[tauri::command]
pub async fn scan_folders(
    app: AppHandle,
    folders: Vec<String>,
    min_size_mb: Option<u64>,
) -> Result<Vec<VideoFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // The saved library doubles as a cache: unchanged files aren't re-parsed.
        let cache = persistence::load_library(&app).unwrap_or_default();
        let scanned = scanner::scan_folders(&folders, min_size_mb.unwrap_or(0), &cache);
        // Merge with the library as it is *now* (not as it was when the scan
        // started), so a favorite toggled during a long scan isn't lost.
        persistence::update_library(&app, |library| {
            let merged = scanner::keep_user_data(scanned, library);
            *library = merged.clone();
            merged
        })
    })
    .await
    .map_err(|e| format!("Scan failed: {}", e))?
}

/// Get the default places to scan: ~/Videos, ~/Downloads and other storage drives.
#[tauri::command]
pub fn get_default_folders() -> Vec<String> {
    platform::get_default_video_folders()
}

/// Open a native folder picker so the user can add a watched folder.
/// Returns null if the user cancels.
#[tauri::command]
pub fn pick_folder(app: AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog()
        .file()
        .set_title("Choose a folder with videos")
        .blocking_pick_folder()
        .map(|p| p.to_string())
}

/// The full list of folders to scan: auto-detected places + the user's own folders.
#[tauri::command]
pub fn get_scan_folders(app: AppHandle) -> Result<Vec<String>, String> {
    Ok(persistence::load_settings(&app)?.all_scan_folders())
}

/// Stop the current file watcher and start a new one for the current scan folders.
/// Called whenever the folder settings change.
#[tauri::command]
pub fn restart_watcher(
    app: AppHandle,
    state: tauri::State<'_, watcher::WatcherState>,
) -> Result<(), String> {
    let folders = persistence::load_settings(&app)?.all_scan_folders();
    let mut guard = state
        .0
        .lock()
        .map_err(|_| "Watcher state is unavailable".to_string())?;
    // Drop the old watcher first so we never watch removed folders.
    *guard = None;
    if !folders.is_empty() {
        *guard = Some(watcher::start_watcher(app, folders)?);
    }
    Ok(())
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

/// Clear the video library cache from disk and wipe cached thumbnails.
#[tauri::command]
pub fn clear_library(app: AppHandle) -> Result<(), String> {
    use crate::thumbnails;
    if let Ok(data_dir) = app.path().app_local_data_dir() {
        let _ = thumbnails::clear_thumbnail_cache(&data_dir);
    }
    persistence::update_library(&app, |library| library.clear())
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

/// Open an external web page (e.g. VLC's download page) in the default browser.
/// Only https:// links are allowed, so this can't be used to launch local programs.
#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !url.starts_with("https://") {
        return Err("Only https:// links can be opened".to_string());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Open the system file manager (Explorer / Finder / Files) with the given
/// video or folder selected. Only existing paths are accepted.
#[tauri::command]
pub fn show_in_folder(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !std::path::Path::new(&path).exists() {
        return Err("That file or folder no longer exists".to_string());
    }
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| format!("Could not open the folder: {}", e))
}

/// Save app settings to disk.
#[tauri::command]
pub fn save_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    persistence::save_settings(&app, &settings)
}

/// Generates a 5s snapshot in the background using an invisible headless VLC process,
/// converts it to JPEG, updates the library cache, and returns the JPEG path.
#[tauri::command]
pub async fn wait_and_save_snapshot(
    app: AppHandle,
    vlc_path: String,
    video_path: String,
) -> Result<Option<String>, String> {
    use crate::thumbnails;

    let data_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Could not resolve app data dir: {}", e))?;

    let thumb_dir = thumbnails::get_thumb_cache_dir(&data_dir)?;

    let vlc_path_clone = vlc_path.clone();
    let video_path_clone = video_path.clone();
    let thumb_path = tauri::async_runtime::spawn_blocking(move || {
        thumbnails::generate_invisible_snapshot(&vlc_path_clone, &video_path_clone, &thumb_dir)
    })
    .await
    .map_err(|e| format!("Snapshot task panicked: {}", e))??;

    if let Some(ref path) = thumb_path {
        persistence::update_library(&app, |library| {
            if let Some(v) = library.iter_mut().find(|v| v.path == video_path) {
                v.thumbnail_path = Some(path.clone());
            }
        })?;
    }

    Ok(thumb_path)
}

/// Toggle the favorite status of a video by its path.
/// Returns the new favorite state (true = favorited, false = unfavorited).
#[tauri::command]
pub fn toggle_favorite(app: AppHandle, video_path: String) -> Result<bool, String> {
    persistence::update_library(&app, |library| {
        match library.iter_mut().find(|v| v.path == video_path) {
            Some(video) => {
                video.is_favorite = !video.is_favorite;
                video.is_favorite
            }
            None => false,
        }
    })
}
