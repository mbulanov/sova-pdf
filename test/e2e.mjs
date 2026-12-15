// Drives the app (dev or packaged) through edit-text, compress and unlock flows.
// Usage: node test/e2e.mjs <exe|dev> <outDir (new, empty)> <sample.pdf> <locked.pdf> [modes]
// Modes (combine with commas): edit, compress, unlock, explore, probe. Default: edit.
// Env: FIND / REPLACE (default Wrold / World), UNLOCK_PASSWORD (default test123),
// COMPRESS_BTN, UNLOCK_PW, UNLOCK_BTN (CSS selectors, for UI changes in BentoPDF).
// Then check results: uv run --with pymupdf==1.26.5 python test/check_outputs.py <outDir>
import { _electron as electron, chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [,, exe, outDir, samplePdf, lockedPdf, mode = 'edit'] = process.argv;
const FIND = process.env.FIND || 'Wrold';
const REPLACE = process.env.REPLACE || 'World';
fs.mkdirSync(outDir, { recursive: true });
const netLog = path.join(outDir, 'net.log');
const launchOpts = {
  env: { ...process.env, BENTO_NET_LOG: netLog, BENTO_TEST_DOWNLOAD_DIR: outDir },
};
let app, browser, child, win;
if (exe === 'dev') {
  launchOpts.args = ['.'];
  app = await electron.launch(launchOpts);
  fs.writeFileSync(path.join(outDir, 'pid'), String(app.process().pid));
  win = await app.firstWindow();
} else {
  // Packaged build: start it ourselves and attach over CDP (test-only port).
  child = spawn(exe, ['--remote-debugging-port=9333'], { env: launchOpts.env, stdio: 'ignore' });
  fs.writeFileSync(path.join(outDir, 'pid'), String(child.pid));
  let ok = false;
  for (let i = 0; i < 60 && !ok; i++) {
    await new Promise(r => setTimeout(r, 500));
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:9333'); ok = true; } catch {}
  }
  if (!ok) throw new Error('could not attach to packaged app');
  for (let i = 0; i < 40 && !win; i++) {
    win = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('bento://'));
    if (!win) await new Promise(r => setTimeout(r, 500));
  }
}
console.log('pid', fs.readFileSync(path.join(outDir, 'pid'), 'utf8'));
const cons = [];
win.on('console', m => cons.push(`${m.type()}: ${m.text().slice(0, 200)}`));
win.on('pageerror', e => cons.push(`PAGEERROR: ${String(e).slice(0, 200)}`));
await win.waitForLoadState('domcontentloaded');
await win.waitForTimeout(1500);
console.log('start url', win.url(), 'title', await win.title());
await win.screenshot({ path: path.join(outDir, 'home.png') });
console.log('crossOriginIsolated', await win.evaluate(() => self.crossOriginIsolated));

async function waitForNewFile(before, ext, ms = 120000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const f = fs.readdirSync(outDir).find(n => !before.has(n) && n.endsWith(ext));
    if (f) { await new Promise(r => setTimeout(r, 1500)); return f; }
    await new Promise(r => setTimeout(r, 500));
  }
  return null;
}
const snapshot = () => new Set(fs.readdirSync(outDir));

// Click an export button and collect the result, whether Electron's
// will-download saved it (dev launch) or Playwright caught it (CDP attach).
async function exportVia(selector, name, ms = 180000) {
  const before = snapshot();
  const viaEvent = win.waitForEvent('download', { timeout: ms })
    .then(async d => { await d.saveAs(path.join(outDir, name)); return `${name} (download event: ${d.suggestedFilename()})`; })
    .catch(() => null);
  await win.click(selector);
  const viaFile = waitForNewFile(before, '.pdf', ms).then(f => {
    if (!f) return null;
    fs.renameSync(path.join(outDir, f), path.join(outDir, name));
    return `${name} (will-download: ${f})`;
  });
  return await Promise.race([viaEvent.then(v => v || viaFile), viaFile.then(v => v || viaEvent)]);
}

if (mode.includes('edit')) {
  await win.goto('bento://app/edit-pdf-text.html');
  await win.setInputFiles('#file-input', samplePdf);
  await win.waitForSelector('canvas#page', { state: 'visible', timeout: 60000 });
  await win.waitForTimeout(3000);
  await win.click('#find');
  await win.fill('#findText', FIND);
  await win.waitForTimeout(800);
  console.log('find status:', await win.textContent('#findStatus'));
  await win.fill('#replText', REPLACE);
  await win.click('#replAll');
  await win.waitForTimeout(2500);
  await win.click('#findDone');
  console.log('edit export:', await exportVia('#save', 'edited.pdf'));
}

async function explore(page, file, name) {
  await win.goto(`bento://app/${page}`);
  await win.waitForTimeout(1500);
  const inputs = await win.$$('input[type=file]');
  await inputs[0].setInputFiles(file);
  await win.waitForTimeout(3000);
  await win.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true });
  const ctrls = await win.evaluate(() => [...document.querySelectorAll('button,input,select')]
    .filter(e => e.offsetParent !== null)
    .map(e => `${e.tagName}#${e.id}|${e.type || ''}|${(e.innerText || e.placeholder || e.title || e.value || '').trim().slice(0, 40)}`));
  console.log(name, 'controls:', JSON.stringify(ctrls));
}
if (mode.includes('explore')) {
  await explore('compress-pdf.html', samplePdf, 'compress');
  await explore('unlock-pdf.html', lockedPdf, 'unlock');
}

if (mode.includes('compress')) {
  await win.goto('bento://app/compress-pdf.html');
  await win.waitForTimeout(1500);
  await (await win.$$('input[type=file]'))[0].setInputFiles(samplePdf);
  await win.waitForTimeout(2500);
  console.log('compress export:', await exportVia(process.env.COMPRESS_BTN || '#process-btn', 'compressed.pdf'));
  await win.screenshot({ path: path.join(outDir, 'compress_done.png'), fullPage: true });
}

if (mode.includes('unlock')) {
  await win.goto('bento://app/unlock-pdf.html');
  await win.waitForTimeout(1500);
  await (await win.$$('input[type=file]'))[0].setInputFiles(lockedPdf);
  await win.waitForTimeout(2500);
  await win.fill(process.env.UNLOCK_PW || '#password-input', process.env.UNLOCK_PASSWORD || 'test123');
  console.log('unlock export:', await exportVia(process.env.UNLOCK_BTN || '#process-btn', 'unlocked.pdf'));
  await win.screenshot({ path: path.join(outDir, 'unlock_done.png'), fullPage: true });
}

if (mode.includes('probe')) {
  // PDFium (PDF editor / redact), PyMuPDF (markdown), Ghostscript (PDF/A), Russian UI.
  await win.goto('bento://app/edit-pdf.html');
  await win.waitForTimeout(1500);
  await (await win.$$('input[type=file]'))[0].setInputFiles(samplePdf);
  await win.waitForTimeout(12000);
  await win.screenshot({ path: path.join(outDir, 'pdf_editor.png') });
  console.log('pdf-editor frames:', win.frames().map(f => f.url().slice(0, 80)).join(' | '));
  for (const [page, name] of [['pdf-to-markdown.html', 'markdown.md'], ['pdf-to-pdfa.html', 'pdfa.pdf']]) {
    await win.goto(`bento://app/${page}`);
    await win.waitForTimeout(1500);
    await (await win.$$('input[type=file]'))[0].setInputFiles(samplePdf);
    await win.waitForTimeout(2500);
    const viaEvent = win.waitForEvent('download', { timeout: 180000 })
      .then(async d => { await d.saveAs(path.join(outDir, name)); return d.suggestedFilename(); }).catch(e => `none (${String(e).slice(0, 60)})`);
    await win.click('#process-btn');
    console.log(page, 'export:', await viaEvent);
    await win.screenshot({ path: path.join(outDir, `${name}.png`) });
  }
  await win.goto('bento://app/ru/');
  await win.waitForTimeout(2500);
  console.log('ru page:', win.url(), '|', (await win.title()).slice(0, 60));
  await win.screenshot({ path: path.join(outDir, 'ru.png') });
}

fs.writeFileSync(path.join(outDir, 'console.log'), cons.join('\n'));
if (app) await app.close(); else { await browser.close().catch(() => {}); child.kill(); }
console.log('done');
