// ============================================
// VLC Media Library — Library Rendering Module
// ============================================

/**
 * Renders video cards into the grid, handles search filtering,
 * sorting, view toggling (grid vs list), and favorites filtering.
 */

// Current state
let allVideos = [];
let filteredVideos = [];
let currentSort = { field: 'name', dir: 'asc' };
let currentView = 'grid'; // 'grid' | 'list'
let currentFilter = 'all'; // 'all' | 'favorites'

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
 * Add a video to the library (e.g. from file watcher).
 */
export function addVideo(video) {
  // Avoid duplicates
  if (!allVideos.find(v => v.path === video.path)) {
    allVideos.push(video);
    applyFilterAndSort();
  }
}

/**
 * Remove a video from the library by path (e.g. from file watcher).
 */
export function removeVideo(path) {
  allVideos = allVideos.filter(v => v.path !== path);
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

  // Start with all or favorites
  let source = currentFilter === 'favorites'
    ? allVideos.filter(v => v.is_favorite)
    : allVideos;

  // Apply search filter
  if (query) {
    filteredVideos = source.filter(v =>
      v.name.toLowerCase().includes(query) ||
      v.folder.toLowerCase().includes(query)
    );
  } else {
    filteredVideos = [...source];
  }

  // Sort
  filteredVideos.sort((a, b) => {
    let cmp = 0;
    switch (currentSort.field) {
      case 'name':
        cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        break;
      case 'date':
        cmp = a.modified_timestamp - b.modified_timestamp;
        break;
      case 'size':
        cmp = a.size_bytes - b.size_bytes;
        break;
    }
    return currentSort.dir === 'asc' ? cmp : -cmp;
  });

  render();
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
function buildCardIcon(video) {
  if (video.thumbnail_path) {
    return `
      <div class="video-card-icon has-thumbnail">
        <img src="${assetUrl(video.thumbnail_path)}" alt="" loading="lazy"
             onerror="this.parentElement.classList.remove('has-thumbnail');this.remove();" />
        <div class="play-overlay">
          <div class="play-btn-circle">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" stroke="none">
              <polygon points="6 3 20 12 6 21 6 3"/>
            </svg>
          </div>
        </div>
      </div>`;
  }

  return `
    <div class="video-card-icon">
      <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.5">
        <polygon points="5 3 19 12 5 21 5 3"/>
      </svg>
      <div class="play-overlay">
        <div class="play-btn-circle">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" stroke="none">
            <polygon points="6 3 20 12 6 21 6 3"/>
          </svg>
        </div>
      </div>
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

  if (filteredVideos.length > 0) {
    videoCount.textContent = `${filteredVideos.length} video${filteredVideos.length !== 1 ? 's' : ''}`;
    if (query) {
      videoCount.textContent += ` found`;
    }
  } else {
    videoCount.textContent = '0 videos';
  }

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

  if (filteredVideos.length === 0) {
    grid.classList.add('hidden');
    emptyState.classList.add('hidden');
    noResultsState.classList.remove('hidden');
    return;
  }

  // Show grid
  emptyState.classList.add('hidden');
  noResultsState.classList.add('hidden');
  grid.classList.remove('hidden');

  // Build cards
  grid.innerHTML = filteredVideos.map((video, index) => `
    <div class="video-card" data-index="${index}" data-path="${escapeAttr(video.path)}" title="${escapeAttr(video.name)}">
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
 * Escape HTML for safe rendering.
 */
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/**
 * Escape a string for use in an HTML attribute.
 */
function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Get quality badge text from video resolution.
 * @param {number|null} width - Video width in pixels
 * @param {number|null} height - Video height in pixels
 * @returns {string|null} - Quality label (e.g., "4K", "1080p") or null
 */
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
