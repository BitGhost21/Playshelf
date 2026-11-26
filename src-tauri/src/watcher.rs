// ============================================
// VLC Media Library — File System Watcher
// ============================================
//
// Watches the user's configured folders for new, deleted, or
// renamed video files and emits Tauri events so the frontend
// can update the library in real time without manual rescanning.

use crate::scanner::{build_video_file, is_video_file, VideoFile};
use notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEventKind};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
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

/// Tauri managed state holding the active watcher (if any).
/// Replacing the inner value drops the old watcher, which stops it.
pub struct WatcherState(pub Mutex<Option<WatcherHandle>>);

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

