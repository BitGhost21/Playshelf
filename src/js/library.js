// ============================================
// Media Library for VLC — Library Rendering Module
// ============================================

/**
 * Renders video cards into the grid, handles search filtering,
 * sorting, view toggling (grid vs list), and favorites filtering.
 */

import { escapeHtml, escapeAttr, formatDuration } from './utils.js';
import { parentDir, folderName, groupByFolder } from './folders.js';

// If a cached thumbnail is missing or broken, fall back to the placeholder icon.
// (A listener instead of an inline onerror="" attribute, which the CSP blocks.)
// 'error' events don't bubble, so listen in the capture phase.
document.getElementById('video-grid')?.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName === 'IMG') {
    img.parentElement?.classList.remove('has-thumbnail');
    img.remove();
  }
}, true);

// Current state
let allVideos = [];
let filteredVideos = [];
let filteredFolders = [];
let currentSort = { field: 'name', dir: 'asc' };
let currentView = 'grid'; // 'grid' | 'list'
let currentFilter = 'all'; // 'all' | 'favorites'
let currentFolder = null; // null = home page (folder cards); otherwise a folder path
let displayMode = 'folders'; // what render() shows: 'folders' | 'videos'
let lastPlayedPath = null; // video last launched from the app ("Last opened" tag)

const LAST_OPENED_TAG = `
  <span class="last-opened-tag" title="The video you last opened from this app">
    <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" stroke="none">
      <polygon points="6 3 20 12 6 21 6 3"/>
    </svg>
    Last opened
  </span>`;

/**
 * Mark which video was last launched from the app, and redraw.
 */
export function setLastPlayed(path) {
  lastPlayedPath = path || null;
  applyFilterAndSort();
}

/**
 * Open a folder: show only the videos directly inside it.
 */
export function openFolder(path) {
  currentFolder = path;
  applyFilterAndSort();
  window.scrollTo({ top: 0 });
}

/**
 * Go back to the home page (folder cards).
 */
export function closeFolder() {
  currentFolder = null;
  applyFilterAndSort();
}

/**
 * The folder currently open, or null on the home page.
 */
export function getCurrentFolder() {
  return currentFolder;
}

/**
 * Set the full video list and re-render.
 * @param {Array} videos - Array of video objects from the backend
 */
export function setVideos(videos) {
  allVideos = videos || [];
  applyFilterAndSort();
}

/**
 * Get the current video list.
 */
export function getVideos() {
  return allVideos;
}

/**
 * Update a single video's properties in the local array (e.g. after toggling favorite).
 */
export function updateVideo(path, updates) {
  const video = allVideos.find(v => v.path === path);
  if (video) {
    Object.assign(video, updates);
    applyFilterAndSort();
  }
}

/**
 * Apply a whole burst of file-watcher changes with a single re-render.
 * @param {Array} added - New or modified videos (replace any with the same path)
 * @param {Array<string>} removed - Paths of deleted videos
 */
export function applyLibraryChanges(added, removed) {
  const drop = new Set([...removed, ...added.map(v => v.path)]);
  allVideos = allVideos.filter(v => !drop.has(v.path)).concat(added);
  applyFilterAndSort();
}

/**
 * Set the current filter mode ('all' or 'favorites').
 */
export function setFilter(filter) {
  currentFilter = filter;
  applyFilterAndSort();
}

/**
 * Get the current filter mode.
 */
export function getFilter() {
  return currentFilter;
}

/**
 * Apply the current search query, filter, and sort, then render.
 */
export function applyFilterAndSort() {
  const query = (document.getElementById('search-input').value || '').toLowerCase().trim();

  // If the open folder no longer has any videos (deleted, rescanned), go home.
  if (currentFolder && !allVideos.some(v => parentDir(v.path) === currentFolder)) {
    currentFolder = null;
  }

  // Pick what to show:
  // - Favorites tab           -> all favorite videos, flat
  // - Inside a folder         -> that folder's videos
  // - Searching from home     -> matching videos from every folder
  // - Otherwise (home page)   -> one card per folder
  let source;
  if (currentFilter === 'favorites') {
    displayMode = 'videos';
    source = allVideos.filter(v => v.is_favorite);
  } else if (currentFolder) {
    displayMode = 'videos';
    source = allVideos.filter(v => parentDir(v.path) === currentFolder);
  } else if (query) {
    displayMode = 'videos';
    source = allVideos;
  } else {
    displayMode = 'folders';
    filteredFolders = sortItems(groupByFolder(allVideos), {
      name: f => f.name,
      date: f => f.latest,
      size: f => f.size_bytes,
    });
    render();
    return;
  }

  filteredVideos = query
    ? source.filter(v =>
        v.name.toLowerCase().includes(query) ||
        v.folder.toLowerCase().includes(query))
    : [...source];

  filteredVideos = sortItems(filteredVideos, {
    name: v => v.name,
    date: v => v.modified_timestamp,
    size: v => v.size_bytes,
  });

  render();
}

/**
 * Sort videos or folders by the current sort field/direction.
 * `keys` maps each sort field to a function that reads that value.
 */
function sortItems(items, keys) {
  const key = keys[currentSort.field] || keys.name;
  return items.sort((a, b) => {
    const x = key(a);
    const y = key(b);
    const cmp = typeof x === 'string'
      ? x.localeCompare(y, undefined, { sensitivity: 'base', numeric: true })
      : x - y;
    return currentSort.dir === 'asc' ? cmp : -cmp;
  });
}

/**
 * Set the sort field and direction.
 */
export function setSort(field, dir) {
  currentSort = { field, dir };
  applyFilterAndSort();
}

/**
 * Get the current sort state.
 */
export function getSort() {
  return currentSort;
}

/**
 * Set the view mode.
 */
export function setView(view) {
  currentView = view;
  const grid = document.getElementById('video-grid');
  if (view === 'list') {
    grid.classList.add('list-view');
  } else {
    grid.classList.remove('list-view');
  }
}

/**
 * Format bytes to human-readable size.
 */
function formatSize(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const size = (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0);
  return `${size} ${units[i]}`;
}

/**
 * Format a timestamp to a readable date string.
 */
function formatDate(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp * 1000);
  return date.toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric'
  });
}

/**
 * Get just the file extension for display.
 */
function getExtension(name) {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.substring(dot).toUpperCase() : '';
}

/**
 * Convert a local file path to a Tauri asset URL for display in webview.
 */
function assetUrl(filePath) {
  if (!filePath) return '';
  // Tauri v2 uses the asset protocol
  if (window.__TAURI__?.core?.convertFileSrc) {
    return window.__TAURI__.core.convertFileSrc(filePath);
  }
  // Fallback: file:// protocol (may not work in all contexts)
  return 'file:///' + filePath.replace(/\\/g, '/');
}

/**
 * Build the thumbnail/icon section of a video card.
 */
// Hover overlay on every video card. When VLC is missing, CSS (html.vlc-missing)
// swaps the orange play button for a "VLC not found" notice.
const PLAY_OVERLAY = `
  <div class="play-overlay">
    <div class="play-btn-circle">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" stroke="none">
        <polygon points="6 3 20 12 6 21 6 3"/>
      </svg>
    </div>
    <div class="play-unavailable">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>
      </svg>
      <span>VLC not found</span>
    </div>
  </div>`;

function buildCardIcon(video) {
  const tag = video.path === lastPlayedPath ? LAST_OPENED_TAG : '';
  // Length badge in the corner of the thumbnail (grid view)
  const duration = video.duration_secs
    ? `<span class="duration-badge">${formatDuration(video.duration_secs)}</span>`
    : '';

  if (video.thumbnail_path) {
    return `
      <div class="video-card-icon has-thumbnail">
        <img src="${escapeAttr(assetUrl(video.thumbnail_path))}" alt="" loading="lazy" />
        ${duration}
        ${tag}
        ${PLAY_OVERLAY}
      </div>`;
  }

  return `
    <div class="video-card-icon">
      <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.5">
        <polygon points="5 3 19 12 5 21 5 3"/>
      </svg>
      ${duration}
      ${tag}
      ${PLAY_OVERLAY}
    </div>`;
}

/**
 * Render the video grid/list.
 */
function render() {
  const grid = document.getElementById('video-grid');
  const emptyState = document.getElementById('empty-state');
  const noResultsState = document.getElementById('no-results-state');
  const loadingState = document.getElementById('loading-state');
  const videoCount = document.getElementById('video-count');

  // Hide loading
  loadingState.classList.add('hidden');

  // Update count
  const query = (document.getElementById('search-input').value || '').trim();
  const favCount = allVideos.filter(v => v.is_favorite).length;
  const plural = (n, word) => `${n} ${word}${n !== 1 ? 's' : ''}`;

  if (displayMode === 'folders') {
    videoCount.textContent = `${plural(filteredFolders.length, 'folder')} · ${plural(allVideos.length, 'video')}`;
  } else {
    videoCount.textContent = plural(filteredVideos.length, 'video') + (query ? ' found' : '');
  }

  updateBreadcrumb();

  // Update favorites tab count
  const favBtn = document.getElementById('filter-favorites');
  if (favBtn) {
    const favText = favCount > 0 ? `Favorites (${favCount})` : 'Favorites';
    // Keep the SVG icon, update the text after it
    const svgHtml = favBtn.querySelector('svg')?.outerHTML || '';
    favBtn.innerHTML = svgHtml + '\n          ' + favText;
  }

  // Show appropriate state
  if (allVideos.length === 0 && currentFilter === 'all') {
    grid.classList.add('hidden');
    noResultsState.classList.add('hidden');
    emptyState.classList.remove('hidden');
    return;
  }

  const itemCount = displayMode === 'folders' ? filteredFolders.length : filteredVideos.length;
  if (itemCount === 0) {
    grid.classList.add('hidden');
    emptyState.classList.add('hidden');
    noResultsState.classList.remove('hidden');
    return;
  }

  // Show grid
  emptyState.classList.add('hidden');
  noResultsState.classList.add('hidden');
  grid.classList.remove('hidden');

  // Re-rendering replaces every card, which would drop keyboard focus
  // (e.g. after toggling a favorite). Remember it and put it back.
  const restoreFocus = rememberFocus(grid);

  if (displayMode === 'folders') {
    grid.innerHTML = filteredFolders.map(buildFolderCard).join('');
    restoreFocus();
    return;
  }

  // Build video cards
  grid.innerHTML = filteredVideos.map((video, index) => `
    <div class="video-card${video.path === lastPlayedPath ? ' last-opened' : ''}" data-index="${index}" data-path="${escapeAttr(video.path)}" title="${escapeAttr(video.name)}" tabindex="0" role="button" aria-label="Play ${escapeAttr(video.name)}">
      <button class="fav-btn${video.is_favorite ? ' active' : ''}" data-fav-path="${escapeAttr(video.path)}" aria-label="Toggle favorite" title="Toggle favorite">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="${video.is_favorite ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2">
          <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>
        </svg>
      </button>
      ${buildCardIcon(video)}
      <div class="video-card-info">
        <div class="video-card-name">${escapeHtml(video.name)}</div>
        <div class="video-card-meta">
          ${video.width && video.height ? `
          <span class="video-card-meta-item quality-badge">
            ${getQualityLabel(video.width, video.height)}
          </span>
          ` : ''}
          ${video.duration_secs ? `
          <span class="video-card-meta-item meta-duration">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
            </svg>
            ${formatDuration(video.duration_secs)}
          </span>
          ` : ''}
          <span class="video-card-meta-item">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
            </svg>
            ${escapeHtml(video.folder)}
          </span>
          <span class="video-card-meta-item">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            ${formatSize(video.size_bytes)}${getExtension(video.name) ? ' · ' + getExtension(video.name) : ''}
          </span>
          <span class="video-card-meta-item">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
            ${formatDate(video.modified_timestamp)}
          </span>
        </div>
      </div>
    </div>
  `).join('');
  restoreFocus();
}

/**
 * Note which card (or its heart button) has keyboard focus inside `grid`.
 * Returns a function that focuses the matching element after a re-render.
 */
function rememberFocus(grid) {
  const active = document.activeElement;
  const card = active?.closest?.('.video-card');
  if (!card || !grid.contains(card)) return () => {};

  const selector = card.dataset.folder
    ? `.folder-card[data-folder="${CSS.escape(card.dataset.folder)}"]`
    : `.video-card[data-path="${CSS.escape(card.dataset.path)}"]`;
  const onHeart = active.classList.contains('fav-btn');

  return () => {
    const again = grid.querySelector(selector);
    (onHeart ? again?.querySelector('.fav-btn') : again)?.focus({ preventScroll: true });
  };
}

/** Is the last-opened video directly inside this folder? */
function folderHasLastOpened(folder) {
  return !!lastPlayedPath && parentDir(lastPlayedPath) === folder.path;
}

/**
 * One card on the home page, representing a folder that holds videos.
 */
function buildFolderCard(folder) {
  return `
    <div class="video-card folder-card${folderHasLastOpened(folder) ? ' last-opened' : ''}" data-folder="${escapeAttr(folder.path)}" title="${escapeAttr(folder.path)}" tabindex="0" role="button" aria-label="Open folder ${escapeAttr(folder.name)}, ${folder.count} video${folder.count !== 1 ? 's' : ''}">
      <div class="video-card-icon folder-card-icon">
        <svg viewBox="0 0 24 24" width="40" height="40" fill="currentColor" stroke="none">
          <path d="M10 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V8a2 2 0 00-2-2h-8l-2-2z"/>
        </svg>
        <span class="folder-card-count">${folder.count}</span>
        ${folderHasLastOpened(folder) ? LAST_OPENED_TAG : ''}
      </div>
      <div class="video-card-info">
        <div class="video-card-name">${escapeHtml(folder.name)}</div>
        <div class="video-card-meta">
          <span class="video-card-meta-item">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
              <polygon points="5 3 19 12 5 21 5 3"/>
            </svg>
            ${folder.count} video${folder.count !== 1 ? 's' : ''} · ${formatSize(folder.size_bytes)}
          </span>
          ${folder.location ? `
          <span class="video-card-meta-item">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>
            </svg>
            in ${escapeHtml(folder.location)}
          </span>` : ''}
        </div>
      </div>
    </div>`;
}

/**
 * Show the "← All Folders › Name" bar while a folder is open.
 */
function updateBreadcrumb() {
  const bar = document.getElementById('folder-breadcrumb');
  if (!bar) return;
  const inFolder = displayMode === 'videos' && currentFolder && currentFilter === 'all';
  bar.classList.toggle('hidden', !inFolder);
  if (inFolder) {
    document.getElementById('breadcrumb-name').textContent = folderName(currentFolder);
    document.getElementById('breadcrumb-path').textContent = currentFolder;
  }
}

/**
 * Show the loading skeleton state.
 */
export function showLoading() {
  document.getElementById('loading-state').classList.remove('hidden');
  document.getElementById('empty-state').classList.add('hidden');
  document.getElementById('no-results-state').classList.add('hidden');
  document.getElementById('video-grid').classList.add('hidden');
}

/**
 * Get quality badge text from video resolution.
 * @param {number|null} width - Video width in pixels
 * @param {number|null} height - Video height in pixels
 * @returns {string|null} - Quality label (e.g., "4K", "1080p") or null
 */
function getQualityLabel(width, height) {
  if (!width || !height) return null;

  // 4K and above (3840x2160 or higher)
  if (height >= 2160) return '4K';

  // 1440p (2560x1440)
  if (height >= 1440) return '1440p';

  // 1080p Full HD (1920x1080)
  if (height >= 1080) return '1080p';

  // 720p HD (1280x720)
  if (height >= 720) return '720p';

  // 480p SD (854x480)
  if (height >= 480) return '480p';

  // Below 480p
  return 'SD';
}
