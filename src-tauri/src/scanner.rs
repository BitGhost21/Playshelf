// ============================================
// VLC Media Library — Folder Scanner
// ============================================
//
// Walks a list of directories recursively, filters for video files
// by extension, and returns metadata for each file found.

use chrono::{DateTime, Local};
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
    /// Video width in pixels (e.g., 1920).
    #[serde(default)]
    pub width: Option<u32>,
    /// Video height in pixels (e.g., 1080).
    #[serde(default)]
    pub height: Option<u32>,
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

/// Scan the given folders (and all their subfolders) for video files,
/// skipping files smaller than `min_size_mb`. Skips inaccessible directories gracefully.
pub fn scan_folders(folders: &[String], min_size_mb: u64) -> Vec<VideoFile> {
    let mut videos: Vec<VideoFile> = Vec::new();
    let min_bytes = min_size_mb.saturating_mul(1024 * 1024);

    for folder in folders {
        let folder_path = Path::new(folder);
        if !folder_path.exists() || !folder_path.is_dir() {
            continue;
        }

        // Don't follow symlinks/junctions: they can loop or jump to other drives.
        for entry in WalkDir::new(folder_path)
            .into_iter()
            .filter_entry(|e| {
                // Only filter subfolders — never the folder the user chose (depth 0).
                if e.depth() > 0 && e.file_type().is_dir() {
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
            if !entry.file_type().is_file() || !is_video_file(path) {
                continue;
            }

            // Cheap size check first, before parsing any video headers
            if min_bytes > 0 {
                match fs::metadata(path) {
                    Ok(meta) if meta.len() >= min_bytes => {}
                    _ => continue,
                }
            }

            if let Some(video) = build_video_file(path) {
                videos.push(video);
            }
        }
    }

    // Remove duplicates by path (can happen if folders overlap)
    let mut seen = std::collections::HashSet::new();
    videos.retain(|v| seen.insert(v.path.clone()));

    // Sort by name by default
    videos.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    videos
}

/// Carry the user's own data (favorite flag, thumbnail) from the saved
/// library over to freshly scanned entries with the same path.
pub fn keep_user_data(mut scanned: Vec<VideoFile>, saved: &[VideoFile]) -> Vec<VideoFile> {
    let saved_by_path: std::collections::HashMap<&str, &VideoFile> =
        saved.iter().map(|v| (v.path.as_str(), v)).collect();
    for video in &mut scanned {
        if let Some(old) = saved_by_path.get(video.path.as_str()) {
            video.is_favorite = old.is_favorite;
            video.thumbnail_path = old.thumbnail_path.clone();
        }
    }
    scanned
}

/// True if the path has one of the supported video extensions.
pub fn is_video_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let ext = format!(".{}", e.to_lowercase());
            VIDEO_EXTENSIONS.contains(&ext.as_str())
        })
        .unwrap_or(false)
}

/// Build a VideoFile entry for one file on disk.
/// Used by both the folder scanner and the file watcher.
pub fn build_video_file(path: &Path) -> Option<VideoFile> {
    if !path.is_file() {
        return None;
    }

    let name = path.file_name()?.to_string_lossy().to_string();

    let folder = path
        .parent()
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    let (size_bytes, modified_timestamp) = match fs::metadata(path) {
        Ok(meta) => {
            let secs = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            (meta.len(), secs)
        }
        Err(_) => (0, 0),
    };

    let abs_path = path
        .canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .to_string();
    // On Windows, canonicalize() adds a \\?\ prefix — strip it.
    let abs_path = abs_path
        .strip_prefix(r"\\?\")
        .map(str::to_string)
        .unwrap_or(abs_path);

    let (width, height) = crate::metadata::extract_resolution(path)
        .map(|(w, h)| (Some(w), Some(h)))
        .unwrap_or((None, None));

    Some(VideoFile {
        path: abs_path,
        name,
        size_bytes,
        folder,
        modified_date: format_date(modified_timestamp),
        modified_timestamp,
        is_favorite: false,
        thumbnail_path: None,
        width,
        height,
    })
}

/// Format a UNIX timestamp as a local YYYY-MM-DD date string.
fn format_date(secs: u64) -> String {
    match DateTime::from_timestamp(secs as i64, 0) {
        Some(dt) if secs > 0 => dt.with_timezone(&Local).format("%Y-%m-%d").to_string(),
        _ => "Unknown".to_string(),
    }
}
