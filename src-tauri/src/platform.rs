// ============================================
// Media Library for VLC — Platform-Specific Logic
// ============================================
//
// Isolates all OS-specific behavior: VLC detection, VLC subprocess
// launch, and default video folder paths. This is the ONLY module
// that should contain conditional compilation (#[cfg]) blocks.

use std::path::PathBuf;
use std::process::{Command, Stdio};

/// Returns the default places to scan for videos:
/// 1. The user's Videos (Movies on macOS) and Downloads folders.
/// 2. Every other storage drive — the whole drive, since people usually keep
///    videos on a separate data drive. The system drive itself is NOT scanned
///    as a whole (only the user folders above), to avoid crawling OS files.
pub fn get_default_video_folders() -> Vec<String> {
    let mut folders = Vec::new();

    if let Some(home) = dirs::home_dir() {
        let candidates = if cfg!(target_os = "macos") {
            ["Movies", "Downloads"]
        } else {
            ["Videos", "Downloads"]
        };
        for name in candidates {
            let path = home.join(name);
            if path.is_dir() {
                folders.push(path.to_string_lossy().to_string());
            }
        }
    }

    folders.extend(get_extra_drives());
    folders
}

/// Windows: every drive letter that exists, except the system drive (usually C:).
#[cfg(target_os = "windows")]
fn get_extra_drives() -> Vec<String> {
    let system_drive = std::env::var("SystemDrive")
        .unwrap_or_else(|_| "C:".to_string())
        .to_uppercase();

    (b'A'..=b'Z')
        .map(|letter| format!("{}:", letter as char))
        .filter(|drive| *drive != system_drive)
        .map(|drive| format!("{}\\", drive))
        .filter(|root| PathBuf::from(root).is_dir()) // skips empty card readers / DVD drives
        .collect()
}

/// macOS: mounted volumes under /Volumes (skipping the boot disk, which is a symlink to /).
#[cfg(target_os = "macos")]
fn get_extra_drives() -> Vec<String> {
    list_mount_dirs(&["/Volumes"])
}

/// Linux: mounted drives under /media/<user>/, /run/media/<user>/ and /mnt/.
#[cfg(target_os = "linux")]
fn get_extra_drives() -> Vec<String> {
    let mut roots = vec!["/mnt".to_string()];
    if let Ok(user) = std::env::var("USER") {
        roots.push(format!("/media/{}", user));
        roots.push(format!("/run/media/{}", user));
    }
    let roots: Vec<&str> = roots.iter().map(String::as_str).collect();
    list_mount_dirs(&roots)
}

/// List the real (non-symlink) subdirectories of the given mount roots.
#[cfg(not(target_os = "windows"))]
fn list_mount_dirs(roots: &[&str]) -> Vec<String> {
    let mut drives = Vec::new();
    for root in roots {
        let Ok(entries) = std::fs::read_dir(root) else { continue };
        for entry in entries.flatten() {
            let is_real_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
            if is_real_dir {
                drives.push(entry.path().to_string_lossy().to_string());
            }
        }
    }
    drives
}

/// A `Command` for a helper process that should run invisibly in the
/// background (e.g. headless VLC for thumbnails). On Windows this stops a
/// console window from flashing up.
pub fn background_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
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
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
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
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_folders_exist_and_are_unique() {
        let folders = get_default_video_folders();
        for folder in &folders {
            assert!(PathBuf::from(folder).is_dir(), "{} should be a folder", folder);
        }
        let mut unique = folders.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), folders.len());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn extra_drives_never_include_the_system_drive() {
        let system = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into()).to_uppercase();
        for drive in get_extra_drives() {
            assert!(drive.ends_with(":\\"), "{} should be a drive root", drive);
            assert!(!drive.to_uppercase().starts_with(&system), "system drive {} must be skipped", system);
        }
    }
}
