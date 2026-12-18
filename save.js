'use strict';
const { dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

async function sameFile(source, file) {
  if (!source) return false;
  if (path.resolve(source).toLowerCase() === path.resolve(file).toLowerCase()) return true;
  const identity = async name => {
    try { return await fs.stat(name, { bigint: true }); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  };
  const [a, b] = await Promise.all([identity(source), identity(file)]);
  return a && b && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
}

// Keep a destination only for the current document in this window. The
// renderer cannot choose a path or reuse a previous page's destination.
function attachSaves(win, skin, testDir) {
  const wc = win.webContents;
  let doc = null;
  let writing = false;
  wc.on('did-navigate', () => {
    doc = null;
  });
  function editor(event) {
    const frame = event.senderFrame;
    return frame && frame === wc.mainFrame && /^bento:\/\/app\/(?:[\w-]+\/)?edit-pdf-text(?:\.html)?(?:[?#]|$)/.test(frame.url);
  }
  wc.ipc.handle('sova-open', (event, source, name) => {
    if (!editor(event) || writing) return false;
    const t = skin.textFor(new URL(wc.getURL()).pathname);
    const stem = path.basename(name).replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
    doc = { source, suggested: stem + t.editedSuffix + '.pdf' };
    return true;
  });
  wc.ipc.handle('sova-save', async (event, bytes, as) => {
    if (!editor(event) || !doc || writing || !(bytes instanceof Uint8Array)
        || Buffer.from(bytes.subarray(0, 5)).toString() !== '%PDF-') return { status: 'saveError' };
    const current = doc;
    writing = true;
    try {
      let file = current.file;
      // A changed file on disk requires another native overwrite confirmation.
      if (as || !file || (await fs.stat(file).catch(() => null))?.mtimeMs !== current.mtime) {
        const result = testDir
          ? { filePath: path.join(testDir, current.suggested) }
          : await dialog.showSaveDialog(win, {
            defaultPath: file || current.suggested,
            filters: [{ name: 'PDF', extensions: ['pdf'] }],
          });
        if (result.canceled || !result.filePath) return { status: 'saveCancel' };
        file = result.filePath;
        if (!/\.pdf$/i.test(file)) return { status: 'saveError' };
      }
      if (await sameFile(current.source, file)) return { status: 'originalFile' };
      if (current !== doc || wc.isDestroyed()) return { status: 'saveCancel' };
      // Never truncate the previous copy on a failed or interrupted write.
      const tmp = path.join(path.dirname(file), '.sova-' + randomUUID() + '.tmp');
      try {
        await fs.writeFile(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
        await fs.rename(tmp, file);
      } finally {
        await fs.unlink(tmp).catch(() => {});
      }
      current.file = file;
      current.mtime = (await fs.stat(file)).mtimeMs;
      return { status: 'saved', name: path.basename(file) };
    } catch {
      return { status: 'saveError' };
    } finally {
      writing = false;
    }
  });
}
module.exports = { attachSaves };
