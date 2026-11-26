// ============================================
// VLC Media Library — Thumbnail Generation
// ============================================
//
// Uses VLC's built-in headless scene filter to extract a single
// video frame, then downscales it to a compact JPEG thumbnail
// using the pure-Rust `image` crate. No ffmpeg required.

use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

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

use std::process::Command;

/// Generate a thumbnail at 5 seconds using a 100% invisible headless VLC process.
/// With --vout=dummy and --avcodec-hw=none, NO window or popup ever appears on screen,
/// and it finishes in ~1-2 seconds without causing stutter on the user's active playback.
pub fn generate_invisible_snapshot(
    vlc_path: &str,
    video_path: &str,
    thumb_cache_dir: &Path,
) -> Result<Option<String>, String> {
    let cache_name = cache_filename(video_path);
    let cached_path = thumb_cache_dir.join(&cache_name);
    let _ = fs::remove_file(&cached_path);

    if !Path::new(vlc_path).exists() {
        return Err("VLC executable not found".to_string());
    }
    if !Path::new(video_path).exists() {
        return Err("Video file not found".to_string());
    }

    let temp_prefix = format!("vlcsnap_{}_", &cache_name[..8]);

    let mut cmd = Command::new(vlc_path);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let output = cmd
        .args([
            "--no-one-instance",
            "-I", "dummy",
            "--dummy-quiet",
            "--no-audio",
            "--vout=dummy",
            "--avcodec-hw=none",
            "--video-filter=scene",
            "--scene-format=png",
            &format!("--scene-prefix={}", temp_prefix),
            &format!("--scene-path={}", thumb_cache_dir.to_string_lossy()),
            "--scene-ratio=1",
            "--scene-replace",
            "--start-time=5",
            "--stop-time=6",
            video_path,
            "vlc://quit",
        ])
        .output()
        .map_err(|e| format!("Failed to run headless VLC: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        eprintln!("VLC stderr: {}", stderr);
        return Err(format!("VLC process failed with exit code: {:?}", output.status.code()));
    }

    let raw_frame = thumb_cache_dir.join(format!("{}.png", temp_prefix));

    // Wait up to 8 seconds for VLC to flush the frame to disk
    for _ in 0..40 {
        if raw_frame.exists() && fs::metadata(&raw_frame).map(|m| m.len() > 1000).unwrap_or(false) {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }

    if !raw_frame.exists() || fs::metadata(&raw_frame).map(|m| m.len() < 1000).unwrap_or(true) {
        let _ = fs::remove_file(&raw_frame);
        return Err("VLC did not generate snapshot within timeout period".to_string());
    }

    match downscale_to_jpeg(&raw_frame, &cached_path, THUMB_WIDTH, THUMB_HEIGHT) {
        Ok(_) => {
            let _ = fs::remove_file(&raw_frame);
            let swp = thumb_cache_dir.join(format!("{}.png.swp", temp_prefix));
            let _ = fs::remove_file(&swp);
            Ok(Some(cached_path.to_string_lossy().to_string()))
        }
        Err(e) => {
            let _ = fs::remove_file(&raw_frame);
            let swp = thumb_cache_dir.join(format!("{}.png.swp", temp_prefix));
            let _ = fs::remove_file(&swp);
            eprintln!("Failed to downscale snapshot: {}", e);
            Err(format!("Failed to downscale snapshot: {}", e))
        }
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
