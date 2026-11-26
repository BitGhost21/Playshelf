// ============================================
// Media Library for VLC — Video Metadata Extraction
// ============================================
//
// Reads a video's resolution and length from its container headers
// (MP4/MOV via mp4parse, MKV/WebM via matroska) without decoding any video.
// Other formats, or files that can't be parsed, simply get no metadata.

use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use mp4parse::read_mp4;

/// What we can learn about a video from its headers. Every field is optional.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct VideoInfo {
    /// (width, height) in pixels, e.g. (1920, 1080)
    pub resolution: Option<(u32, u32)>,
    /// Length in whole seconds
    pub duration_secs: Option<u64>,
}

/// Read resolution and length from a video file's headers.
pub fn extract_info(path: &Path) -> VideoInfo {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_lowercase)
        .unwrap_or_default();

    match ext.as_str() {
        "mp4" | "m4v" | "mov" => extract_mp4_info(path),
        "mkv" | "webm" => extract_mkv_info(path),
        _ => None,
    }
    .unwrap_or_default()
}

/// A resolution that looks real (audio tracks report 0x0; cap at 8K).
fn sensible(width: u32, height: u32) -> Option<(u32, u32)> {
    (width > 0 && height > 0 && width <= 7680 && height <= 4320).then_some((width, height))
}

/// MKV/WebM: the Info segment holds the duration; video tracks the size.
fn extract_mkv_info(path: &Path) -> Option<VideoInfo> {
    let file = File::open(path).ok()?;
    let mkv = matroska::Matroska::open(BufReader::new(file)).ok()?;

    let resolution = mkv
        .tracks
        .iter()
        .filter(|t| t.tracktype == matroska::Tracktype::Video)
        .find_map(|t| match t.settings {
            matroska::Settings::Video(ref v) => sensible(v.pixel_width as u32, v.pixel_height as u32),
            _ => None,
        });

    let duration_secs = mkv.info.duration.map(|d| d.as_secs()).filter(|&s| s > 0);

    Some(VideoInfo { resolution, duration_secs })
}

/// MP4/MOV: each track has its own size and duration (in its own time units).
fn extract_mp4_info(path: &Path) -> Option<VideoInfo> {
    let file = File::open(path).ok()?;
    let mp4 = read_mp4(&mut BufReader::new(file)).ok()?;

    // MP4 stores width/height as fixed-point 16.16 values
    let resolution = mp4
        .tracks
        .iter()
        .filter_map(|t| t.tkhd.as_ref())
        .find_map(|tkhd| sensible(tkhd.width >> 16, tkhd.height >> 16));

    // The video is as long as its longest track
    let duration_secs = mp4
        .tracks
        .iter()
        .filter_map(|t| match (&t.duration, &t.timescale) {
            (Some(duration), Some(scale)) if scale.0 > 0 => Some(duration.0 / scale.0),
            _ => None,
        })
        .max()
        .filter(|&s| s > 0);

    Some(VideoInfo { resolution, duration_secs })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_or_unreadable_files_give_no_metadata() {
        assert_eq!(extract_info(Path::new("does-not-exist.mp4")), VideoInfo::default());
        assert_eq!(extract_info(Path::new("clip.avi")), VideoInfo::default());
    }

    // Needs real video files, so skipped by default. Run with:
    //   VLCML_TEST_VIDEOS="a.mp4;b.mkv" cargo test metadata -- --ignored --nocapture
    #[test]
    #[ignore]
    fn reads_resolution_and_duration_from_real_videos() {
        let Ok(list) = std::env::var("VLCML_TEST_VIDEOS") else { return };
        for path in list.split(';').filter(|p| !p.is_empty()) {
            let info = extract_info(Path::new(path));
            println!("{:?}  <-  {}", info, path);
            assert!(info.duration_secs.is_some(), "no duration for {}", path);
            assert!(info.resolution.is_some(), "no resolution for {}", path);
        }
    }
}
