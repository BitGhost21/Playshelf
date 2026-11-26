// Unit tests for src/js/folders.js — run with `npm test` (uses Node's
// built-in test runner, no extra packages needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parentDir, folderName, isRoot, groupByFolder } from '../src/js/folders.js';

test('parentDir returns the containing folder', () => {
  assert.equal(parentDir('D:\\Movies\\Action\\film.mp4'), 'D:\\Movies\\Action');
  assert.equal(parentDir('/home/me/Videos/clip.mkv'), '/home/me/Videos');
});

test('parentDir keeps drive and filesystem roots usable', () => {
  assert.equal(parentDir('D:\\film.mp4'), 'D:\\');
  assert.equal(parentDir('/film.mp4'), '/');
  assert.equal(parentDir('film.mp4'), '');
});

test('folderName returns the last path part, or the root itself', () => {
  assert.equal(folderName('D:\\Movies\\Action'), 'Action');
  assert.equal(folderName('/home/me/Videos'), 'Videos');
  assert.equal(folderName('D:\\'), 'D:\\');
});

test('isRoot recognises drive and filesystem roots only', () => {
  assert.ok(isRoot('D:\\'));
  assert.ok(isRoot('/'));
  assert.ok(!isRoot('D:\\Movies'));
});

test('groupByFolder makes one entry per folder, subfolders included', () => {
  const videos = [
    { path: 'D:\\Movies\\a.mp4', size_bytes: 100, modified_timestamp: 10 },
    { path: 'D:\\Movies\\b.mkv', size_bytes: 50, modified_timestamp: 30 },
    { path: 'D:\\Movies\\New folder\\c.mp4', size_bytes: 7, modified_timestamp: 20 },
  ];
  const folders = groupByFolder(videos);
  const movies = folders.find(f => f.path === 'D:\\Movies');
  const sub = folders.find(f => f.path === 'D:\\Movies\\New folder');

  assert.equal(folders.length, 2);
  assert.deepEqual(
    { name: movies.name, count: movies.count, size: movies.size_bytes, latest: movies.latest, location: movies.location },
    { name: 'Movies', count: 2, size: 150, latest: 30, location: 'D:\\' },
  );
  assert.equal(sub.name, 'New folder');
  assert.equal(sub.location, 'D:\\Movies');
});

test('a drive root folder has no "in ..." location', () => {
  const [root] = groupByFolder([{ path: 'D:\\clip.mp4', size_bytes: 1, modified_timestamp: 1 }]);
  assert.equal(root.path, 'D:\\');
  assert.equal(root.location, '');
});
