# Playshelf

*A video library for VLC.* · **[getplayshelf.pages.dev](https://getplayshelf.pages.dev)**

A simple desktop app that finds the videos already on your computer and shows
them in one clean library, organised by folder. Click a video and it opens in
**VLC media player**. This app doesn't play videos itself; VLC does.

Built with [Tauri 2](https://tauri.app) (Rust) and plain HTML/CSS/JavaScript.

> Not affiliated with or endorsed by VideoLAN. VLC is a trademark of VideoLAN.

## Download (Windows)

1. Install [VLC media player](https://www.videolan.org/vlc/) if you don't have it.
2. Download Playshelf from **[getplayshelf.pages.dev](https://getplayshelf.pages.dev)**.
   You can also get it from [GitHub Releases](https://github.com/BitGhost21/Playshelf/releases/latest)
   (`Playshelf_x.y.z_x64-setup.exe`).
3. Run it. Windows may show *"Windows protected your PC"* because the app isn't
   code-signed yet: click **More info → Run anyway**.

No admin rights needed. Uninstall any time from **Settings → Apps**.
macOS and Linux builds aren't available yet; you can build from source (below).

## Features

- **Finds your videos automatically**: your Videos and Downloads folders plus
  every other drive (D:, E:, USB drives). You can add your own folders too.
- **Folder-first library**: one card per folder (subfolders included). Open a
  folder to see its videos.
- **One-click playback in VLC**: a new video replaces the one already
  playing, so you never end up with two at once (can be turned off).
- **Live updates**: new or deleted videos show up without a manual rescan.
- **Search, favorites and sorting** by name, date or size; grid or list view.
- **Quality badges** (4K / 1080p / 720p…) read from MP4/MOV and MKV/WebM files.
- **Thumbnails** grabbed quietly by VLC after you play a video.
- **Dark, light or system theme** in VLC's orange.
- **Keyboard friendly**: see the shortcuts below.

Supported formats: `.mp4 .mkv .avi .mov .webm .flv .wmv`

## Requirements

| What | Why |
|------|-----|
| [VLC media player](https://www.videolan.org/vlc/) | Plays the videos. The app finds it automatically, or you can locate it in Settings. |
| [Node.js](https://nodejs.org) 18+ | Runs the Tauri command-line tools. |
| [Rust](https://rustup.rs) (stable) | Builds the app's backend. |
| **Windows only:** [Build Tools for Visual Studio 2022](https://visualstudio.microsoft.com/downloads/#build-tools-for-visual-studio-2022) | Tick **Desktop development with C++** (includes MSVC and the Windows SDK). Without the SDK the build fails with *"RC.EXE not found"*. |

On macOS/Linux, see Tauri's [prerequisites](https://tauri.app/start/prerequisites/).

## Getting started

```bash
npm install
npm run dev      # run the app in development mode
```

```bash
npm run build    # build an installer for your platform
```

The dev and build scripts put Rust's build output in
`~/.cargo/target/playshelf` (outside the project folder).

## Tests

```bash
npm test          # all tests
npm run test:js   # frontend helpers (Node's built-in test runner)
npm run test:rust # backend (cargo test)
```

## Keyboard shortcuts

| Key | Action |
|-----|--------|
| `Tab` / arrow keys | Move between folders and videos |
| `Enter` / `Space` | Open a folder / play a video |
| `Home` / `End` | First / last card |
| `Esc` / `Backspace` | Back to all folders |
| `Ctrl + F` | Search |
| Right-click, `Menu` key or `Shift + F10` | More options: Play, Favorite, Show in Explorer, Copy path |

## Where your data is stored

Everything stays on your computer, in the app's data folder:

| OS | Folder |
|----|--------|
| Windows | `%LOCALAPPDATA%\com.bitghost21.playshelf\` |
| macOS | `~/Library/Application Support/com.bitghost21.playshelf/` |
| Linux | `~/.local/share/com.bitghost21.playshelf/` |

- `library.json`: the cached list of videos (favorites, thumbnails included)
- `settings.json`: your settings
- `thumbnails/`: small JPEG previews

Deleting this folder resets the app. Your videos are never touched.

## Project structure

```
src/                    Frontend (plain HTML/CSS/JS, no framework)
  index.html
  js/app.js             Wiring: playback, scanning, events, shortcuts
  js/library.js         Rendering the folder/video grid, search, sort
  js/folders.js         Pure folder-grouping helpers (unit-tested)
  js/settings.js        Settings panel
  js/utils.js           invoke(), toasts, HTML escaping
  styles/main.css       Themes and all styles
src-tauri/src/          Backend (Rust)
  commands.rs           Tauri commands called from the frontend
  scanner.rs            Finding videos on disk
  persistence.rs        library.json / settings.json (single owner, atomic writes)
  platform.rs           OS-specific code: VLC detection/launch, default folders
  watcher.rs            Live folder watching
  metadata.rs           Reading video resolution
  thumbnails.rs         VLC-based thumbnails
tests/                  Frontend unit tests
AGENTS.md               Project scope and conventions (read before contributing)
```

## Credits

Created by **BitGhost21**, built with the help of AI.

Much of the code, design and documentation was developed together with
[Claude](https://claude.com/claude-code) (an AI assistant by Anthropic) through
Claude Code. Commits it helped write carry a `Co-Authored-By: Claude` line.
Every change was directed, reviewed and tested by the author.

## License

[MIT](LICENSE) © 2026 BitGhost21. Free to use, modify and share.

VLC and VideoLAN are trademarks of VideoLAN. This project is not affiliated
with or endorsed by VideoLAN; it simply opens videos in the VLC you install.
