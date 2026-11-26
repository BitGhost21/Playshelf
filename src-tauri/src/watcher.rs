// ============================================
// VLC Media Library — File System Watcher
// ============================================
//
// Watches the user's configured folders for new, deleted, or
// renamed video files and emits Tauri events so the frontend
// can update the library in real time without manual rescanning.

use crate::scanner::{VideoFile, VIDEO_EXTENSIONS};
use chrono::{DateTime, Utc};
use notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEventKind};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// Payload emitted when a new video file is detected.
#[derive(Debug, Clone, serde::Serialize)]
pub struct FileAddedPayload {
    pub video: VideoFile,
}

/// Payload emitted when a video file is removed.
#[derive(Debug, Clone, serde::Serialize)]
pub struct FileRemovedPayload {
    pub path: String,
}

/// Handle for a running file watcher. Drop it to stop watching.
pub struct WatcherHandle {
    _debouncer: notify_debouncer_mini::Debouncer<notify::RecommendedWatcher>,
}

/// Start watching the given folders for video file changes.
/// Returns a WatcherHandle that keeps the watcher alive.
pub fn start_watcher(
    app: AppHandle,
    folders: Vec<String>,
) -> Result<WatcherHandle, String> {
    let app_handle = Arc::new(Mutex::new(app));

    let mut debouncer = new_debouncer(Duration::from_millis(500), move |result: Result<Vec<notify_debouncer_mini::DebouncedEvent>, notify::Error>| {
        let events = match result {
            Ok(events) => events,
            Err(e) => {
                eprintln!("Watcher error: {:?}", e);
                return;
            }
        };

        let app = match app_handle.lock() {
            Ok(a) => a.clone(),
            Err(_) => return,
        };

        for event in events {
            let path = event.path;
            let path_str = path.to_string_lossy().to_string();

            // Only process video files
            if !is_video_file(&path) {
                continue;
            }

            match event.kind {
                DebouncedEventKind::Any => {
                    if path.exists() && path.is_file() {
                        // File created or modified — emit as added
                        if let Some(video) = build_video_file(&path) {
                            let _ = app.emit("library:file-added", FileAddedPayload { video });
                        }
                    } else {
                        // File removed
                        let _ = app.emit("library:file-removed", FileRemovedPayload { path: path_str });
                    }
                }
                DebouncedEventKind::AnyContinuous => {
                    // Continuous events during bulk operations — skip to avoid noise
                }
                _ => {
                    // Future variants — ignore gracefully
                }
            }
        }
    })
    .map_err(|e| format!("Failed to create file watcher: {}", e))?;

    // Watch each folder
    for folder in &folders {
        let folder_path = Path::new(folder);
        if folder_path.exists() && folder_path.is_dir() {
            if let Err(e) = debouncer.watcher().watch(folder_path, RecursiveMode::Recursive) {
                eprintln!("Could not watch folder '{}': {}", folder, e);
            }
        }
    }

    Ok(WatcherHandle {
        _debouncer: debouncer,
    })
}

/// Check if a path has a recognized video extension.
fn is_video_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let ext = format!(".{}", e.to_lowercase());
            VIDEO_EXTENSIONS.contains(&ext.as_str())
        })
        .unwrap_or(false)
}

/// Build a VideoFile struct from a file path (for newly detected files).
fn build_video_file(path: &Path) -> Option<VideoFile> {
    if !path.is_file() {
        return None;
    }

    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown")
        .to_string();

    let folder = path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();

    let (size_bytes, modified_date, modified_timestamp) = match fs::metadata(path) {
        Ok(meta) => {
            let size = meta.len();
            let (date_str, timestamp) = match meta.modified() {
                Ok(time) => {
                    let duration = time.duration_since(UNIX_EPOCH).unwrap_or_default();
                    let secs = duration.as_secs();
                    (format_date_simple(secs), secs)
                }
                Err(_) => ("Unknown".to_string(), 0),
            };
            (size, date_str, timestamp)
        }
        Err(_) => (0, "Unknown".to_string(), 0),
    };

    let abs_path = path
        .canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .to_string();

    // Strip Windows \\?\ prefix
    let abs_path = if abs_path.starts_with(r"\\?\") {
        abs_path[4..].to_string()
    } else {
        abs_path
    };

    // Extract video resolution (width/height) from metadata
    let (width, height) = crate::metadata::extract_resolution(path)
        .map(|(w, h)| (Some(w), Some(h)))
        .unwrap_or((None, None));

    Some(VideoFile {
        path: abs_path,
        name,
        size_bytes,
        folder,
        modified_date,
        modified_timestamp,
        is_favorite: false,
        thumbnail_path: None,
        width,
        height,
    })
}

/// Simple date formatter (same approach as scanner.rs).
fn format_date_simple(secs: u64) -> String {
    match DateTime::from_timestamp(secs as i64, 0) {
        Some(datetime) => {
            let local = datetime.with_timezone(&Utc);
            local.format("%Y-%m-%d").to_string()
        }
        None => "Unknown".to_string(),
    }
}
