// ============================================
// VLC Media Library — Platform-Specific Logic
// ============================================
//
// Isolates all OS-specific behavior: VLC detection, VLC subprocess
// launch, and default video folder paths. This is the ONLY module
// that should contain conditional compilation (#[cfg]) blocks.

use std::path::PathBuf;
use std::process::Command;

/// Returns the default folders to scan for videos, based on the current OS.
pub fn get_default_video_folders() -> Vec<String> {
    let mut folders = Vec::new();

    if let Some(home) = dirs::home_dir() {
        // Common video/download folders across platforms
        let candidates = if cfg!(target_os = "macos") {
            vec!["Movies", "Downloads"]
        } else {
            vec!["Videos", "Downloads"]
        };

        for name in candidates {
            let path = home.join(name);
            if path.exists() && path.is_dir() {
                if let Some(s) = path.to_str() {
                    folders.push(s.to_string());
                }
            }
        }
    }

    folders
}

/// Returns all auto-detected storage locations across the PC:
/// - User media folders on the system drive (Videos, Downloads, Desktop, Movies)
/// - All additional local storage drives (e.g. D:\, E:\ on Windows, /Volumes/* on macOS, /media/* on Linux)
pub fn get_auto_scan_locations() -> Vec<String> {
    let mut locations = Vec::new();

    // 1. User media folders
    if let Some(home) = dirs::home_dir() {
        let media_folders = ["Videos", "Downloads", "Desktop", "Movies", "Documents"];
        for name in &media_folders {
            let p = home.join(name);
            if p.exists() && p.is_dir() {
                if let Some(s) = p.to_str() {
                    locations.push(s.to_string());
                }
            }
        }
    }

    // 2. Additional storage drives
    #[cfg(target_os = "windows")]
    {
        for letter in b'D'..=b'Z' {
            let drive_root = format!("{}:\\", letter as char);
            let p = std::path::Path::new(&drive_root);
            if p.exists() && p.is_dir() {
                locations.push(drive_root);
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let volumes = std::path::Path::new("/Volumes");
        if let Ok(entries) = std::fs::read_dir(volumes) {
            for entry in entries.filter_map(|e| e.ok()) {
                let p = entry.path();
                if p.is_dir() {
                    if let Some(s) = p.to_str() {
                        locations.push(s.to_string());
                    }
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        for mount_root in &["/media", "/mnt"] {
            let p = std::path::Path::new(mount_root);
            if let Ok(entries) = std::fs::read_dir(p) {
                for entry in entries.filter_map(|e| e.ok()) {
                    let path = entry.path();
                    if path.is_dir() {
                        if let Some(s) = path.to_str() {
                            locations.push(s.to_string());
                        }
                    }
                }
            }
        }
    }

    locations
}

/// Attempt to auto-detect VLC's install path on the current platform.
/// Returns `Some(path)` if found, `None` otherwise.
pub fn detect_vlc() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        detect_vlc_windows()
    }

    #[cfg(target_os = "macos")]
    {
        detect_vlc_macos()
    }

    #[cfg(target_os = "linux")]
    {
        detect_vlc_linux()
    }
}

/// Launch VLC as a detached subprocess with the given file and optional flags.
/// Does NOT wait for VLC to finish — fire and forget.
pub fn launch_vlc(
    vlc_path: &str,
    file_path: &str,
    extra_args: Option<Vec<String>>,
) -> Result<(), String> {
    let vlc = PathBuf::from(vlc_path);
    if !vlc.exists() {
        return Err(format!("VLC not found at: {}", vlc_path));
    }

    let mut args = Vec::new();
    if let Some(extra) = extra_args {
        args.extend(extra);
    }
    args.push(file_path.to_string());

    #[cfg(target_os = "windows")]
    {
        Command::new(vlc_path)
            .args(&args)
            .spawn()
            .map_err(|e| format!("Failed to launch VLC: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        cmd.arg("-a").arg(vlc_path);
        if !args.is_empty() {
            cmd.arg("--args");
            cmd.args(&args);
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to launch VLC: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        Command::new(vlc_path)
            .args(&args)
            .spawn()
            .map_err(|e| format!("Failed to launch VLC: {}", e))?;
    }

    Ok(())
}

// ---- Windows VLC Detection ----

#[cfg(target_os = "windows")]
fn detect_vlc_windows() -> Option<String> {
    let candidates = [
        r"C:\Program Files\VideoLAN\VLC\vlc.exe",
        r"C:\Program Files (x86)\VideoLAN\VLC\vlc.exe",
    ];

    for path in &candidates {
        if PathBuf::from(path).exists() {
            return Some(path.to_string());
        }
    }

    // Try the Windows registry as a fallback
    detect_vlc_windows_registry()
}

#[cfg(target_os = "windows")]
fn detect_vlc_windows_registry() -> Option<String> {
    use std::process::Command;

    // Query the registry for VLC's install directory
    let output = Command::new("reg")
        .args([
            "query",
            r"HKEY_LOCAL_MACHINE\SOFTWARE\VideoLAN\VLC",
            "/v",
            "InstallDir",
        ])
        .output()
        .ok()?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    // Parse the registry output to extract the install directory
    for line in stdout.lines() {
        if line.contains("InstallDir") {
            // Format: "    InstallDir    REG_SZ    C:\Program Files\VideoLAN\VLC"
            if let Some(dir) = line.split("REG_SZ").nth(1) {
                let dir = dir.trim();
                let vlc_path = PathBuf::from(dir).join("vlc.exe");
                if vlc_path.exists() {
                    return vlc_path.to_str().map(String::from);
                }
            }
        }
    }

    None
}

// ---- macOS VLC Detection ----

#[cfg(target_os = "macos")]
fn detect_vlc_macos() -> Option<String> {
    let path = "/Applications/VLC.app/Contents/MacOS/VLC";
    if PathBuf::from(path).exists() {
        Some(path.to_string())
    } else {
        None
    }
}

// ---- Linux VLC Detection ----

#[cfg(target_os = "linux")]
fn detect_vlc_linux() -> Option<String> {
    // Check if vlc is on $PATH via `which`
    let output = Command::new("which")
        .arg("vlc")
        .output()
        .ok()?;

    if output.status.success() {
        let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !path.is_empty() {
            return Some(path);
        }
    }

    None
}
