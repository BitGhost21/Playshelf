// ============================================
// VLC Media Library — App Entry Point
// ============================================

/**
 * Main app initializer. Wires together the library view, settings panel,
 * VLC detection, favorites, thumbnails, file watcher, and all user interactions.
 */

import {
  setVideos, getVideos, applyFilterAndSort, setSort, getSort,
  setView, setFilter, getFilter, showLoading, updateVideo, addVideo, removeVideo,
  openFolder, closeFolder, getCurrentFolder
} from './library.js';
import {
  initSettings,
  getSettings,
  setVlcPath,
  setAutoDetect,
  markInitialScanDone,
  updateLibraryStats,
  applyDensity
} from './settings.js';
import { invoke, showToast } from './utils.js';

// ---- VLC Banner ----

let vlcPath = null;
let bannerDismissed = false;

function updateVlcBanner() {
  const banner = document.getElementById('vlc-banner');
  if (!banner) return;
  const settings = getSettings();
  vlcPath = settings.vlc_path;

  // Mark Play as unavailable on every card while VLC is missing (see main.css)
  document.documentElement.classList.toggle('vlc-missing', !vlcPath);

  if (vlcPath || bannerDismissed) {
    banner.classList.add('hidden');
  } else {
    banner.classList.remove('hidden');
  }
}

function initVlcBanner() {
  // Dismiss button
  document.getElementById('vlc-banner-dismiss')?.addEventListener('click', () => {
    bannerDismissed = true;
    document.getElementById('vlc-banner')?.classList.add('hidden');
  });

  // Download link — opens VLC website
  document.getElementById('vlc-download-link')?.addEventListener('click', async (e) => {
    e.preventDefault();
    try {
      await invoke('open_external_url', { url: 'https://www.videolan.org/vlc/' });
    } catch (err) {
      console.error('Could not open browser:', err);
      showToast('Could not open your browser. Visit videolan.org to download VLC.', 'error');
    }
  });

  // Browse for VLC button
  document.getElementById('vlc-browse-btn')?.addEventListener('click', async () => {
    try {
      const selected = await invoke('pick_vlc_binary');
      if (selected) {
        await setVlcPath(selected);
        updateVlcBanner();
        showToast('VLC located successfully!', 'success');
      }
    } catch (e) {
      console.error('Error browsing for VLC:', e);
    }
  });
}

// ---- Play Video ----

async function playVideo(filePath) {
  const settings = getSettings();
  vlcPath = settings.vlc_path;

  if (!vlcPath) {
    // Try detecting again in case user installed VLC since launch
    try {
      const detected = await invoke('detect_vlc');
      if (detected) {
        vlcPath = detected;
        await setVlcPath(detected);
        updateVlcBanner();
      }
    } catch (e) {
      console.error('VLC detection failed:', e);
      // Don't show toast - this is an expected failure path
    }
  }

  if (!vlcPath) {
    bannerDismissed = false;
    updateVlcBanner();
    showToast('Playback needs VLC. Install it or click "Browse for VLC" in the banner above.', 'error');
    return;
  }

  // Build command-line flags from user settings
  const extraArgs = [];
  // Reuse the already-open VLC window so the new video replaces the one
  // that is playing, instead of opening a second VLC playing in parallel.
  if (settings.vlc_single_instance !== false) {
    extraArgs.push('--one-instance');
  }
  if (settings.vlc_fullscreen) {
    extraArgs.push('--fullscreen');
  }

  const allVids = getVideos();
  const video = allVids.find(v => v.path === filePath);
  const needsThumbnail = video && !video.thumbnail_path;

  try {
    await invoke('launch_vlc', {
      vlcPath,
      filePath,
      extraArgs,
    });

    if (needsThumbnail) {
      captureInvisibleSnapshot(filePath, vlcPath);
    }
  } catch (e) {
    // VLC might have been uninstalled since detection
    if (e.toString().includes('not found') || e.toString().includes('No such file')) {
      vlcPath = null;
      const settings = getSettings();
      settings.vlc_path = null;
      await invoke('save_settings', { settings });
      bannerDismissed = false;
      updateVlcBanner();
      showToast('VLC is no longer available at the saved path. Please re-locate it.', 'error');
    } else {
      showToast(`Failed to launch VLC: ${e}`, 'error');
    }
  }
}

// ---- Search ----

function initSearch() {
  const input = document.getElementById('search-input');
  const clearBtn = document.getElementById('search-clear');
  let debounceTimer;

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    clearBtn.classList.toggle('hidden', !input.value);
    debounceTimer = setTimeout(() => {
      applyFilterAndSort();
    }, 150);
  });

  clearBtn.addEventListener('click', () => {
    input.value = '';
    clearBtn.classList.add('hidden');
    applyFilterAndSort();
    input.focus();
  });
}

// ---- Sort ----

function initSort() {
  const sortButtons = document.querySelectorAll('.btn-sort');

  sortButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const field = btn.dataset.sort;
      const current = getSort();

      let dir;
      if (current.field === field) {
        // Toggle direction
        dir = current.dir === 'asc' ? 'desc' : 'asc';
      } else {
        // Default direction for the field
        dir = field === 'name' ? 'asc' : 'desc';
      }

      btn.dataset.dir = dir;
      setSort(field, dir);

      // Update active state
      sortButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });
}

// ---- View Toggle ----

/**
 * Switch the library between grid and list, and highlight the matching button.
 */
function applyViewMode(view) {
  setView(view);
  document.getElementById('view-grid')?.classList.toggle('active', view !== 'list');
  document.getElementById('view-list')?.classList.toggle('active', view === 'list');
}

function initViewToggle() {
  document.getElementById('view-grid')?.addEventListener('click', () => applyViewMode('grid'));
  document.getElementById('view-list')?.addEventListener('click', () => applyViewMode('list'));
}

// ---- Filter Tabs (All / Favorites) ----

function initFilterTabs() {
  const allBtn = document.getElementById('filter-all');
  const favBtn = document.getElementById('filter-favorites');

  allBtn?.addEventListener('click', () => {
    // Clicking "Folders" while it's already active goes back to the home page
    if (getFilter() === 'all') closeFolder();
    setFilter('all');
    allBtn.classList.add('active');
    favBtn.classList.remove('active');
  });

  favBtn?.addEventListener('click', () => {
    setFilter('favorites');
    favBtn.classList.add('active');
    allBtn.classList.remove('active');
  });
}

// ---- Favorite Toggle (event delegation) ----

function initFavoriteClicks() {
  document.getElementById('video-grid').addEventListener('click', async (e) => {
    const favBtn = e.target.closest('.fav-btn');
    if (!favBtn) return;

    e.stopPropagation(); // Don't trigger the play-video card click

    const videoPath = favBtn.dataset.favPath;
    if (!videoPath) return;

    try {
      const newState = await invoke('toggle_favorite', { videoPath });
      updateVideo(videoPath, { is_favorite: newState });

      // Micro-animation: pulse the heart
      favBtn.classList.add('pulse');
      setTimeout(() => favBtn.classList.remove('pulse'), 300);
    } catch (err) {
      console.error('Failed to toggle favorite:', err);
      showToast('Failed to update favorite', 'error');
    }
  });
}

// ---- Invisible Background Snapshot Handler ----

const pendingSnapshots = new Set();

async function captureInvisibleSnapshot(videoPath, vlcPath) {
  if (pendingSnapshots.has(videoPath)) return;
  pendingSnapshots.add(videoPath);

  // Show generating indicator on the card
  const card = document.querySelector(`[data-path="${CSS.escape(videoPath)}"]`);
  if (card) {
    const thumbBtn = card.querySelector('.thumb-generate-btn');
    if (thumbBtn) {
      thumbBtn.classList.add('generating');
      thumbBtn.title = 'Generating thumbnail...';
    }
  }

  try {
    const thumbPath = await invoke('wait_and_save_snapshot', { vlcPath, videoPath });
    if (thumbPath) {
      // Seamlessly update the card in the library
      updateVideo(videoPath, { thumbnail_path: thumbPath });
      showToast('Thumbnail generated', 'success');
    } else {
      showToast('Thumbnail generation failed', 'error');
    }
  } catch (err) {
    console.error(`Snapshot failed for ${videoPath}:`, err);
    showToast(`Thumbnail error: ${err}`, 'error');
  } finally {
    pendingSnapshots.delete(videoPath);
    if (card) {
      const thumbBtn = card.querySelector('.thumb-generate-btn');
      if (thumbBtn) {
        thumbBtn.classList.remove('generating');
        thumbBtn.title = 'Generate thumbnail';
      }
    }
  }
}

// ---- Rescan ----

let scanInProgress = false;

async function rescanFolders() {
  if (scanInProgress) {
    showToast('A scan is already running', 'info');
    return;
  }
  scanInProgress = true;
  try {
    await runScan();
  } finally {
    scanInProgress = false;
  }
}

async function runScan() {
  const settings = getSettings();
  // Auto-detected places (Videos, Downloads, D:\, E:\ ...) + the user's own folders.
  // Worked out by Rust every time, so new drives are picked up automatically.
  const folders = await invoke('get_scan_folders');

  if (folders.length === 0) {
    setVideos([]);
    updateLibraryStats(0, 0);
    await invoke('save_library', { videos: [] }).catch(() => {});
    showToast('No folders to scan. Add a folder or turn on auto-detect in Settings.', 'info');
    return;
  }

  const rescanIcon = document.querySelector('.rescan-icon');
  if (rescanIcon) rescanIcon.classList.add('spinning');

  // Add progress text indicator
  const progressText = document.createElement('div');
  progressText.className = 'scan-progress-text';
  progressText.textContent = 'Scanning folders... this may take a minute for large libraries';
  const libraryContainer = document.querySelector('.library-container');
  if (libraryContainer) {
    libraryContainer.prepend(progressText);
  }

  showLoading();

  try {
    const minSizeMb = settings.min_file_size_mb || 0;
    const videos = await invoke('scan_folders', { folders, minSizeMb });

    // Preserve favorites from existing library data
    const existing = getVideos();
    const favMap = new Map();
    const thumbMap = new Map();
    for (const v of existing) {
      if (v.is_favorite) favMap.set(v.path, true);
      if (v.thumbnail_path) thumbMap.set(v.path, v.thumbnail_path);
    }
    for (const v of videos) {
      if (favMap.has(v.path)) v.is_favorite = true;
      if (thumbMap.has(v.path)) v.thumbnail_path = thumbMap.get(v.path);
    }

    setVideos(videos);

    // Save to cache
    await invoke('save_library', { videos });

    const totalBytes = videos.reduce((acc, v) => acc + (v.size_bytes || 0), 0);
    updateLibraryStats(videos.length, totalBytes);

    showToast(`Found ${videos.length} video${videos.length !== 1 ? 's' : ''}`, 'success');
  } catch (e) {
    console.error('Scan failed:', e);
    showToast(`Scan failed: ${e}`, 'error');
    // Re-render with whatever we had
    applyFilterAndSort();
  } finally {
    if (rescanIcon) rescanIcon.classList.remove('spinning');
    if (progressText && progressText.parentNode) {
      progressText.remove();
    }
  }
}

// ---- Card Click Handler (event delegation) ----

function initCardClicks() {
  document.getElementById('video-grid').addEventListener('click', (e) => {
    // Don't play if clicking the favorite button
    if (e.target.closest('.fav-btn')) return;

    // Folder card on the home page -> open that folder
    const folderCard = e.target.closest('.folder-card');
    if (folderCard) {
      openFolder(folderCard.dataset.folder);
      return;
    }

    const card = e.target.closest('.video-card');
    if (!card) return;

    const filePath = card.dataset.path;
    if (filePath) {
      playVideo(filePath);
    }
  });
}

// ---- Folder Navigation ----

function initFolderNavigation() {
  document.getElementById('folder-back')?.addEventListener('click', closeFolder);

  // Esc or Backspace goes back to all folders (but not while typing in a box)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Backspace') return;
    const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    const overlayOpen = !document.getElementById('settings-overlay')?.classList.contains('hidden');
    if (typing || overlayOpen || !getCurrentFolder()) return;
    e.preventDefault();
    closeFolder();
  });
}

// ---- File Watcher Events ----

function initWatcherEvents() {
  const listen = window.__TAURI__?.event?.listen;
  if (!listen) return;

  listen('library:file-added', (event) => {
    const { video } = event.payload;
    if (video) {
      addVideo(video);
      showToast(`New video: ${video.name}`, 'info');

      // Save updated library
      invoke('save_library', { videos: getVideos() }).catch((e) => {
        console.error('Failed to save library:', e);
        showToast('Failed to save library changes', 'error');
      });
    }
  });

  listen('library:file-removed', (event) => {
    const { path } = event.payload;
    if (path) {
      removeVideo(path);

      // Save updated library
      invoke('save_library', { videos: getVideos() }).catch((e) => {
        console.error('Failed to save library:', e);
        showToast('Failed to save library changes', 'error');
      });
    }
  });
}

// ---- Auto-Detect Storage & Permission Modal ----

/**
 * Turn on auto-detect (Videos, Downloads, other drives) and scan everything.
 */
async function autoDetectAndScanAll() {
  try {
    await setAutoDetect(true);
    await markInitialScanDone();
    await rescanFolders();
  } catch (e) {
    console.error('Failed to auto-detect locations:', e);
    showToast(`Failed to detect locations: ${e}`, 'error');
  }
}

function initPermissionModal() {
  const modal = document.getElementById('permission-modal');
  const grantBtn = document.getElementById('grant-storage-btn');
  const skipBtn = document.getElementById('skip-storage-btn');

  grantBtn?.addEventListener('click', async () => {
    modal.classList.add('hidden');
    await autoDetectAndScanAll();
  });

  skipBtn?.addEventListener('click', async () => {
    modal.classList.add('hidden');
    await setAutoDetect(false); // user wants to choose folders by hand
    await markInitialScanDone();
    document.getElementById('settings-btn')?.click(); // open Settings on the folders list
  });
}

function checkInitialPermission() {
  const settings = getSettings();
  const hasFolders = settings.watched_folders && settings.watched_folders.length > 0;
  // If user hasn't completed/dismissed initial scan prompt and has no watched folders
  if (!settings.has_completed_initial_scan && !hasFolders) {
    const modal = document.getElementById('permission-modal');
    modal?.classList.remove('hidden');
  }
}

// ---- App Init ----

async function initApp() {
  console.log('Initializing VLC Media Library v2...');

  // Initialize settings (loads from disk, applies theme, density)
  await initSettings({
    onChanged: (updated) => {
      updateVlcBanner();
      if (updated.card_density) {
        applyDensity(updated.card_density);
      }
    },
    // Picking Grid/List under "Default View" in Settings switches the library right away
    onDefaultViewChosen: (view) => {
      applyViewMode(view);
    },
    onRescan: () => {
      rescanFolders();
    },
    onClearCache: () => {
      setVideos([]);
      updateLibraryStats(0, 0);
      showToast('Library cache cleared', 'info');
    },
    onAutoDetect: () => {
      autoDetectAndScanAll();
    },
    onFoldersChanged: () => {
      rescanFolders();
    }
  });

  // Initialize UI components
  initVlcBanner();
  initSearch();
  initSort();
  initViewToggle();
  initFilterTabs();
  initCardClicks();
  initFolderNavigation();
  initFavoriteClicks();
  initPermissionModal();
  initWatcherEvents();

  // Apply default view mode from settings
  applyViewMode(getSettings().default_view);

  // Rescan & Empty-state scan buttons
  document.getElementById('rescan-btn')?.addEventListener('click', rescanFolders);
  document.getElementById('empty-scan-btn')?.addEventListener('click', autoDetectAndScanAll);

  // Load cached library
  let cachedCount = 0;
  try {
    const cached = await invoke('load_library');
    if (cached && cached.length > 0) {
      cachedCount = cached.length;
      setVideos(cached);
      const totalBytes = cached.reduce((acc, v) => acc + (v.size_bytes || 0), 0);
      updateLibraryStats(cached.length, totalBytes);
    }
  } catch (e) {
    console.warn('No cached library found:', e);
  }

  // Empty library after the first-run prompt was answered (e.g. cache cleared):
  // scan automatically instead of waiting for the user to press Rescan.
  if (cachedCount === 0 && getSettings().has_completed_initial_scan) {
    rescanFolders();
  }

  // Detect VLC on startup
  try {
    const detected = await invoke('detect_vlc');
    if (detected) {
      const currentSettings = getSettings();
      if (!currentSettings.vlc_path) {
        await setVlcPath(detected);
      }
    }
  } catch (e) {
    console.warn('VLC detection failed:', e);
  }

  updateVlcBanner();

  // Check if first-time storage permission modal should show
  checkInitialPermission();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
