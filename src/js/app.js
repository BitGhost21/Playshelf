// ============================================
// Media Library for VLC — App Entry Point
// ============================================

/**
 * Main app initializer. Wires together the library view, settings panel,
 * VLC detection, favorites, thumbnails, file watcher, and all user interactions.
 */

import {
  setVideos, getVideos, applyFilterAndSort, setSort, getSort,
  setView, setFilter, getFilter, showLoading, updateVideo, applyLibraryChanges,
  openFolder, closeFolder, getCurrentFolder, setLastPlayed
} from './library.js';
import {
  initSettings,
  getSettings,
  setVlcPath,
  setAutoDetect,
  markInitialScanDone,
  saveLastPlayed,
  updateLibraryStats,
  applyDensity
} from './settings.js';
import { invoke, showToast } from './utils.js';
import { initContextMenu } from './contextmenu.js';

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

    // "Last opened" tag: what this app launched (we don't track VLC itself)
    setLastPlayed(filePath);
    saveLastPlayed(filePath);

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
    if (getFilter() === 'all') backToFolders();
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

    if (await toggleFavorite(videoPath)) {
      // Micro-animation: pulse the heart
      favBtn.classList.add('pulse');
      setTimeout(() => favBtn.classList.remove('pulse'), 300);
    }
  });
}

/**
 * Flip a video's favorite flag (saved by Rust) and update the card.
 * Used by the heart button and the right-click menu. Returns true on success.
 */
async function toggleFavorite(videoPath) {
  try {
    const newState = await invoke('toggle_favorite', { videoPath });
    updateVideo(videoPath, { is_favorite: newState });
    return true;
  } catch (err) {
    console.error('Failed to toggle favorite:', err);
    showToast('Failed to update favorite', 'error');
    return false;
  }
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

  // Thumbnails are a quiet background extra: the card simply updates when one
  // is ready, and failures only go to the console (no notifications).
  try {
    const thumbPath = await invoke('wait_and_save_snapshot', { vlcPath, videoPath });
    if (thumbPath) {
      updateVideo(videoPath, { thumbnail_path: thumbPath });
    }
  } catch (err) {
    console.warn(`Thumbnail not generated for ${videoPath}:`, err);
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
    // Scanning nothing saves an empty library (Rust owns library.json)
    await invoke('scan_folders', { folders: [], minSizeMb: 0 }).catch(() => {});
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
    // Rust scans, keeps favorites/thumbnails, saves library.json and returns it
    const videos = await invoke('scan_folders', { folders, minSizeMb });
    setVideos(videos);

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

/**
 * Go back to the folder list and put keyboard focus on the folder we came
 * from, so keyboard users don't lose their place.
 */
function backToFolders() {
  const from = getCurrentFolder();
  closeFolder();
  if (from) focusCard(`.folder-card[data-folder="${CSS.escape(from)}"]`);
}

/**
 * Focus a card, falling back to the first card. The grid re-renders
 * synchronously when a folder opens or closes, so the card exists already.
 */
function focusCard(selector) {
  const grid = document.getElementById('video-grid');
  const card = (selector && grid.querySelector(selector)) || grid.querySelector('.video-card');
  card?.focus();
}

function initFolderNavigation() {
  document.getElementById('folder-back')?.addEventListener('click', backToFolders);

  // Esc or Backspace goes back to all folders (but not while typing in a box)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Backspace') return;
    const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    const overlayOpen = !document.getElementById('settings-overlay')?.classList.contains('hidden');
    if (typing || overlayOpen || !getCurrentFolder()) return;
    e.preventDefault();
    backToFolders();
  });
}

// ---- Keyboard Navigation ----

/**
 * Cards are focusable (Tab). On a focused card:
 *   Enter / Space  -> open the folder or play the video
 *   Arrow keys     -> move to the neighbouring card (up/down = one row)
 *   Home / End     -> first / last card
 * Ctrl+F anywhere jumps to the search box.
 */
function initKeyboardNavigation() {
  const grid = document.getElementById('video-grid');

  grid.addEventListener('keydown', (e) => {
    const card = e.target.closest?.('.video-card');
    // Only when the card itself has focus (not e.g. its favorite button)
    if (!card || e.target !== card) return;

    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const wasFolder = card.classList.contains('folder-card');
      card.click(); // reuses the normal click handling
      if (wasFolder) focusCard(null); // land on the first video inside
      return;
    }

    const cards = [...grid.querySelectorAll('.video-card')];
    const index = cards.indexOf(card);
    // Cards per row = how many share the first card's top position
    const perRow = Math.max(1, cards.filter(c => c.offsetTop === cards[0].offsetTop).length);
    const target = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      ArrowDown: index + perRow,
      ArrowUp: index - perRow,
      Home: 0,
      End: cards.length - 1,
    }[e.key];

    if (target === undefined) return;
    e.preventDefault();
    const next = cards[Math.min(Math.max(target, 0), cards.length - 1)];
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      const input = document.getElementById('search-input');
      input.focus();
      input.select();
    }
  });
}

// ---- File Watcher Events ----

function initWatcherEvents() {
  const listen = window.__TAURI__?.event?.listen;
  if (!listen) return;

  // One event per burst of file changes. Rust has already saved them to
  // library.json, so here we only update the screen (one render, one toast).
  listen('library:changed', (event) => {
    const { added = [], removed = [], new_count = 0 } = event.payload || {};
    applyLibraryChanges(added, removed);

    const all = getVideos();
    updateLibraryStats(all.length, all.reduce((acc, v) => acc + (v.size_bytes || 0), 0));

    if (new_count === 1) {
      const fresh = added.find(v => v) || {};
      showToast(`New video: ${fresh.name || 'added'}`, 'info');
    } else if (new_count > 1) {
      showToast(`${new_count} new videos added`, 'info');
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
  console.log('Initializing Media Library for VLC v2...');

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
  initKeyboardNavigation();
  initFavoriteClicks();
  initContextMenu({
    onPlay: playVideo,
    onOpenFolder: (path) => {
      openFolder(path);
      focusCard(null);
    },
    onToggleFavorite: toggleFavorite,
    isFavorite: (path) => !!getVideos().find(v => v.path === path)?.is_favorite,
  });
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
      setLastPlayed(getSettings().last_played_path);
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
