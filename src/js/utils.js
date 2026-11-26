// ============================================
// Media Library for VLC — Shared Helpers
// ============================================
//
// Small helpers used by app.js, library.js and settings.js.

/**
 * Call a Rust Tauri command.
 */
export async function invoke(cmd, args) {
  const fn = window.__TAURI__?.core?.invoke;
  if (!fn) throw new Error(`Tauri IPC not available for ${cmd}`);
  return fn(cmd, args);
}

/**
 * Escape text for safe use inside HTML.
 */
export function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/**
 * Escape text for safe use inside an HTML attribute value.
 */
export function escapeAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Video length as a clock-style string: 0:42, 3:07, 1:39:08.
 * @param {number} totalSeconds
 */
export function formatDuration(totalSeconds) {
  const secs = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = String(secs % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const TOAST_ICONS = {
  success: '<circle cx="12" cy="12" r="10"/><polyline points="9 12 12 15 16 10"/>',
  error: '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
};

/**
 * Show a short notification in the bottom-right corner.
 * @param {string} message - Plain text (never interpreted as HTML)
 * @param {'info'|'success'|'error'} type
 */
export function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <svg class="toast-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
      ${TOAST_ICONS[type] || TOAST_ICONS.info}
    </svg>
    <span></span>
  `;
  // textContent, not innerHTML: messages can contain file names.
  toast.querySelector('span').textContent = message;

  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-out');
    toast.addEventListener('animationend', () => toast.remove());
  }, 3500);
}
