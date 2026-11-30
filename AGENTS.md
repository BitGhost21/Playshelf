# AGENTS.md — Playshelf

## Project Overview

A beginner-friendly desktop app that indexes video files already on the user's
PC and displays them in one clean library view. This is **not** a VLC clone
and does **not** reimplement video playback. Clicking "Play" simply launches
the user's installed VLC media player with the selected file as an argument.

The core value proposition is simplicity: existing local media library tools
are cluttered or assume technical knowledge. This app should feel obvious to
a non-technical user within seconds of opening it.

## Tech Stack

- **Framework**: Tauri (NOT Electron — keep binary size and resource usage low)
- **Backend**: Rust (Tauri commands)
- **Frontend**: Plain HTML/CSS/JS for v1 — no React/Vue/frameworks yet.
  Keep the frontend simple and dependency-light; this is a learning project
  for a developer newer to Rust/Tauri, so avoid introducing abstractions
  that aren't earned yet.
- **Persistence**: Local JSON file (e.g. `library.json` in the app's data
  dir) for the cached scan results. Do NOT reach for SQLite in v1 — that's
  a deliberate v2+ decision, not an oversight.
- **External dependency**: VLC media player, assumed to be installed
  separately by the user. This app does not bundle or install VLC.

## Explicit Scope Decisions (do not silently change these)

- ✅ Desktop app, not a web app.
- ✅ Cross-platform target (Windows/Mac/Linux) — platform-specific code
  (VLC path detection, subprocess launch syntax) must be isolated behind a
  single abstraction, not scattered.
- ✅ VLC control = **launch as subprocess only**. Do NOT implement VLC's
  HTTP remote-control interface. No IPC, no sockets, no "now playing" sync
  back from VLC into the app.
- ✅ Folder scanning = **both** auto-detected places **and** user-added
  folders via a folder picker. Auto-detected = `~/Videos`, `~/Downloads`
  (platform equivalents) plus every non-system drive (D:\, E:\, USB drives,
  `/Volumes/*`, `/media/$USER/*`). They are computed fresh on every scan
  (`Settings::all_scan_folders`), never copied into `watched_folders`, and can
  be switched off with the "Find Videos Automatically" setting.
- ✅ Thumbnails = **VLC-generated, on demand only**. After a video is played,
  a hidden headless VLC process grabs one frame and it is cached as a small
  JPEG (`thumbnails.rs`). Videos that were never played show a placeholder
  icon. Do NOT add ffmpeg/ffprobe bundling or bulk thumbnail generation.
- ✅ Only **one VLC instance** plays at a time — launching a new video
  replaces whatever VLC is currently playing (VLC's `--one-instance` flag).
- ❌ Do not build any video playback UI, seek bar, volume control, or
  player chrome of any kind. Playback is 100% delegated to VLC.

## v1 Feature Set (build in this order)

1. **Project scaffold** — Tauri + vanilla HTML/CSS/JS.
2. **Folder scanning command** (Rust) — walk a list of folders, filter by
   video extensions (`.mp4`, `.mkv`, `.avi`, `.mov`, `.webm`, `.flv`, `.wmv`),
   return file path, name, size, folder, modified date.
3. **Library UI** — grid/list of cards (filename, size, folder, placeholder
   icon). Simple text search/filter box. No sorting complexity beyond
   name/date/size in v1.
4. **VLC launch command** (Rust) — given a file path, launch VLC as a
   subprocess. Try common install paths per OS first; if not found, prompt
   user to locate `vlc.exe` / `VLC.app` / `vlc` binary once and persist that
   setting.
5. **Persistence** — cache scan results to local JSON; app should load
   instantly on reopen and offer a manual "Rescan" button rather than
   auto-scanning every launch.
6. **Settings screen** — manage watched folders (add/remove), set VLC path.

## Added in v2 (in scope — keep these working)

- **Thumbnails** — on-demand VLC snapshots, see Scope Decisions above.
- **File watcher** — `watcher.rs` watches the user's folders and emits
  `library:file-added` / `library:file-removed` events so the library
  updates without a manual rescan.
- **Favorites** — heart toggle on each card plus an All / Favorites filter.
- **Quality badges** — `metadata.rs` reads resolution from MP4/MOV and
  MKV/WebM headers during scanning and shows a 4K/1080p/720p badge.
  Other formats simply show no badge.
- **"Last opened" tag** — marks the single video most recently launched
  *from this app* (saved as `last_played_path` in settings). It is not a
  "now playing" indicator: nothing is read back from VLC, so it doesn't
  know when VLC closes or switches videos. No history list.

## Explicitly Out of Scope (future ideas, not current tasks)

- ffmpeg-based thumbnail generation or bundling
- Sorting beyond name/date/size
- Recently played lists / watch history (beyond the single "Last opened" tag)
- Any UI framework migration (React etc.)
- Any playback control beyond "launch VLC with this file"

## UI Theme — Match VLC's Visual Identity

The app should feel like a natural companion to VLC, not a mismatched
third-party tool. Match VLC's established visual language:

- **Primary accent color**: VLC's signature orange (`#FF8800` /
  `#FF6600` range — sample from the traffic-cone logo) for buttons,
  highlights, active states, and the play action.
- **Base palette**: dark grey background (VLC's dark mode uses near-black
  `#1A1A1A`–`#2B2B2B` panels with lighter grey `#3A3A3A`–`#4A4A4A` for
  cards/rows), with light grey/white text for contrast. Support a light
  mode too (VLC itself ships both), but dark should be the default.
- **Typography**: clean, sans-serif, no decorative fonts — keep it
  utilitarian like VLC's own UI.
- **Iconography**: simple flat icons, not skeuomorphic. A play-button
  icon on hover for each video card is a nice nod to VLC's own affordances.
- **Do NOT** try to literally reskin VLC's Qt interface or copy its exact
  layout/menus — this is a visual "family resemblance" (colors, tone,
  simplicity), not a pixel clone.
- **Branding / trademarks**: never use VLC's traffic-cone logo or any
  VideoLAN artwork (it's their trademark). The app's own icon is the
  orange "stacked videos" tile; its master file is
  `src-tauri/icons/app-icon.svg` (regenerate all sizes with
  `npx tauri icon src-tauri/icons/app-icon.svg`), and `src/assets/logo.svg`
  is the in-app copy. Keep "Not affiliated with VideoLAN" in the About line.
  The Windows installer artwork (`src-tauri/installer/*.bmp`) is generated
  from the icon by `scripts/installer-images.ps1`; re-run it after changing
  the logo or name.
- **Name**: the app is called **Playshelf** (bundle identifier
  `com.bitghost21.playshelf`). "VLC" stays out of the name itself; it only
  appears as the quieter "for VLC" suffix in the header and in the tagline
  "A video library for VLC". Changing the identifier moves the user's data
  folder, so don't change it again without a migration.

## VLC Detection & Missing-VLC Handling

VLC is a required external dependency, so the app must check for it
proactively rather than failing silently when the user hits "Play."

- **On app startup**, run a detection check for VLC's install path:
  - Windows: check common install dirs (`C:\Program Files\VideoLAN\VLC\vlc.exe`,
    `C:\Program Files (x86)\VideoLAN\VLC\vlc.exe`), and optionally the
    registry (`HKEY_LOCAL_MACHINE\SOFTWARE\VideoLAN\VLC`).
  - macOS: check `/Applications/VLC.app`.
  - Linux: check if `vlc` resolves on `$PATH` (most distros install it
    there via package manager).
  - Cache the found path in the settings file so this check is fast on
    future launches — only re-verify if the cached path no longer exists.
- **If VLC is NOT found on startup:**
  - Do not block the library UI — the user can still browse/scan videos.
  - Show a clear, dismissible banner/notice: "VLC not found. Install it or
    locate it manually to enable playback." with two actions:
    1. A button/link to VLC's official download page (videolan.org).
    2. A "Browse for VLC manually" file picker, in case it's installed in
       a non-standard location.
  - Disable or clearly mark the "Play" action as unavailable until VLC is
    located, rather than letting it silently fail.
- **If VLC was found before but is missing at play-time** (e.g. user
  uninstalled it since last launch): show the same "not found" flow at
  that moment, don't just error out.
- Keep this detection logic in the same `platform.rs`-style module as
  other OS-specific code (see Coding Conventions below).

## Coding Conventions

- Prefer minimal, targeted edits over large rewrites when iterating on
  existing code.
- Keep Rust commands small and single-purpose; one Tauri command per
  discrete action (scan folders, launch VLC, save settings, etc.) rather
  than one large monolithic command.
- Keep platform-specific logic (path detection, subprocess syntax) in a
  clearly named module (e.g. `platform.rs`), not inlined throughout.
- No premature abstraction — this is a small app; resist adding config
  layers, plugin systems, or generic frameworks until there's a real need.

## Non-Goals (do not suggest these as "improvements")

- Turning this into a VLC replacement or building custom video playback.
- Adding a media server / streaming component.
- Cloud sync, accounts, or any networked backend.
