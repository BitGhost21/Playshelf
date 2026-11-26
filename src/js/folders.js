// ============================================
// Media Library for VLC — Folder Helpers
// ============================================
//
// Pure functions (no DOM, no Tauri) that turn a flat list of videos into
// folders for the home page. Kept separate so they can be unit-tested with
// `node --test` (see tests/folders.test.js).

/** True for a drive or filesystem root such as "D:\" or "/". */
export function isRoot(dirPath) {
  return /^[A-Za-z]:[\\/]?$/.test(dirPath) || dirPath === '/';
}

/**
 * The folder something lives in, e.g. "D:\Movies\Action" for
 * "D:\Movies\Action\film.mp4". A drive root comes back as "D:\".
 */
export function parentDir(filePath) {
  const cut = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
  if (cut < 0) return '';
  const dir = filePath.slice(0, cut);
  if (dir === '') return filePath[0]; // Unix root "/"
  if (/^[A-Za-z]:$/.test(dir)) return dir + '\\'; // Windows drive root
  return dir;
}

/** Last part of a folder path ("D:\Movies\Action" -> "Action"; "D:\" -> "D:\"). */
export function folderName(dirPath) {
  const trimmed = dirPath.replace(/[\\/]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  return cut < 0 || cut === trimmed.length - 1 ? dirPath : trimmed.slice(cut + 1);
}

/**
 * Group videos by the folder that directly contains them. Every folder with
 * at least one video becomes its own entry — subfolders included.
 * @returns {Array<{path, name, location, count, size_bytes, latest}>}
 *   `location` is the folder's parent ("" for a drive root),
 *   `latest` the newest video's modified time.
 */
export function groupByFolder(videos) {
  const map = new Map();
  for (const v of videos) {
    const dir = parentDir(v.path);
    let folder = map.get(dir);
    if (!folder) {
      folder = {
        path: dir,
        name: folderName(dir),
        location: isRoot(dir) ? '' : parentDir(dir),
        count: 0,
        size_bytes: 0,
        latest: 0,
      };
      map.set(dir, folder);
    }
    folder.count += 1;
    folder.size_bytes += v.size_bytes || 0;
    folder.latest = Math.max(folder.latest, v.modified_timestamp || 0);
  }
  return [...map.values()];
}
