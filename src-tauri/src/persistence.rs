// ============================================
// VLC Media Library — Persistence Module
// ============================================
//
// Reads and writes library.json and settings.json to the app's
// local data directory. Uses serde_json for serialization.

use crate::scanner::VideoFile;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// App settings persisted to disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    /// Folders the user wants scanned for video files.
    pub watched_folders: Vec<String>,
    /// Path to the VLC executable (auto-detected or manually set).
    pub vlc_path: Option<String>,
    /// UI theme: "dark" or "light".
    pub theme: String,
    /// Launch VLC in fullscreen mode (--fullscreen)
    #[serde(default)]
    pub vlc_fullscreen: bool,
    /// Reuse a single VLC instance (--one-instance)
    #[serde(default = "default_true")]
    pub vlc_single_instance: bool,
    /// Default view mode: "grid" or "list"
    #[serde(default = "default_view_mode")]
    pub default_view: String,
    /// Minimum file size in MB to index (0 = any size)
    #[serde(default)]
    pub min_file_size_mb: u64,
    /// Scan subfolders recursively
    #[serde(default = "default_true")]
    pub recursive_scan: bool,
    /// Card density: "comfortable" or "compact"
    #[serde(default = "default_density")]
    pub card_density: String,
    /// Whether user has completed or dismissed the initial storage scan prompt
    #[serde(default)]
    pub has_completed_initial_scan: bool,
    /// Automatically generate video thumbnails using VLC after scanning
    #[serde(default = "default_true")]
    pub auto_generate_thumbnails: bool,
}

fn default_true() -> bool {
    true
}

fn default_view_mode() -> String {
    "grid".to_string()
}

fn default_density() -> String {
    "comfortable".to_string()
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            watched_folders: Vec::new(),
            vlc_path: None,
            theme: "dark".to_string(),
            vlc_fullscreen: false,
            vlc_single_instance: true,
            default_view: "grid".to_string(),
            min_file_size_mb: 0,
            recursive_scan: true,
            card_density: "comfortable".to_string(),
            has_completed_initial_scan: false,
            auto_generate_thumbnails: true,
        }
    }
}

/// Get the app's data directory, creating it if needed.
fn get_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let data_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Could not resolve app data dir: {}", e))?;

    if !data_dir.exists() {
        fs::create_dir_all(&data_dir)
            .map_err(|e| format!("Could not create app data dir: {}", e))?;
    }

    Ok(data_dir)
}

/// Load the cached video library from disk.
pub fn load_library(app: &AppHandle) -> Result<Vec<VideoFile>, String> {
    let path = get_data_dir(app)?.join("library.json");

    if !path.exists() {
        return Ok(Vec::new());
    }

    let data = fs::read_to_string(&path)
        .map_err(|e| format!("Could not read library.json: {}", e))?;

    match serde_json::from_str(&data) {
        Ok(videos) => Ok(videos),
        Err(e) => {
            // Backup corrupted file and start fresh
            eprintln!("Library JSON corrupted: {}", e);
            let backup_path = get_data_dir(app)?.join("library.json.corrupted");
            let _ = fs::rename(&path, &backup_path);
            eprintln!("Backed up to: {:?}", backup_path);
            Ok(Vec::new())
        }
    }
}

/// Save the video library to disk.
pub fn save_library(app: &AppHandle, videos: &[VideoFile]) -> Result<(), String> {
    let path = get_data_dir(app)?.join("library.json");

    let data = serde_json::to_string_pretty(videos)
        .map_err(|e| format!("Could not serialize library: {}", e))?;

    fs::write(&path, data)
        .map_err(|e| format!("Could not write library.json: {}", e))?;

    Ok(())
}

/// Load settings from disk.
pub fn load_settings(app: &AppHandle) -> Result<Settings, String> {
    let path = get_data_dir(app)?.join("settings.json");

    if !path.exists() {
        return Ok(Settings::default());
    }

    let data = fs::read_to_string(&path)
        .map_err(|e| format!("Could not read settings.json: {}", e))?;

    match serde_json::from_str(&data) {
        Ok(settings) => Ok(settings),
        Err(e) => {
            eprintln!("Settings JSON corrupted: {}", e);
            let backup_path = get_data_dir(app)?.join("settings.json.corrupted");
            let _ = fs::rename(&path, &backup_path);
            eprintln!("Backed up to: {:?}", backup_path);
            Ok(Settings::default())
        }
    }
}

/// Save settings to disk.
pub fn save_settings(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let path = get_data_dir(app)?.join("settings.json");

    let data = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Could not serialize settings: {}", e))?;

    fs::write(&path, data)
        .map_err(|e| format!("Could not write settings.json: {}", e))?;

    Ok(())
}
