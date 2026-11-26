// ============================================
// Media Library for VLC — Folder Scanner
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
    /// Length of the video in seconds (MP4/MOV/MKV/WebM only).
    #[serde(default)]
    pub duration_secs: Option<u64>,
    /// Which version of the metadata reader produced this entry. Entries from
    /// an older version are re-read on the next scan (see METADATA_VERSION).
    #[serde(default)]
    pub metadata_version: u32,
}

/// Bump this whenever `metadata.rs` learns to read something new, so saved
/// entries get re-read once instead of being reused from the cache forever.
/// 1 = resolution, 2 = resolution + duration.
pub const METADATA_VERSION: u32 = 2;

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
///
/// `cache` is the previously saved library: a file whose path, size and
/// modified time are unchanged reuses its saved entry instead of re-reading
/// the video headers, which makes rescans of big drives much faster.
pub fn scan_folders(folders: &[String], min_size_mb: u64, cache: &[VideoFile]) -> Vec<VideoFile> {
    let mut videos: Vec<VideoFile> = Vec::new();
    let min_bytes = min_size_mb.saturating_mul(1024 * 1024);
    let cached: std::collections::HashMap<&str, &VideoFile> =
        cache.iter().map(|v| (v.path.as_str(), v)).collect();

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

            // Cheap checks first, before parsing any video headers
            let (size, modified) = file_stats(path);
            if size < min_bytes {
                continue;
            }

            // Unchanged since the last scan? Reuse the saved entry as-is.
            if let Some(old) = cached.get(absolute_path(path).as_str()) {
                if is_still_fresh(old, size, modified) {
                    videos.push((*old).clone());
                    continue;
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

/// Can a saved entry be reused for a file with this size and modified time?
pub fn is_still_fresh(saved: &VideoFile, size: u64, modified: u64) -> bool {
    saved.size_bytes == size
        && saved.modified_timestamp == modified
        && saved.metadata_version == METADATA_VERSION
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

    let (size_bytes, modified_timestamp) = file_stats(path);
    let abs_path = absolute_path(path);

    let info = crate::metadata::extract_info(path);

    Some(VideoFile {
        path: abs_path,
        name,
        size_bytes,
        folder,
        modified_date: format_date(modified_timestamp),
        modified_timestamp,
        is_favorite: false,
        thumbnail_path: None,
        width: info.resolution.map(|(w, _)| w),
        height: info.resolution.map(|(_, h)| h),
        duration_secs: info.duration_secs,
        metadata_version: METADATA_VERSION,
    })
}

/// Size in bytes and last-modified time (seconds since 1970) of a file.
/// Cheap: one filesystem call, no file contents are read.
fn file_stats(path: &Path) -> (u64, u64) {
    match fs::metadata(path) {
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
    }
}

/// Full, normalized path of a file — the key used to identify a video.
fn absolute_path(path: &Path) -> String {
    let abs = path
        .canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .to_string();
    // On Windows, canonicalize() adds a \\?\ prefix — strip it.
    abs.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(abs)
}

/// Format a UNIX timestamp as a local YYYY-MM-DD date string.
fn format_date(secs: u64) -> String {
    match DateTime::from_timestamp(secs as i64, 0) {
        Some(dt) if secs > 0 => dt.with_timezone(&Local).format("%Y-%m-%d").to_string(),
        _ => "Unknown".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A fresh, empty temp folder for one test.
    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vlcml-test-{}-{}", name, std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn video(path: &str) -> VideoFile {
        VideoFile {
            path: path.to_string(),
            name: "x.mp4".to_string(),
            size_bytes: 10,
            folder: String::new(),
            modified_date: String::new(),
            modified_timestamp: 100,
            is_favorite: false,
            thumbnail_path: None,
            width: None,
            height: None,
            duration_secs: None,
            metadata_version: METADATA_VERSION,
        }
    }

    #[test]
    fn recognises_video_extensions_case_insensitively() {
        assert!(is_video_file(Path::new("movie.MKV")));
        assert!(is_video_file(Path::new("clip.mp4")));
        assert!(!is_video_file(Path::new("notes.txt")));
        assert!(!is_video_file(Path::new("no_extension")));
    }

    #[test]
    fn keeps_favorites_and_thumbnails_across_a_rescan() {
        let mut saved = video("C:/a.mp4");
        saved.is_favorite = true;
        saved.thumbnail_path = Some("thumb.jpg".into());

        let merged = keep_user_data(vec![video("C:/a.mp4"), video("C:/new.mp4")], &[saved]);

        assert!(merged[0].is_favorite);
        assert_eq!(merged[0].thumbnail_path.as_deref(), Some("thumb.jpg"));
        assert!(!merged[1].is_favorite, "new videos start unfavorited");
    }

    #[test]
    fn freshness_requires_same_size_and_time() {
        let saved = video("C:/a.mp4");
        assert!(is_still_fresh(&saved, 10, 100));
        assert!(!is_still_fresh(&saved, 11, 100));
        assert!(!is_still_fresh(&saved, 10, 101));

        // Saved by an older app version (no duration yet): must be re-read
        let old = VideoFile { metadata_version: 1, ..saved };
        assert!(!is_still_fresh(&old, 10, 100));
    }

    #[test]
    fn rescan_reuses_cached_entry_for_unchanged_file() {
        let dir = temp_dir("cache");
        let file = dir.join("clip.mp4");
        fs::write(&file, vec![0u8; 2048]).unwrap();
        let folders = vec![dir.to_string_lossy().to_string()];

        // First scan builds the entry from disk (dummy file -> no resolution)
        let first = scan_folders(&folders, 0, &[]);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].width, None);

        // Pretend the saved library knew its resolution. An unchanged file
        // must reuse that entry instead of re-reading the file.
        let mut cached = first[0].clone();
        cached.width = Some(1920);
        let second = scan_folders(&folders, 0, &[cached.clone()]);
        assert_eq!(second[0].width, Some(1920), "unchanged file should come from the cache");

        // Change the file: the cache entry is stale and must be rebuilt.
        fs::write(&file, vec![0u8; 4096]).unwrap();
        let third = scan_folders(&folders, 0, &[cached]);
        assert_eq!(third[0].size_bytes, 4096);
        assert_eq!(third[0].width, None, "changed file should be re-read");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn skips_small_files_and_ignored_folders_but_not_the_chosen_root() {
        // The chosen folder itself starts with '.', which would be ignored as a subfolder
        let dir = temp_dir("filters").join(".my-videos");
        fs::create_dir_all(dir.join("node_modules")).unwrap();
        fs::write(dir.join("big.mp4"), vec![0u8; 2 * 1024 * 1024]).unwrap();
        fs::write(dir.join("small.mp4"), vec![0u8; 10]).unwrap();
        fs::write(dir.join("node_modules").join("skip.mp4"), vec![0u8; 2 * 1024 * 1024]).unwrap();
        fs::write(dir.join("readme.txt"), b"not a video").unwrap();

        let found = scan_folders(&[dir.to_string_lossy().to_string()], 1, &[]);
        let names: Vec<&str> = found.iter().map(|v| v.name.as_str()).collect();
        assert_eq!(names, vec!["big.mp4"]);

        let _ = fs::remove_dir_all(dir.parent().unwrap());
    }
}
