// ============================================
// Media Library for VLC — Right-Click Menu
// ============================================
//
// Right-click (or the Menu key / Shift+F10 on a focused card) opens a small
// menu with actions for that video or folder:
//   Video:  Play in VLC · Add/Remove Favorite · Show in Explorer · Copy path
//   Folder: Open · Show in Explorer · Copy path

import { invoke, showToast } from './utils.js';

const ICONS = {
  play: '<polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none"/>',
  open: '<path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>',
  favorite: '<path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>',
  reveal: '<path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/><polyline points="12 11 12 17"/><polyline points="9 14 12 17 15 14"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>',
};

/** "Show in Explorer" on Windows, "Show in Finder" on macOS. */
const REVEAL_LABEL = /Mac/i.test(navigator.userAgent)
  ? 'Show in Finder'
  : /Win/i.test(navigator.userAgent) ? 'Show in Explorer' : 'Show in Folder';

let menu = null;
let options = {};
let target = null;      // { path, isFolder } the menu was opened for
let returnFocus = null; // element to focus again when the menu closes

/**
 * @param {Object} opts
 * @param {(path: string) => void} opts.onPlay
 * @param {(path: string) => void} opts.onOpenFolder
 * @param {(path: string) => void} opts.onToggleFavorite
 * @param {(path: string) => boolean} opts.isFavorite
 */
export function initContextMenu(opts) {
  options = opts;
  menu = document.getElementById('context-menu');
  const grid = document.getElementById('video-grid');

  // Mouse: right-click on a card
  grid.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.video-card');
    if (!card) return;
    e.preventDefault();
    openMenu(card, e.clientX, e.clientY);
  });

  // Keyboard: Menu key or Shift+F10 on a focused card
  grid.addEventListener('keydown', (e) => {
    const card = e.target.closest?.('.video-card');
    if (!card || e.target !== card) return;
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const rect = card.getBoundingClientRect();
      openMenu(card, rect.left + 24, rect.top + 24);
    }
  });

  menu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-action]');
    if (item && !item.disabled) runAction(item.dataset.action);
  });
  menu.addEventListener('keydown', onMenuKeydown);

  // Close when clicking elsewhere, scrolling, resizing or leaving the window
  document.addEventListener('mousedown', (e) => {
    if (!menu.classList.contains('hidden') && !menu.contains(e.target)) closeMenu(false);
  }, true);
  document.addEventListener('scroll', () => closeMenu(false), true);
  window.addEventListener('resize', () => closeMenu(false));
  window.addEventListener('blur', () => closeMenu(false));
}

function menuItems() {
  const vlcMissing = document.documentElement.classList.contains('vlc-missing');
  if (target.isFolder) {
    return [
      { action: 'open', label: 'Open Folder' },
      'separator',
      { action: 'reveal', label: REVEAL_LABEL },
      { action: 'copy', label: 'Copy Path' },
    ];
  }
  const fav = options.isFavorite?.(target.path);
  return [
    vlcMissing
      ? { action: 'play', label: 'Play in VLC (VLC not found)', disabled: true }
      : { action: 'play', label: 'Play in VLC' },
    { action: 'favorite', label: fav ? 'Remove from Favorites' : 'Add to Favorites', active: fav },
    'separator',
    { action: 'reveal', label: REVEAL_LABEL },
    { action: 'copy', label: 'Copy Path' },
  ];
}

function openMenu(card, x, y) {
  target = {
    path: card.dataset.folder || card.dataset.path,
    isFolder: card.classList.contains('folder-card'),
  };
  returnFocus = card;

  menu.innerHTML = menuItems().map(item => item === 'separator'
    ? '<div class="context-menu-separator" role="separator"></div>'
    : `<button class="context-menu-item${item.active ? ' active' : ''}" role="menuitem"
               data-action="${item.action}"${item.disabled ? ' disabled' : ''}>
         <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">${ICONS[item.action]}</svg>
         <span>${item.label}</span>
       </button>`).join('');

  // Show, then keep it fully inside the window
  menu.classList.remove('hidden');
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;

  menu.querySelector('.context-menu-item:not([disabled])')?.focus();
}

function closeMenu(restoreFocus = true) {
  if (!menu || menu.classList.contains('hidden')) return;
  menu.classList.add('hidden');
  if (restoreFocus) returnFocus?.focus();
}

function onMenuKeydown(e) {
  const items = [...menu.querySelectorAll('.context-menu-item:not([disabled])')];
  const index = items.indexOf(document.activeElement);
  const move = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[e.key];

  if (move !== undefined) {
    e.preventDefault();
    items[(move + items.length) % items.length]?.focus();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation(); // don't also trigger "back to folders"
    closeMenu(true);
  } else if (e.key === 'Tab') {
    closeMenu(true);
  }
}

async function runAction(action) {
  const { path } = target;
  closeMenu(action !== 'play' && action !== 'open');

  switch (action) {
    case 'play':
      options.onPlay?.(path);
      break;
    case 'open':
      options.onOpenFolder?.(path);
      break;
    case 'favorite':
      options.onToggleFavorite?.(path);
      break;
    case 'reveal':
      try {
        await invoke('show_in_folder', { path });
      } catch (err) {
        showToast(String(err), 'error');
      }
      break;
    case 'copy':
      try {
        await copyText(path);
        showToast('Path copied', 'success');
      } catch {
        showToast('Could not copy the path', 'error');
      }
      break;
  }
}

/** Copy text to the clipboard (with a fallback for older webviews). */
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('copy failed');
}
