// ============================================
// Media Library for VLC — Persistence Module
// ============================================
//
// Reads and writes library.json and settings.json to the app's
// local data directory. Uses serde_json for serialization.
//
// library.json has ONE owner: this module. Every change goes through
// `update_library`, which holds a lock for the whole read-modify-write so
// two changes (e.g. a finished thumbnail and a rescan) can never overwrite
// each other. Files are written atomically (temp file + rename), so a crash
// mid-save can't leave a half-written file behind.

use crate::scanner::VideoFile;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

/// Serialises every read-modify-write of library.json.
static LIBRARY_LOCK: Mutex<()> = Mutex::new(());

/// App settings persisted to disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    /// Folders the user added by hand with the folder picker.
    pub watched_folders: Vec<String>,
    /// Also scan the auto-detected places (Videos, Downloads, other drives).
    /// These are worked out fresh every time, so new drives are picked up.
    #[serde(default = "default_true")]
    pub auto_detect_folders: bool,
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
    /// Card density: "comfortable" or "compact"
    #[serde(default = "default_density")]
    pub card_density: String,
    /// Whether user has completed or dismissed the initial storage scan prompt
    #[serde(default)]
    pub has_completed_initial_scan: bool,
    /// The video most recently launched from this app (for the "Last opened"
    /// tag). Only what the app itself launched — nothing is read back from VLC.
    #[serde(default)]
    pub last_played_path: Option<String>,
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
            auto_detect_folders: true,
            vlc_path: None,
            theme: "dark".to_string(),
            vlc_fullscreen: false,
            vlc_single_instance: true,
            default_view: "grid".to_string(),
            min_file_size_mb: 0,
            card_density: "comfortable".to_string(),
            has_completed_initial_scan: false,
            last_played_path: None,
        }
    }
}

impl Settings {
    /// Every folder that should be scanned and watched: the auto-detected
    /// places (if enabled) followed by the user's own folders, without duplicates.
    pub fn all_scan_folders(&self) -> Vec<String> {
        let mut folders: Vec<String> = Vec::new();
        if self.auto_detect_folders {
            folders.extend(crate::platform::get_default_video_folders());
        }
        for folder in &self.watched_folders {
            if !folders.contains(folder) {
                folders.push(folder.clone());
            }
        }
        folders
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

/// Change the saved library safely: loads it, lets `change` edit it, and
/// saves it again — all while holding the library lock, so concurrent
/// changes are applied one after another instead of overwriting each other.
/// Returns whatever `change` returns.
pub fn update_library<R>(
    app: &AppHandle,
    change: impl FnOnce(&mut Vec<VideoFile>) -> R,
) -> Result<R, String> {
    // A panic in another update must not lock the library forever.
    let _guard = LIBRARY_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut videos = load_library(app)?;
    let result = change(&mut videos);
    let data = serde_json::to_string(&videos)
        .map_err(|e| format!("Could not serialize library: {}", e))?;
    write_atomic(&get_data_dir(app)?.join("library.json"), &data)?;
    Ok(result)
}

/// Write a file so readers only ever see the old or the new contents:
/// write a temp file next to it, then rename it over the original.
fn write_atomic(path: &Path, data: &str) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    fs::write(&tmp, data).map_err(|e| format!("Could not write {}: {}", name, e))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Could not save {}: {}", name, e)
    })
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

    write_atomic(&path, &data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_detect_off_scans_only_the_users_folders() {
        let settings = Settings {
            watched_folders: vec!["X:/My Videos".into()],
            auto_detect_folders: false,
            ..Settings::default()
        };
        assert_eq!(settings.all_scan_folders(), vec!["X:/My Videos".to_string()]);
    }

    #[test]
    fn auto_detect_on_adds_defaults_without_duplicates() {
        let defaults = crate::platform::get_default_video_folders();
        let mut watched = vec!["X:/My Videos".to_string()];
        // A folder that auto-detect also finds must not be listed twice
        watched.extend(defaults.first().cloned());
        let settings = Settings { watched_folders: watched, ..Settings::default() };

        let all = settings.all_scan_folders();
        assert!(all.starts_with(&defaults), "auto-detected places come first");
        assert!(all.contains(&"X:/My Videos".to_string()));
        let mut unique = all.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), all.len(), "no folder is listed twice");
    }

    #[test]
    fn settings_from_an_older_version_still_load() {
        // Old settings.json files lack newer fields; they must get defaults
        let old = r#"{ "watched_folders": [], "vlc_path": null, "theme": "dark" }"#;
        let settings: Settings = serde_json::from_str(old).unwrap();
        assert!(settings.auto_detect_folders);
        assert!(settings.vlc_single_instance);
        assert_eq!(settings.default_view, "grid");
    }
}
