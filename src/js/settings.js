// ============================================
// VLC Media Library — Settings Module
// ============================================

/**
 * Manages the settings panel UI: watched folders, VLC path,
 * playback preferences (fullscreen, single-instance),
 * library filters (recursive, min size), appearance, and cache management.
 */

const { invoke } = window.__TAURI__.core;
const { open } = window.__TAURI__.dialog;

let settings = {
  watched_folders: [],
  vlc_path: null,
  theme: 'dark',
  vlc_fullscreen: false,
  vlc_single_instance: true,
  default_view: 'grid',
  min_file_size_mb: 0,
  recursive_scan: true,
  card_density: 'comfortable',
};

let onSettingsChanged = null;
let onRescanRequested = null;
let onClearCacheRequested = null;
let onAutoDetectRequested = null;

/**
 * Initialize the settings module.
 * @param {Object} opts
 * @param {Function} opts.onChanged - Callback when settings change (receives settings object)
 * @param {Function} opts.onRescan - Callback when user clicks Rescan in settings
 * @param {Function} opts.onClearCache - Callback when user clicks Clear Cache in settings
 * @param {Function} opts.onAutoDetect - Callback when user clicks Auto-Detect All
 */
export async function initSettings(opts = {}) {
  onSettingsChanged = opts.onChanged || null;
  onRescanRequested = opts.onRescan || null;
  onClearCacheRequested = opts.onClearCache || null;
  onAutoDetectRequested = opts.onAutoDetect || null;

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
export async function setWatchedFolders(folders) {
  settings.watched_folders = folders || [];
  await saveSettings();
  renderFolders();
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

  // Auto-detect all drives & folders
  document.getElementById('auto-detect-all-btn')?.addEventListener('click', () => {
    if (onAutoDetectRequested) {
      onAutoDetectRequested();
    }
  });

  // Add folder
  document.getElementById('add-folder-btn')?.addEventListener('click', addFolder);

  // VLC browse
  document.getElementById('vlc-path-browse')?.addEventListener('click', browseVlc);

  // Fullscreen toggle
  document.getElementById('setting-vlc-fullscreen')?.addEventListener('change', async (e) => {
    settings.vlc_fullscreen = e.target.checked;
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
    if (confirm('Clear the cached library? You can rescan your folders anytime.')) {
      try {
        await invoke('clear_library');
        if (onClearCacheRequested) {
          onClearCacheRequested();
        }
      } catch (e) {
        console.error('Failed to clear library cache:', e);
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
 * Render the watched folders list.
 */
function renderFolders() {
  const list = document.getElementById('folders-list');
  if (!list) return;

  if (!settings.watched_folders || settings.watched_folders.length === 0) {
    list.innerHTML = '<div class="folders-empty">No folders added yet. Add a folder to scan for videos.</div>';
    return;
  }

  list.innerHTML = settings.watched_folders.map((folder, i) => `
    <div class="folder-item" data-index="${i}">
      <svg class="folder-item-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
      </svg>
      <span class="folder-item-path" title="${escapeAttr(folder)}">${escapeHtml(folder)}</span>
      <button class="btn btn-danger-ghost folder-item-remove" data-index="${i}" title="Remove folder" aria-label="Remove folder">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    </div>
  `).join('');

  // Bind remove buttons
  list.querySelectorAll('.folder-item-remove').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.index, 10);
      removeFolder(idx);
    });
  });
}

/**
 * Add a folder via the system folder picker dialog.
 */
async function addFolder() {
  try {
    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Select a folder to watch for videos',
    });

    if (selected) {
      if (!settings.watched_folders.includes(selected)) {
        settings.watched_folders.push(selected);
        await saveSettings();
        renderFolders();
      }
    }
  } catch (e) {
    console.error('Error picking folder:', e);
  }
}

/**
 * Remove a folder by index.
 */
async function removeFolder(index) {
  settings.watched_folders.splice(index, 1);
  await saveSettings();
  renderFolders();
}

/**
 * Browse for VLC manually.
 */
async function browseVlc() {
  try {
    const selected = await open({
      multiple: false,
      title: 'Locate VLC media player executable',
      filters: [{
        name: 'Executable',
        extensions: ['exe', 'app', '']
      }]
    });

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
      dot.className = 'vlc-status-dot not-found';
      text.textContent = 'VLC not found';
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

// Utility
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
