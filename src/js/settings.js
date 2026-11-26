// ============================================
// VLC Media Library — Settings Module
// ============================================

/**
 * Manages the settings panel UI: watched folders, VLC path,
 * playback preferences (fullscreen, one video at a time),
 * library filters (min size), appearance, and cache management.
 */

import { invoke, showToast, escapeHtml, escapeAttr } from './utils.js';

let settings = {
  watched_folders: [],
  auto_detect_folders: true,
  vlc_path: null,
  theme: 'dark',
  vlc_fullscreen: false,
  vlc_single_instance: true,
  default_view: 'grid',
  min_file_size_mb: 0,
  card_density: 'comfortable',
};

let onSettingsChanged = null;
let onRescanRequested = null;
let onClearCacheRequested = null;
let onAutoDetectRequested = null;
let onFoldersChanged = null;

/**
 * Initialize the settings module.
 * @param {Object} opts
 * @param {Function} opts.onChanged - Callback when settings change (receives settings object)
 * @param {Function} opts.onRescan - Callback when user clicks Rescan in settings
 * @param {Function} opts.onClearCache - Callback when user clicks Clear Cache in settings
 * @param {Function} opts.onAutoDetect - Callback when user clicks Auto-Detect All
 * @param {Function} opts.onFoldersChanged - Callback after the user adds/removes a watched folder
 */
export async function initSettings(opts = {}) {
  onSettingsChanged = opts.onChanged || null;
  onRescanRequested = opts.onRescan || null;
  onClearCacheRequested = opts.onClearCache || null;
  onAutoDetectRequested = opts.onAutoDetect || null;
  onFoldersChanged = opts.onFoldersChanged || null;

  // Load saved settings
  try {
    const loaded = await invoke('load_settings');
    settings = { ...settings, ...loaded };
  } catch (e) {
    console.warn('Could not load settings, using defaults:', e);
  }

  // Apply theme & density immediately
  applyTheme(settings.theme || 'dark');
  applyDensity(settings.card_density || 'comfortable');

  // Bind UI events
  bindEvents();

  // Render initial states
  syncControlsToState();
  renderFolders();
  await updateVlcStatus();
}

/**
 * Get the current settings.
 */
export function getSettings() {
  return { ...settings };
}

/**
 * Update VLC path in settings (called externally when user browses for VLC).
 */
export async function setVlcPath(path) {
  settings.vlc_path = path;
  await saveSettings();
  await updateVlcStatus();
}

/**
 * Update watched folders in settings.
 */
async function setWatchedFolders(folders) {
  settings.watched_folders = folders || [];
  await saveSettings();
  await restartWatcher();
  renderFolders();
}

/**
 * Turn automatic folder/drive detection on or off.
 */
export async function setAutoDetect(enabled) {
  settings.auto_detect_folders = enabled;
  await saveSettings();
  await restartWatcher();
  syncControlsToState();
  renderFolders();
}

/**
 * Point the backend file watcher at the current scan folders
 * (Rust works out auto-detected + user folders itself).
 */
async function restartWatcher() {
  try {
    await invoke('restart_watcher');
  } catch (e) {
    console.error('Failed to restart file watcher:', e);
  }
}

const FOLDER_ICON = `
  <svg class="folder-item-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
    <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
  </svg>`;

/**
 * Render the folder list: auto-detected places first (no remove button —
 * use the auto-detect switch), then the user's own folders.
 */
async function renderFolders() {
  const list = document.getElementById('folders-list');
  if (!list) return;

  let autoFolders = [];
  if (settings.auto_detect_folders !== false) {
    try {
      autoFolders = await invoke('get_default_folders');
    } catch (e) {
      console.error('Could not detect default folders:', e);
    }
  }

  const autoRows = autoFolders.map(folder => `
    <div class="folder-item">
      ${FOLDER_ICON}
      <span class="folder-item-path" title="${escapeAttr(folder)}">${escapeHtml(folder)}</span>
      <span class="folder-item-badge">Auto</span>
    </div>
  `);

  // User folders (skip ones auto-detect already covers, to avoid duplicates)
  const userRows = (settings.watched_folders || [])
    .map((folder, i) => ({ folder, i }))
    .filter(({ folder }) => !autoFolders.includes(folder))
    .map(({ folder, i }) => `
      <div class="folder-item">
        ${FOLDER_ICON}
        <span class="folder-item-path" title="${escapeAttr(folder)}">${escapeHtml(folder)}</span>
        <button class="btn btn-danger-ghost folder-item-remove" data-index="${i}" title="Remove folder" aria-label="Remove folder">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
    `);

  const rows = [...autoRows, ...userRows];
  list.innerHTML = rows.length > 0
    ? rows.join('')
    : '<div class="folders-empty">No folders yet. Add a folder or turn on auto-detect.</div>';
}

/**
 * Let the user pick a folder with the native dialog and add it.
 */
async function addFolder() {
  try {
    const selected = await invoke('pick_folder');
    if (!selected) return; // user cancelled
    if (settings.watched_folders.includes(selected)) {
      showToast('That folder is already in your library', 'info');
      return;
    }
    await setWatchedFolders([...settings.watched_folders, selected]);
    if (onFoldersChanged) onFoldersChanged();
  } catch (e) {
    console.error('Error picking folder:', e);
    showToast('Could not add folder', 'error');
  }
}

/**
 * Remove a watched folder by its index in the list.
 */
async function removeFolder(index) {
  const folders = settings.watched_folders.filter((_, i) => i !== index);
  await setWatchedFolders(folders);
  if (onFoldersChanged) onFoldersChanged();
}

/**
 * Mark that the user has completed or dismissed the initial scan prompt.
 */
export async function markInitialScanDone() {
  settings.has_completed_initial_scan = true;
  await saveSettings();
}

/**
 * Update the library statistics display in the settings panel.
 */
export function updateLibraryStats(count, sizeBytes) {
  const countEl = document.getElementById('stats-video-count');
  const sizeEl = document.getElementById('stats-total-size');

  if (countEl) countEl.textContent = (count || 0).toLocaleString();
  if (sizeEl) sizeEl.textContent = formatBytes(sizeBytes || 0);
}

/**
 * Sync UI controls (toggles, selects, buttons) to current settings state.
 */
function syncControlsToState() {
  const fullscreenEl = document.getElementById('setting-vlc-fullscreen');
  if (fullscreenEl) fullscreenEl.checked = !!settings.vlc_fullscreen;

  const autoDetectEl = document.getElementById('setting-auto-detect');
  if (autoDetectEl) autoDetectEl.checked = settings.auto_detect_folders !== false;

  const singleInstanceEl = document.getElementById('setting-vlc-single-instance');
  if (singleInstanceEl) singleInstanceEl.checked = settings.vlc_single_instance !== false;

  const minSizeEl = document.getElementById('setting-min-size');
  if (minSizeEl) minSizeEl.value = String(settings.min_file_size_mb || 0);

  // View preference buttons
  const viewGridBtn = document.getElementById('view-pref-grid');
  const viewListBtn = document.getElementById('view-pref-list');
  if (viewGridBtn && viewListBtn) {
    viewGridBtn.classList.toggle('active', settings.default_view !== 'list');
    viewListBtn.classList.toggle('active', settings.default_view === 'list');
  }

  // Density preference buttons
  const densityComfBtn = document.getElementById('density-comfortable');
  const densityCompBtn = document.getElementById('density-compact');
  if (densityComfBtn && densityCompBtn) {
    densityComfBtn.classList.toggle('active', settings.card_density !== 'compact');
    densityCompBtn.classList.toggle('active', settings.card_density === 'compact');
  }
}

/**
 * Bind all settings panel UI events.
 */
function bindEvents() {
  // Open / close settings
  document.getElementById('settings-btn')?.addEventListener('click', openSettings);
  document.getElementById('empty-settings-btn')?.addEventListener('click', openSettings);
  document.getElementById('settings-close')?.addEventListener('click', closeSettings);
  document.getElementById('settings-overlay')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeSettings();
  });

  // Auto-detect switch: changes which folders are scanned, so rescan right away
  document.getElementById('setting-auto-detect')?.addEventListener('change', async (e) => {
    await setAutoDetect(e.target.checked);
    if (onFoldersChanged) onFoldersChanged();
  });

  // Watched folders: add + remove (remove uses event delegation)
  document.getElementById('add-folder-btn')?.addEventListener('click', addFolder);
  document.getElementById('folders-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.folder-item-remove');
    if (btn) removeFolder(parseInt(btn.dataset.index, 10));
  });

  // VLC browse
  document.getElementById('vlc-path-browse')?.addEventListener('click', browseVlc);

  // Fullscreen toggle
  document.getElementById('setting-vlc-fullscreen')?.addEventListener('change', async (e) => {
    settings.vlc_fullscreen = e.target.checked;
    await saveSettings();
  });

  // One-video-at-a-time toggle
  document.getElementById('setting-vlc-single-instance')?.addEventListener('change', async (e) => {
    settings.vlc_single_instance = e.target.checked;
    await saveSettings();
  });

  // Minimum file size filter
  document.getElementById('setting-min-size')?.addEventListener('change', async (e) => {
    settings.min_file_size_mb = parseInt(e.target.value, 10) || 0;
    await saveSettings();
  });

  // Default view preference
  document.getElementById('view-pref-grid')?.addEventListener('click', () => setDefaultView('grid'));
  document.getElementById('view-pref-list')?.addEventListener('click', () => setDefaultView('list'));

  // Display density preference
  document.getElementById('density-comfortable')?.addEventListener('click', () => setDensity('comfortable'));
  document.getElementById('density-compact')?.addEventListener('click', () => setDensity('compact'));

  // Theme toggle
  document.getElementById('theme-dark')?.addEventListener('click', () => setTheme('dark'));
  document.getElementById('theme-light')?.addEventListener('click', () => setTheme('light'));

  // Rescan button
  document.getElementById('rescan-settings-btn')?.addEventListener('click', () => {
    closeSettings();
    if (onRescanRequested) onRescanRequested();
  });

  // Clear cache button
  document.getElementById('clear-cache-btn')?.addEventListener('click', async () => {
    if (confirm('Clear the cached library? You can rescan your storage anytime.')) {
      try {
        await invoke('clear_library');
        if (onClearCacheRequested) {
          onClearCacheRequested();
        }
      } catch (e) {
        console.error('Failed to clear library cache:', e);
        showToast(`Failed to clear cache: ${e}`, 'error');
      }
    }
  });
}

/**
 * Open the settings panel.
 */
function openSettings() {
  document.getElementById('settings-overlay').classList.remove('hidden');
  syncControlsToState();
  renderFolders();
  updateVlcStatus();
}

/**
 * Close the settings panel.
 */
function closeSettings() {
  document.getElementById('settings-overlay').classList.add('hidden');
}

/**
 * Browse for VLC manually using native file picker.
 */
async function browseVlc() {
  try {
    const selected = await invoke('pick_vlc_binary');
    if (selected) {
      settings.vlc_path = selected;
      await saveSettings();
      await updateVlcStatus();

      if (onSettingsChanged) {
        onSettingsChanged(settings);
      }
    }
  } catch (e) {
    console.error('Error picking VLC path:', e);
    showToast('Failed to select VLC executable', 'error');
  }
}

/**
 * Update the VLC status display.
 */
async function updateVlcStatus() {
  const dot = document.getElementById('vlc-status-dot');
  const text = document.getElementById('vlc-path-text');
  if (!dot || !text) return;

  if (settings.vlc_path) {
    dot.className = 'vlc-status-dot found';
    text.textContent = settings.vlc_path;
  } else {
    try {
      const detected = await invoke('detect_vlc');
      if (detected) {
        settings.vlc_path = detected;
        await saveSettings();
        dot.className = 'vlc-status-dot found';
        text.textContent = detected;
      } else {
        dot.className = 'vlc-status-dot not-found';
        text.textContent = 'VLC not found';
      }
    } catch (e) {
      console.error('VLC detection error:', e);
      dot.className = 'vlc-status-dot not-found';
      text.textContent = 'VLC not found';
      // Don't show toast - detection failure is handled by UI state
    }
  }
}

/**
 * Set and apply a theme.
 */
async function setTheme(theme) {
  settings.theme = theme;
  applyTheme(theme);
  await saveSettings();
}

/**
 * Apply a theme to the document.
 */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);

  const darkBtn = document.getElementById('theme-dark');
  const lightBtn = document.getElementById('theme-light');
  if (darkBtn && lightBtn) {
    darkBtn.classList.toggle('active', theme === 'dark');
    lightBtn.classList.toggle('active', theme === 'light');
  }
}

/**
 * Set default view mode ("grid" or "list").
 */
async function setDefaultView(view) {
  settings.default_view = view;
  syncControlsToState();
  await saveSettings();
}

/**
 * Set display density ("comfortable" or "compact").
 */
async function setDensity(density) {
  settings.card_density = density;
  applyDensity(density);
  syncControlsToState();
  await saveSettings();
}

/**
 * Apply density class to the video grid.
 */
export function applyDensity(density) {
  const grid = document.getElementById('video-grid');
  if (grid) {
    grid.classList.toggle('density-compact', density === 'compact');
  }
}

/**
 * Persist settings to disk.
 */
async function saveSettings() {
  try {
    await invoke('save_settings', { settings });
    if (onSettingsChanged) {
      onSettingsChanged(settings);
    }
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
}

/**
 * Format bytes to readable string (GB, MB, KB).
 */
function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}
