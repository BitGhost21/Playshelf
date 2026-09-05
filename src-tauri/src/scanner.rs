// ============================================
// VLC Media Library — Folder Scanner
// ============================================
//
// Walks a list of directories recursively, filters for video files
// by extension, and returns metadata for each file found.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

/// A video file entry with metadata.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoFile {
    /// Full absolute path to the file.
    pub path: String,
    /// File name (e.g. "movie.mp4").
    pub name: String,
    /// File size in bytes.
    pub size_bytes: u64,
    /// Parent folder name (e.g. "Videos").
    pub folder: String,
    /// Last modified date as a human-readable string.
    pub modified_date: String,
    /// Last modified timestamp (seconds since UNIX epoch) for sorting.
    pub modified_timestamp: u64,
    /// Whether the user has favorited this video.
    #[serde(default)]
    pub is_favorite: bool,
    /// Absolute path to the cached thumbnail image (if generated).
    #[serde(default)]
    pub thumbnail_path: Option<String>,
}

/// Video file extensions to match (lowercase, with leading dot).
pub const VIDEO_EXTENSIONS: &[&str] = &[
    ".mp4", ".mkv", ".avi", ".mov", ".webm", ".flv", ".wmv",
];

/// Directories to skip when scanning (system, hidden, dependencies, and trash folders)
const IGNORED_DIRECTORIES: &[&str] = &[
    "$recycle.bin",
    "system volume information",
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "appdata",
    "node_modules",
    ".git",
    ".vscode",
    "recovery",
    "msocache",
    "perflogs",
    ".cache",
];

/// Scan the given folders for video files with configurable recursive depth and min size.
/// Skips inaccessible directories gracefully.
pub fn scan_folders(folders: &[String], recursive: bool, min_size_mb: u64) -> Vec<VideoFile> {
    let mut videos: Vec<VideoFile> = Vec::new();
    let min_bytes = min_size_mb.saturating_mul(1024 * 1024);

    for folder in folders {
        let folder_path = Path::new(folder);
        if !folder_path.exists() || !folder_path.is_dir() {
            continue;
        }

        let mut walker = WalkDir::new(folder_path).follow_links(true);
        if !recursive {
            walker = walker.max_depth(1);
        }

        for entry in walker
            .into_iter()
            .filter_entry(|e| {
                if e.file_type().is_dir() {
                    let name = e.file_name().to_string_lossy().to_lowercase();
                    if name.starts_with('.') || IGNORED_DIRECTORIES.contains(&name.as_str()) {
                        return false;
                    }
                }
                true
            })
            .filter_map(|e| e.ok())
        {
            let path = entry.path();

            // Skip directories
            if !path.is_file() {
                continue;
            }

            // Check extension
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| format!(".{}", e.to_lowercase()))
                .unwrap_or_default();

            if !VIDEO_EXTENSIONS.contains(&ext.as_str()) {
                continue;
            }

            // Check size if minimum size threshold is set
            let (size_bytes, modified_date, modified_timestamp) = match fs::metadata(path) {
                Ok(meta) => {
                    let size = meta.len();
                    if min_bytes > 0 && size < min_bytes {
                        continue;
                    }
                    let (date_str, timestamp) = match meta.modified() {
                        Ok(time) => {
                            let duration = time
                                .duration_since(UNIX_EPOCH)
                                .unwrap_or_default();
                            let secs = duration.as_secs();
                            let date = format_timestamp(secs);
                            (date, secs)
                        }
                        Err(_) => ("Unknown".to_string(), 0),
                    };
                    (size, date_str, timestamp)
                }
                Err(_) => (0, "Unknown".to_string(), 0),
            };

            // Gather file name and parent folder name
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_string();

            let folder_name = path
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();

            let abs_path = path
                .canonicalize()
                .unwrap_or_else(|_| path.to_path_buf())
                .to_string_lossy()
                .to_string();

            // On Windows, strip the \\?\ prefix from canonicalized paths
            let abs_path = if abs_path.starts_with(r"\\?\") {
                abs_path[4..].to_string()
            } else {
                abs_path
            };

            videos.push(VideoFile {
                path: abs_path,
                name,
                size_bytes,
                folder: folder_name,
                modified_date,
                modified_timestamp,
                is_favorite: false,
                thumbnail_path: None,
            });
        }
    }

    // Sort by name by default
    videos.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    videos
}

/// Format a UNIX timestamp into a simple date string.
fn format_timestamp(secs: u64) -> String {
    // Simple date formatting without pulling in chrono
    let days = secs / 86400;
    let years = 1970 + days / 365; // Approximate, close enough for display
    let remaining_days = days % 365;

    // Very rough month calculation
    let month_days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut month = 0;
    let mut day = remaining_days;
    for (i, &md) in month_days.iter().enumerate() {
        if day < md as u64 {
            month = i + 1;
            break;
        }
        day -= md as u64;
        if i == 11 {
            month = 12;
        }
    }

    format!("{:04}-{:02}-{:02}", years, month, day + 1)
}
