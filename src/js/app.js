// ============================================
// VLC Media Library — App Entry Point
// ============================================

/**
 * Main app initializer. Wires together the library view, settings panel,
 * VLC detection, favorites, thumbnails, file watcher, and all user interactions.
 */

import {
  setVideos, getVideos, applyFilterAndSort, setSort, getSort,
  setView, setFilter, getFilter, showLoading, updateVideo, addVideo, removeVideo
} from './library.js';
import {
  initSettings,
  getSettings,
  setVlcPath,
  setWatchedFolders,
  markInitialScanDone,
  updateLibraryStats,
  applyDensity
} from './settings.js';

const getInvoke = () => window.__TAURI__?.core?.invoke;
async function invoke(cmd, args) {
  const fn = getInvoke();
  if (!fn) throw new Error(`Tauri IPC not available for ${cmd}`);
  return fn(cmd, args);
}

// ---- Toast Notifications ----

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;

  const iconPaths = {
    success: '<circle cx="12" cy="12" r="10"/><polyline points="9 12 12 15 16 10"/>',
    error: '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
    info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  };

  toast.innerHTML = `
    <svg class="toast-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
      ${iconPaths[type] || iconPaths.info}
    </svg>
    <span>${message}</span>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-out');
    toast.addEventListener('animationend', () => toast.remove());
  }, 3500);
}

// Make showToast globally available for other modules
window.showToast = showToast;

// ---- VLC Banner ----

let vlcPath = null;
let bannerDismissed = false;

function updateVlcBanner() {
  const banner = document.getElementById('vlc-banner');
  if (!banner) return;
  const settings = getSettings();
  vlcPath = settings.vlc_path;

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
      window.open('https://www.videolan.org/vlc/', '_blank');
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
    showToast('VLC not found. Please install or locate VLC first.', 'error');
    return;
  }

  // Build command-line flags from user settings
  const extraArgs = [];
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

function initViewToggle() {
  const gridBtn = document.getElementById('view-grid');
  const listBtn = document.getElementById('view-list');

  gridBtn.addEventListener('click', () => {
    setView('grid');
    gridBtn.classList.add('active');
    listBtn.classList.remove('active');
  });

  listBtn.addEventListener('click', () => {
    setView('list');
    listBtn.classList.add('active');
    gridBtn.classList.remove('active');
  });
}

// ---- Filter Tabs (All / Favorites) ----

function initFilterTabs() {
  const allBtn = document.getElementById('filter-all');
  const favBtn = document.getElementById('filter-favorites');

  allBtn?.addEventListener('click', () => {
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

async function rescanFolders() {
  const settings = getSettings();
  let folders = settings.watched_folders || [];

  // If no folders are stored yet, auto-detect drives and media locations
  if (folders.length === 0) {
    try {
      const locations = await invoke('get_auto_scan_locations');
      if (locations && locations.length > 0) {
        folders = locations;
        await setWatchedFolders(locations);
        await markInitialScanDone();
      }
    } catch (e) {
      console.warn('Auto-detect locations failed:', e);
    }
  }

  if (folders.length === 0) {
    showToast('No media locations detected to scan.', 'error');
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
    const videos = await invoke('scan_folders', {
      folders,
      recursive: true,
      minSizeMb
    });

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

    const card = e.target.closest('.video-card');
    if (!card) return;

    const filePath = card.dataset.path;
    if (filePath) {
      playVideo(filePath);
    }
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

async function autoDetectAndScanAll() {
  showToast('Detecting drives and media folders...', 'info');
  try {
    const locations = await invoke('get_auto_scan_locations');
    if (locations && locations.length > 0) {
      await setWatchedFolders(locations);
      await markInitialScanDone();
      showToast(`Found ${locations.length} media locations across your PC. Scanning...`, 'info');
      await rescanFolders();
    } else {
      showToast('No media locations detected. Please choose a folder manually.', 'error');
    }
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
    await markInitialScanDone();
    document.getElementById('settings-overlay')?.classList.remove('hidden');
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
    }
  });

  // Initialize UI components
  initVlcBanner();
  initSearch();
  initSort();
  initViewToggle();
  initFilterTabs();
  initCardClicks();
  initFavoriteClicks();
  initPermissionModal();
  initWatcherEvents();

  // Apply default view mode from settings
  const settings = getSettings();
  if (settings.default_view === 'list') {
    setView('list');
    document.getElementById('view-list')?.classList.add('active');
    document.getElementById('view-grid')?.classList.remove('active');
  }

  // Rescan & Empty-state scan buttons
  document.getElementById('rescan-btn')?.addEventListener('click', rescanFolders);
  document.getElementById('empty-scan-btn')?.addEventListener('click', autoDetectAndScanAll);

  // One-time upgrade step: clear previous thumbnail cache so only played videos show thumbnails
  if (!localStorage.getItem('v2_thumbnails_purged')) {
    try {
      await invoke('clear_thumbnails');
      localStorage.setItem('v2_thumbnails_purged', 'true');
    } catch (e) {
      console.warn('Could not purge thumbnail cache:', e);
    }
  }

  // Load cached library
  try {
    const cached = await invoke('load_library');
    if (cached && cached.length > 0) {
      setVideos(cached);
      const totalBytes = cached.reduce((acc, v) => acc + (v.size_bytes || 0), 0);
      updateLibraryStats(cached.length, totalBytes);
    }
  } catch (e) {
    console.warn('No cached library found:', e);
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
