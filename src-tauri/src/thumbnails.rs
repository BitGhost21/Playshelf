// ============================================
// Media Library for VLC — Thumbnail Generation
// ============================================
//
// Uses VLC's built-in headless scene filter to extract a single
// video frame, then downscales it to a compact JPEG thumbnail
// using the pure-Rust `image` crate. No ffmpeg required.

use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

/// Default thumbnail dimensions (width × height).
const THUMB_WIDTH: u32 = 320;
const THUMB_HEIGHT: u32 = 180;

/// Get the thumbnails cache directory inside the app data dir, creating it if needed.
pub fn get_thumb_cache_dir(app_data_dir: &Path) -> Result<PathBuf, String> {
    let thumb_dir = app_data_dir.join("thumbnails");
    if !thumb_dir.exists() {
        fs::create_dir_all(&thumb_dir)
            .map_err(|e| format!("Could not create thumbnail cache dir: {}", e))?;
    }
    Ok(thumb_dir)
}

/// Compute a deterministic cache filename from a video path.
/// Returns a hex-encoded SHA-256 hash with a .jpg extension.
fn cache_filename(video_path: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(video_path.as_bytes());
    let hash = hasher.finalize();
    format!("{:x}.jpg", hash)
}

/// How long a headless VLC may run before we give up on it (e.g. a broken file).
const VLC_TIMEOUT: Duration = Duration::from_secs(20);

/// Generate a thumbnail with a hidden, headless VLC process (no window, no
/// audio, no hardware decoding) and cache it as a small JPEG.
///
/// Robustness rules:
/// - The previous thumbnail is only replaced once a new one is ready, so a
///   failed attempt never loses an existing thumbnail.
/// - VLC gets `VLC_TIMEOUT` to finish; a hung VLC is killed.
/// - Videos shorter than 5 seconds fall back to their first frame.
pub fn generate_invisible_snapshot(
    vlc_path: &str,
    video_path: &str,
    thumb_cache_dir: &Path,
) -> Result<Option<String>, String> {
    if !Path::new(vlc_path).exists() {
        return Err("VLC executable not found".to_string());
    }
    if !Path::new(video_path).exists() {
        return Err("Video file not found".to_string());
    }

    let cache_name = cache_filename(video_path);
    let cached_path = thumb_cache_dir.join(&cache_name);
    let prefix = format!("vlcsnap_{}", &cache_name[..16]);
    let raw_frame = thumb_cache_dir.join(format!("{}.png", prefix));

    // Try 5 seconds in (skips black intros); short clips fall back to 0s.
    let mut captured = false;
    for start_secs in [5, 0] {
        let _ = fs::remove_file(&raw_frame);
        capture_frame(vlc_path, video_path, thumb_cache_dir, &prefix, start_secs)?;
        if is_usable_frame(&raw_frame) {
            captured = true;
            break;
        }
    }
    if !captured {
        cleanup(thumb_cache_dir, &prefix);
        return Err("VLC could not capture a frame from this video".to_string());
    }

    // Write the JPEG next to the final file, then swap it in.
    let tmp_jpeg = thumb_cache_dir.join(format!("{}.tmp.jpg", prefix));
    let result = downscale_to_jpeg(&raw_frame, &tmp_jpeg, THUMB_WIDTH, THUMB_HEIGHT)
        .and_then(|_| {
            fs::rename(&tmp_jpeg, &cached_path)
                .map_err(|e| format!("Could not save thumbnail: {}", e))
        });
    cleanup(thumb_cache_dir, &prefix);
    result.map(|_| Some(cached_path.to_string_lossy().to_string()))
}

/// Run headless VLC once to write a single PNG frame taken `start_secs` in.
fn capture_frame(
    vlc_path: &str,
    video_path: &str,
    out_dir: &Path,
    prefix: &str,
    start_secs: u32,
) -> Result<(), String> {
    let mut child = crate::platform::background_command(vlc_path)
        .args([
            "--no-one-instance",
            "-I",
            "dummy",
            "--dummy-quiet",
            "--no-audio",
            "--vout=dummy",
            "--avcodec-hw=none",
            "--video-filter=scene",
            "--scene-format=png",
            &format!("--scene-prefix={}", prefix),
            &format!("--scene-path={}", out_dir.to_string_lossy()),
            "--scene-ratio=1",
            "--scene-replace",
            &format!("--start-time={}", start_secs),
            &format!("--stop-time={}", start_secs + 1),
            video_path,
            "vlc://quit",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to run headless VLC: {}", e))?;

    // Wait for VLC to exit (it writes the frame before quitting), with a limit.
    let deadline = Instant::now() + VLC_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(_status)) => return Ok(()),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("VLC took too long to capture a thumbnail".to_string());
            }
            Err(e) => return Err(format!("Lost track of headless VLC: {}", e)),
        }
    }
}

/// A frame file exists and isn't a tiny/empty stub.
fn is_usable_frame(path: &Path) -> bool {
    fs::metadata(path).map(|m| m.len() > 1000).unwrap_or(false)
}

/// Remove the temporary files a capture leaves behind.
fn cleanup(dir: &Path, prefix: &str) {
    for name in [format!("{}.png", prefix), format!("{}.png.swp", prefix), format!("{}.tmp.jpg", prefix)] {
        let _ = fs::remove_file(dir.join(name));
    }
}
/// Downscale an image file to the target dimensions and save as JPEG.
fn downscale_to_jpeg(
    input: &Path,
    output: &Path,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let img = image::open(input)
        .map_err(|e| format!("Could not open frame image: {}", e))?;

    // Resize using Lanczos3 for quality, covering the target area
    let resized = img.resize_to_fill(width, height, image::imageops::FilterType::Lanczos3);

    resized
        .save(output)
        .map_err(|e| format!("Could not save JPEG thumbnail: {}", e))?;

    Ok(())
}

/// Clears all files inside the thumbnail cache directory.
pub fn clear_thumbnail_cache(app_data_dir: &Path) -> Result<(), String> {
    let thumb_dir = app_data_dir.join("thumbnails");
    if thumb_dir.exists() {
        if let Ok(entries) = fs::read_dir(&thumb_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    let _ = fs::remove_file(p);
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // These need a real VLC install, so they're skipped by default.
    // Run with:  VLCML_TEST_VIDEO=<path to a short video> cargo test -- --ignored
    fn vlc() -> Option<String> {
        crate::platform::detect_vlc()
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vlcml-thumb-{}-{}", name, std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    #[ignore]
    fn creates_a_thumbnail_for_a_real_video() {
        let (Some(vlc), Ok(video)) = (vlc(), std::env::var("VLCML_TEST_VIDEO")) else {
            eprintln!("skipped: needs VLC and VLCML_TEST_VIDEO");
            return;
        };
        let dir = temp_dir("real");
        let thumb = generate_invisible_snapshot(&vlc, &video, &dir).unwrap().unwrap();
        let img = image::open(&thumb).unwrap();
        assert_eq!((img.width(), img.height()), (THUMB_WIDTH, THUMB_HEIGHT));
        // Only the final JPEG is left behind
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore]
    fn failed_attempt_keeps_the_existing_thumbnail() {
        let Some(vlc) = vlc() else { return };
        let dir = temp_dir("keep");
        let broken = dir.join("broken.mp4");
        fs::write(&broken, b"not really a video").unwrap();
        let broken = broken.to_string_lossy().to_string();

        let existing = dir.join(cache_filename(&broken));
        fs::write(&existing, b"old thumbnail").unwrap();

        assert!(generate_invisible_snapshot(&vlc, &broken, &dir).is_err());
        assert_eq!(fs::read(&existing).unwrap(), b"old thumbnail");
        let _ = fs::remove_dir_all(&dir);
    }
}
