// ============================================
// VLC Media Library — Video Metadata Extraction
// ============================================
//
// Extracts video resolution (width/height) from video files.
// Currently supports MP4-based formats using mp4parse crate.
// Other formats return None (graceful degradation).

use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use mp4parse::read_mp4;

/// Extract video resolution from a video file.
/// Returns (width, height) or None if extraction fails or format unsupported.
pub fn extract_resolution(path: &Path) -> Option<(u32, u32)> {
    let ext = path.extension()?.to_str()?.to_lowercase();

    match ext.as_str() {
        "mp4" | "m4v" | "mov" => extract_mp4_resolution(path),
        "mkv" | "webm" => extract_mkv_resolution(path),
        _ => None, // Unsupported format - return None gracefully
    }
}

/// Extract resolution from MKV/WebM container using matroska crate.
fn extract_mkv_resolution(path: &Path) -> Option<(u32, u32)> {
    let file = File::open(path).ok()?;
    let reader = BufReader::new(file);

    // Unreadable/unusual files just get no badge — no need to log each one.
    let mkv = matroska::Matroska::open(reader).ok()?;

    // Use the first video track with sensible dimensions
    for track in &mkv.tracks {
        if track.tracktype == matroska::Tracktype::Video {
            if let matroska::Settings::Video(ref video) = track.settings {
                let width = video.pixel_width as u32;
                let height = video.pixel_height as u32;
                if width > 0 && height > 0 && width <= 7680 && height <= 4320 {
                    return Some((width, height));
                }
            }
        }
    }
    None
}

/// Extract resolution from MP4 container using mp4parse crate.
fn extract_mp4_resolution(path: &Path) -> Option<(u32, u32)> {
    let file = File::open(path).ok()?;
    let mut reader = BufReader::new(file);
    let mp4 = read_mp4(&mut reader).ok()?;

    // Use the first track with sensible dimensions (audio tracks report 0x0)
    for track in &mp4.tracks {
        if let Some(ref tkhd) = track.tkhd {
            // MP4 stores width/height as fixed-point 16.16 values
            let width = (tkhd.width >> 16) as u32;
            let height = (tkhd.height >> 16) as u32;
            if width > 0 && height > 0 && width <= 7680 && height <= 4320 {
                return Some((width, height));
            }
        }
    }
    None
}