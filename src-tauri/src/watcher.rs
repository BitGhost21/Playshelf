// ============================================
// Media Library for VLC — File System Watcher
// ============================================
//
// Watches the user's configured folders for new, deleted, or
// renamed video files and emits Tauri events so the frontend
// can update the library in real time without manual rescanning.

use crate::persistence;
use crate::scanner::{build_video_file, is_video_file, keep_user_data, VideoFile};
use notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEventKind};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// Payload of the `library:changed` event: one per burst of file changes.
#[derive(Debug, Clone, serde::Serialize)]
pub struct LibraryChangedPayload {
    /// Videos that were added or modified (already saved to library.json).
    pub added: Vec<VideoFile>,
    /// Paths of videos that were deleted or moved away.
    pub removed: Vec<String>,
    /// How many of `added` are brand-new (not just modified).
    pub new_count: usize,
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

        // Collect the whole burst first (e.g. 50 files copied at once)...
        let mut added: Vec<VideoFile> = Vec::new();
        let mut removed: Vec<String> = Vec::new();
        for event in events {
            // Continuous events fire during long copies; the final Any event follows
            if event.kind != DebouncedEventKind::Any || !is_video_file(&event.path) {
                continue;
            }
            if event.path.is_file() {
                if let Some(video) = build_video_file(&event.path) {
                    added.push(video);
                }
            } else {
                removed.push(event.path.to_string_lossy().to_string());
            }
        }
        if added.is_empty() && removed.is_empty() {
            return;
        }

        // ...then apply it to the library in ONE locked update and ONE event.
        let update = persistence::update_library(&app, |library| {
            library.retain(|v| !removed.contains(&v.path));
            // A "new" file may just be a modified one: keep its favorite/thumbnail
            let added = keep_user_data(added, library);
            let new_count = added
                .iter()
                .filter(|a| !library.iter().any(|v| v.path == a.path))
                .count();
            library.retain(|v| !added.iter().any(|a| a.path == v.path));
            library.extend(added.iter().cloned());
            LibraryChangedPayload { added, removed: removed.clone(), new_count }
        });
        match update {
            Ok(payload) => {
                let _ = app.emit("library:changed", payload);
            }
            Err(e) => eprintln!("Watcher could not update the library: {}", e),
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

