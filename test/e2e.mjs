// Drives the app (dev or packaged) through the Sova skin and the edit-text,
// compress, unlock and redact flows.
// Usage: node test/e2e.mjs <exe|dev> <outDir (new or empty)> <sample.pdf> <locked.pdf> [modes]
// Modes (combine with commas): skin, edit, fonts, editor, ocr, compress, unlock, redact,
// unload (dev only), explore, probe. Default: edit. fonts opens fonts.pdf from
// the folder of sample.pdf.
// The app runs with its own profile in <outDir>/userdata (BENTO_USER_DATA_DIR).
// Env: FIND / REPLACE (default Wrold / World), UNLOCK_PASSWORD (default test123),
// COMPRESS_BTN, UNLOCK_PW, UNLOCK_BTN (CSS selectors, for UI changes in BentoPDF),
// WINDOW_SIZE (dev only, e.g. 1008x919, to test a small screen).
// Then check results: uv run --with pymupdf==1.26.5 python test/check_outputs.py <outDir>
// Fails if an export produces no file or the network log has anything but
// VENDORED lines (or nothing after edit, which loads a bundled font); lists
// the files the modes must produce in expected-outputs.json.
import { _electron as electron, chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [,, exe, outDir, samplePdf, lockedPdf, modeArg = 'edit'] = process.argv;
const FIND = process.env.FIND || 'Wrold';
const REPLACE = process.env.REPLACE || 'World';
const MODES = ['skin', 'edit', 'fonts', 'editor', 'ocr', 'compress', 'unlock', 'redact', 'unload', 'explore', 'probe'];
const modes = new Set(modeArg.split(',').map(m => m.trim()).filter(Boolean));
const unknown = [...modes].filter(m => !MODES.includes(m));
if (unknown.length || !modes.size) {
  console.error(`${modes.size ? `unknown mode: ${unknown.join(', ')}` : 'no mode given'} (modes: ${MODES.join(', ')})`);
  process.exit(2);
}
// Outputs and the network log of an earlier run must not pass for this one.
if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) {
  console.error(`${outDir} is not empty; give the test a new folder`);
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });
const netLog = path.join(outDir, 'net.log');
const OUTPUTS = { edit: 'edited.pdf', fonts: 'fonts-edited.pdf', editor: 'formatted.pdf', ocr: 'searchable.pdf', compress: 'compressed.pdf', unlock: 'unlocked.pdf', redact: 'redacted.pdf' };
fs.writeFileSync(path.join(outDir, 'expected-outputs.json'),
  JSON.stringify([...modes].filter(m => OUTPUTS[m]).map(m => OUTPUTS[m])));
const sovaStrings = JSON.parse(fs.readFileSync(new URL('../skin/i18n.json', import.meta.url), 'utf8'));
// Sova's names for BentoPDF's two editors (merged into BentoPDF's strings by skin.js).
const bentoStrings = JSON.parse(fs.readFileSync(new URL('../skin/bento-strings.json', import.meta.url), 'utf8'));
const embedRu = JSON.parse(fs.readFileSync(new URL('../skin/embedpdf-ru.json', import.meta.url), 'utf8'));
const appVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const launchOpts = {
  env: { ...process.env, BENTO_NET_LOG: netLog, BENTO_TEST_DOWNLOAD_DIR: outDir, BENTO_USER_DATA_DIR: path.join(outDir, 'userdata') },
};
let app, browser, child, win;
if (exe === 'dev') {
  launchOpts.args = ['.'];
  app = await electron.launch(launchOpts);
  fs.writeFileSync(path.join(outDir, 'pid'), String(app.process().pid));
  win = await app.firstWindow();
  await app.evaluate(({dialog}, dir) => {
    globalThis.saveCount = 0;
    dialog.showSaveDialog = async (_win, options) => {
      globalThis.saveCount++;
      return globalThis.saveReplies?.shift() || { filePath: dir + '/' + options.defaultPath.split('/').pop() };
    };
  }, path.resolve(outDir));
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
if (process.env.WINDOW_SIZE) {
  // e.g. WINDOW_SIZE=1008x919, the window GitHub's 1024x768 Windows runner gets.
  if (!app) throw new Error('WINDOW_SIZE works with dev only');
  const size = process.env.WINDOW_SIZE.split('x').map(Number);
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size);
}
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

// Editor IPC writes directly to disk. Never register a browser download
// listener here: it would pick up the next tool's export instead.
async function saveEditor(name) {
  await win.click('#save');
  await win.waitForFunction(saved => document.querySelector('#toast').textContent.startsWith(saved),
    sovaStrings.en.saved, { timeout: 30000 });
  const file = await win.textContent('#docName');
  fs.renameSync(path.join(outDir, file), path.join(outDir, name));
  return name + ' (editor: ' + file + ')';
}

// Playwright owns downloads over CDP. With a dev launch, Electron writes
// them to BENTO_TEST_DOWNLOAD_DIR. Only wait for the active transport.
async function exportVia(trigger, name, ms = 180000) {
  const before = snapshot();
  const download = app ? null : win.waitForEvent('download', { timeout: ms });
  if (typeof trigger === 'string') await win.click(trigger); else await trigger();
  if (download) {
    const d = await download;
    await d.saveAs(path.join(outDir, name));
    return `${name} (download event: ${d.suggestedFilename()})`;
  }
  const file = await waitForNewFile(before, '.pdf', ms);
  if (!file) throw new Error(`${name}: the export produced no file`);
  fs.renameSync(path.join(outDir, file), path.join(outDir, name));
  return `${name} (will-download: ${file})`;
}

function check(ok, what) {
  if (!ok) throw new Error(`check failed: ${what}`);
  console.log('ok', what);
}

if (modes.has('skin')) {
  // Sova home over BentoPDF's catalog, search, settings, theme and language.
  // Also guards the BentoPDF hooks the skin relies on (see skin/sova.js).
  // On a fresh profile BentoPDF follows the system language; this flow is English.
  await win.evaluate(() => localStorage.setItem('bentopdf-language', 'en'));
  await win.goto('bento://app/index.html');
  await win.waitForSelector('.sova-home .category-header', { timeout: 20000 });
  for (const sel of ['#tool-grid', '#search-bar', '#open-shortcuts-btn', '#shortcuts-modal', '#search-results',
    '.category-group.is-cat-popular-tools', '.tool-card[href]', 'nav[data-simple-nav]', 'footer[data-simple-footer]']) {
    check(await win.$(sel), `BentoPDF hook ${sel}`);
  }
  check(await win.isVisible('#sova-header .sova-word'), 'Sova header');
  check(!(await win.isVisible('nav[data-simple-nav]')) && !(await win.isVisible('footer[data-simple-footer]')), 'BentoPDF nav and footer hidden');
  check((await win.title()).startsWith('Sova PDF') && !(await win.title()).includes('Bento'), `title "${await win.title()}"`);
  check(await win.locator('.sova-card').count() === 2, 'two quick cards');
  check((await win.getAttribute('.sova-card.is-edit', 'href')) === '/edit-pdf-text.html', 'Edit PDF card opens the text and image editor');
  // The two editors under Sova's names (BentoPDF: "Edit PDF Text", "PDF Editor").
  const toolNames = async lang => {
    const name = slug => win.textContent(`.is-cat-popular-tools a[href$="/${slug}.html"] h3`).then(s => s.trim());
    const want = bentoStrings[lang].tools;
    const unlock = win.locator('a.tool-card[href$="/unlock-pdf.html"] h3').first();
    check((await unlock.textContent()).trim() === want.unlockPdf.name, lang + ' home: known password');
    const got = [await name('edit-pdf-text'), await name('edit-pdf')];
    check(got[0] === want.editPdfText.name && got[1] === want.pdfEditor.name, `${lang} home: editors named ${got.join(' / ')}`);
  };
  await toolNames('en');
  const popular = win.locator('.is-cat-popular-tools .tool-card:visible');
  check(await popular.count() === 12, `12 popular tools (${await popular.count()})`);
  check(await win.locator('.is-cat-popular-tools .tool-card:visible > svg').count() === 12, 'design glyphs on popular tools');
  check(await win.locator('.sova-home .category-group').count() >= 7, 'all BentoPDF categories');
  check(!(await win.evaluate(() => document.body.innerText.includes('BentoPDF'))), 'no BentoPDF name on the home screen');
  await win.screenshot({ path: path.join(outDir, 'skin_home.png') });

  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K');
  check(await win.evaluate(() => document.activeElement?.id === 'search-bar'), 'Cmd/Ctrl+K focuses search');
  await win.keyboard.type('compress');
  await win.waitForTimeout(300);
  check(/\(\d+\)/.test(await win.textContent('.sova-results')) && !(await win.isVisible('.sova-quick')), 'search results replace the quick cards');
  check((await win.getAttribute('#search-results .tool-card', 'href')).endsWith('compress-pdf.html'), 'best match first');
  await win.keyboard.press('Enter');
  await win.waitForURL(/compress-pdf\.html$/, { timeout: 10000 });
  check(await win.isVisible('#sova-header') && !(await win.isVisible('body > section')), 'tool page: Sova header, no web-site sections');
  // BentoPDF's Full Width Mode: off by default in Sova (centred column), on spans the window.
  const cardWidth = () => win.evaluate(() => document.getElementById('tool-uploader').getBoundingClientRect().width);
  const column = await win.evaluate(() => Math.min(1060, innerWidth * 0.9));
  check(await win.evaluate(() => localStorage.getItem('fullWidthMode')) === 'false' && await cardWidth() <= column + 1,
    `Full Width Mode off by default: tool card in the centred column (${await cardWidth()} px)`);
  await win.evaluate(() => localStorage.setItem('fullWidthMode', 'true'));
  await win.reload();
  await win.waitForSelector('#tool-uploader');
  await win.waitForTimeout(500);
  check(await cardWidth() > column + 40, `Full Width Mode on: tool card spans the window (${await cardWidth()} px)`);
  await win.evaluate(() => localStorage.setItem('fullWidthMode', 'false'));
  await win.reload();
  await win.waitForSelector('#sova-header');

  await win.click('#sova-gear');
  await win.click('#sova-pop button[data-value=dark]');
  await win.waitForTimeout(300);
  await win.reload();
  await win.waitForSelector('#sova-header');
  check(await win.getAttribute('html', 'data-sova-theme') === 'dark', 'dark theme persists across reload');
  await win.screenshot({ path: path.join(outDir, 'skin_dark.png') });
  await win.click('#sova-gear');
  await win.click('#sova-pop button[data-value=light]');
  check(await win.locator('#sova-lang option').count() >= 24, 'language list has every BentoPDF language');
  await win.selectOption('#sova-lang', 'ru');
  await win.waitForURL(/\/ru\/compress-pdf\.html$/, { timeout: 10000 });
  await win.goto('bento://app/ru/');
  await win.waitForSelector('.sova-home h1');
  check(await win.textContent('.sova-home h1') === 'Инструменты PDF', 'Russian home');
  await toolNames('ru');
  await win.goto('bento://app/ru/edit-pdf-text.html');
  check((await win.textContent('h1')).trim() === bentoStrings.ru.tools.editPdfText.name, 'ru: text editor page title');
  await win.goto('bento://app/ru/');
  await win.waitForSelector('.sova-home h1');
  await win.click('#sova-gear');
  await win.click('#sova-open-about');
  check(/AGPL|Affero/.test(await win.textContent('.sova-about')), 'About dialog with licence');
  const sourceUrl = `https://github.com/mbulanov/sova-pdf/releases/tag/v${appVersion}`;
  check((await win.textContent('.sova-about .sova-source')).includes(sourceUrl), `About: source link ${sourceUrl}`);
  const legalHas = text => win.waitForFunction(x => document.querySelector('.sova-legal')?.textContent.includes(x), text, { timeout: 5000 })
    .then(() => true, () => false);
  check(await legalHas('Sova PDF is BentoPDF'), 'About: NOTICE text loaded');
  await win.click('.sova-about .sova-tabs button:nth-child(2)');
  check(await legalHas('GNU AFFERO GENERAL PUBLIC LICENSE'), 'About: LICENSE text loaded');
  await win.keyboard.press('Escape');
  // A language without Sova strings keeps BentoPDF's translated texts.
  await win.click('#sova-gear');
  await win.selectOption('#sova-lang', 'de');
  await win.waitForURL(/\/de\/$/, { timeout: 10000 });
  await win.waitForSelector('.sova-home .is-cat-popular-tools .tool-card');
  const deText = (await win.textContent('.is-cat-popular-tools a[href$="/compress-pdf.html"] p')).trim();
  check(deText && deText !== sovaStrings.en['tool.compress-pdf'], `German home keeps BentoPDF's own tool text ("${deText}")`);
  await win.click('#sova-gear');
  check(await win.inputValue('#sova-lang') === 'de', 'German shown as the current language');
  // Arabic and Persian pages run right to left; Sova's English chrome stays
  // left to right, and nothing may stick out of the window.
  await win.selectOption('#sova-lang', 'ar');
  await win.waitForURL(/\/ar\/$/, { timeout: 10000 });
  await win.waitForSelector('.sova-home .is-cat-popular-tools .tool-card');
  await win.click('#sova-gear');
  const rtl = await win.evaluate(() => {
    const box = node => node.getBoundingClientRect();
    const textBox = node => { const r = document.createRange(); r.selectNodeContents(node); return r.getBoundingClientRect(); };
    const pop = box(document.getElementById('sova-pop'));
    const word = document.querySelector('.sova-word');
    const card = document.querySelector('.sova-card.is-compress');
    const title = textBox(card.querySelector('b').firstChild), art = box(card.querySelector('.sova-art'));
    return {
      dir: document.documentElement.dir, width: innerWidth, pop: [Math.round(pop.left), Math.round(pop.right)],
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      owlFirst: box(word.querySelector('svg')).right <= textBox(word.lastChild).left,
      artClear: title.right <= art.left || title.left >= art.right,
    };
  });
  check(rtl.dir === 'rtl' && rtl.pop[0] >= 0 && rtl.pop[1] <= rtl.width,
    `Arabic: settings popover inside the window (${rtl.pop.join('-')} of ${rtl.width} px)`);
  check(rtl.sideways <= 0, `Arabic: no sideways scrolling (${rtl.sideways} px)`);
  check(rtl.owlFirst && rtl.artClear, 'Arabic: owl before the name, quick card title clear of its picture');
  await win.selectOption('#sova-lang', 'en');
  await win.waitForURL(/app\/(index\.html)?$/, { timeout: 10000 });
  check(await win.getAttribute('html', 'data-sova-theme') === 'light', 'back to light, English');
}

if (modes.has('edit')) {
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
  console.log('edit export:', await saveEditor('edited.pdf'));
}

if (modes.has('fonts')) {
  // Letters missing from a PDF's partial fonts (fonts.js, skin/fonts.js).
  // fonts.pdf has capital letters only: line 1 in a Liberation Sans subset
  // the app completes from its bundled font, line 2 in a subset of a font
  // that exists nowhere.
  const en = sovaStrings.en;
  await win.goto('bento://app/edit-pdf-text.html');
  await win.setInputFiles('#file-input', path.join(path.dirname(samplePdf), 'fonts.pdf'));
  await win.waitForSelector('canvas#page', { state: 'visible', timeout: 60000 });
  await win.waitForTimeout(2500);
  check(await win.getAttribute('html', 'data-sova-fonts') === 'Liberation Sans: completed; Sova Test Sans: missing',
    'fonts: Liberation Sans completed on open, the unknown font reported missing');
  // Clicks the right half of a line's last letter (text at 22 pt from x = 72 pt).
  const atLineEnd = async (x, y) => {
    const box = await win.locator('canvas#page').boundingBox();
    const k = box.width / 595;
    await win.mouse.click(box.x + x * k, box.y + y * k);
    await win.waitForTimeout(700);
  };
  const line = () => win.evaluate(() => document.querySelector('.editor [contenteditable="true"]')?.textContent ?? null);
  const hint = win.locator('.sova-glyph-hint');
  await atLineEnd(229, 93);
  await win.keyboard.type('e');
  await win.waitForTimeout(800);
  check(await line() === 'HELLO WROLDe' && await hint.count() === 0, 'fonts: "e" typed into the completed font, no hint');
  // BentoPDF lists the installed fonts after the first click (local-fonts
  // permission); skin/early.js leaves out only the script fallbacks.
  const families = await win.evaluate(() => [...document.getElementById('fFamily').options].map(o => o.value));
  check(families.length > 10 && !families.includes('Geeza Pro'), `fonts: Format > Font lists ${families.length} fonts, without the fallbacks`);
  await win.keyboard.press('Escape');
  await win.waitForTimeout(500);
  await atLineEnd(218, 153);
  await win.keyboard.type('e');
  await win.waitForTimeout(800);
  await win.screenshot({ path: path.join(outDir, 'fonts_hint.png') });
  const hintText = await hint.innerText().catch(() => '');
  check(await hint.getAttribute('data-variant').catch(() => null) === 'install'
    && hintText.startsWith(en.glyphTitleOne.replace('{letters}', '“e”'))
    && hintText.includes(en.glyphInstall.replace('{font}', 'Sova Test Sans').replace('{box}', en.glyphBoxOne)),
    'fonts: "e" typed into the unknown font: hint to install Sova Test Sans');
  await hint.getByRole('button', { name: en.glyphRemoveOne }).click();
  await win.waitForTimeout(800);
  check(await line() === 'SECOND LINE' && await hint.count() === 0, 'fonts: Remove the box deletes the "e", the line stays in editing');
  await win.keyboard.press('Escape');
  await win.waitForTimeout(500);
  await win.click('#find');
  await win.fill('#findText', 'SECOND');
  await win.fill('#replText', 'Second');
  await win.click('#replAll');
  const confirm = win.locator('dialog.sova-confirm');
  await confirm.waitFor({ timeout: 5000 }).catch(() => {});
  check(await confirm.locator('h3').innerText().catch(() => '')
    === en.replTitleMany.replace('{font}', 'Sova Test Sans').replace('{letters}', '“e”, “c”, “o”, “n”, “d”'),
    'fonts: Find & Replace names the letters the font lacks');
  await confirm.getByRole('button', { name: en.replCancel }).click();
  await win.waitForTimeout(1000);
  check(await confirm.count() === 0, 'fonts: Cancel closes the question');
  await win.click('#replAll');
  await confirm.waitFor({ timeout: 5000 }).catch(() => {});
  await confirm.getByRole('button', { name: en.replAnyway }).click();
  await win.waitForTimeout(2000);
  await win.click('#findDone');
  console.log('fonts export:', await saveEditor('fonts-edited.pdf'));
  // Opening the file again (after installing a font) through the editor's own
  // Open completes it again; the same file can be picked twice.
  await win.evaluate(() => document.documentElement.removeAttribute('data-sova-fonts'));
  await win.setInputFiles('#file', path.join(path.dirname(samplePdf), 'fonts.pdf'));
  await win.waitForTimeout(3000);
  check(await win.getAttribute('html', 'data-sova-fonts') === 'Liberation Sans: completed; Sova Test Sans: missing'
    && await win.evaluate(() => document.getElementById('file').value === ''),
    'fonts: Open in the editor completes the file again and lets the same file be picked again');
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
if (modes.has('explore')) {
  await explore('compress-pdf.html', samplePdf, 'compress');
  await explore('unlock-pdf.html', lockedPdf, 'unlock');
}

if (modes.has('editor')) {
  await win.goto('bento://app/edit-pdf-text.html');
  await win.setInputFiles('#file-input', samplePdf);
  const page = i => win.waitForSelector(`.sova-flow [data-index="${i}"] #page`, {timeout: 8000});
  await page(0);
  await win.waitForTimeout(1600);
  const select = async () => {
    const b = await win.locator('#page').boundingBox();
    await win.mouse.click(b.x + 110 * b.width / 595, b.y + 86 * b.width / 595);
    await win.locator('.editor [contenteditable=true]').evaluate(el => {
      el.focus();
      getSelection().selectAllChildren(el);
    });
    await win.waitForTimeout(150);
  };
  const save = async (action, expected = 'saved') => {
    await win.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await action();
    await win.waitForFunction(text => document.querySelector('#toast').textContent.startsWith(text),
      sovaStrings.en[expected], { timeout: 12000 });
    check(await win.isVisible('#page') && !await win.isVisible('#alert-ok'), 'editor remains open: ' + expected);
    check(await win.locator('#save').evaluate(el => el.classList.contains('dirty')) === (expected !== 'saved'), 'unsaved flag after ' + expected);
  };
  const shortcut = () => win.keyboard.press('ControlOrMeta+s');
  if (app) await app.evaluate(() => { globalThis.saveCount = 0; });
  await select();
  await win.selectOption('#fFamily', 'Arial');
  await win.waitForTimeout(650);
  if (app) {
    await app.evaluate((_e, original) => {
      globalThis.saveReplies = [{ canceled: true }, { filePath: original }, { filePath: original + '/invalid.pdf' }];
    }, path.resolve(samplePdf));
    for (const result of ['saveCancel', 'originalFile', 'saveError']) await save(() => win.click('#save'), result);
  }
  await save(shortcut);
  const first = path.join(outDir, await win.textContent('#docName'));
  const regular = fs.readFileSync(first);
  await select();
  await win.locator('[data-t=italic]').first().click();
  await save(() => win.click('#save'));
  check(!regular.equals(fs.readFileSync(first)), 'Save updated the same copy');
  fs.writeFileSync(path.join(outDir, 'regular.pdf'), regular);
  fs.copyFileSync(first, path.join(outDir, 'italic.pdf'));
  await select();
  await win.selectOption('#fMarkerStyle', 'a');
  await win.click('[data-l=number]');
  await win.keyboard.press('Enter');
  await win.keyboard.insertText('Last item');
  const block = await win.locator('.editor [contenteditable=true]').innerText();
  check(block.includes('a. Sova') && block.includes('c. This') && block.includes('e. Last item'), 'letter list and Enter in one block: ' + block);
  await win.keyboard.press('PageDown');
  await page(1);
  await win.keyboard.press('PageUp');
  await page(0);
  await win.mouse.move(360, 500);
  await win.mouse.wheel(0, 1500);
  await page(1);
  await win.mouse.wheel(0, -2000);
  await page(0);
  const toggle = win.locator('button[aria-label="Page thumbnails"]');
  if (!await win.isVisible('.sova-thumbs')) await toggle.click();
  await win.click('.sova-thumbs button[data-index="1"]');
  await page(1);
  await win.fill('#pageInput', '1');
  await win.press('#pageInput', 'Enter');
  await page(0);
  await win.screenshot({path: path.join(outDir, 'editor.png')});
  if (app) await app.evaluate((_e, filePath) => { globalThis.saveReplies = [{ filePath }]; }, path.resolve(outDir, 'formatted.pdf'));
  await save(() => win.click('#sova-save-as'));
  if (app) {
    check(await app.evaluate(() => globalThis.saveCount === 5), 'save again skips the dialog and Save As prompts');
    check(fs.readFileSync(first).equals(fs.readFileSync(path.join(outDir, 'italic.pdf'))), 'Save As preserves the previous copy');
  } else fs.renameSync(first, path.join(outDir, 'formatted.pdf'));

  if (app) {
    // Use a disposable copy, so a regression never overwrites the fixture.
    const original = path.resolve(outDir, 'protected.pdf');
    fs.copyFileSync(lockedPdf, original);
    await win.goto('bento://app/edit-pdf-text.html');
    await win.evaluate(async () => {
      // Hold the real Noto request until the save shortcut has been pressed.
      await new Promise((resolve, reject) => {
        const db = indexedDB.deleteDatabase('bentopdf-fonts');
        db.onsuccess = resolve;
        db.onerror = reject;
      });
      const fetch = window.fetch;
      window.fetch = async (...args) => {
        if (String(args[0]).includes('NotoSans-Regular.ttf'))
          await new Promise(resolve => { window.releaseFont = resolve; });
        return fetch(...args);
      };
    });
    await win.setInputFiles('#file-input', original);
    await win.fill('#password-modal-input', 'test123');
    await win.click('#password-modal-submit');
    await page(0);
    await win.waitForFunction(() => !!window.releaseFont, null, {timeout: 5000});
    await select();
    await win.selectOption('#fMarkerStyle', 'a');
    await win.keyboard.insertText('3. First');
    await win.keyboard.press('Enter');
    await win.keyboard.insertText('Second');
    const continued = await win.locator('.editor [contenteditable=true]').innerText();
    check(continued.includes('3. First') && continued.includes('4. Second'), 'Enter follows the actual marker: ' + continued);
    await app.evaluate((_e, filePath) => {
      globalThis.saveCount = 0;
      globalThis.saveReplies = [{ filePath }];
    }, original);
    await win.keyboard.insertText(' Я');
    await save(async () => {
      await shortcut();
      await win.waitForTimeout(500);
      check(await app.evaluate(() => globalThis.saveCount === 0), 'shortcut waits for pending fallback font');
      await win.evaluate(() => window.releaseFont());
    }, 'originalFile');
    check(fs.readFileSync(original).equals(fs.readFileSync(lockedPdf)), 'encrypted original intact');
    await save(() => win.keyboard.press('ControlOrMeta+Shift+s'));
  }
}

if (modes.has('ocr')) {
  await win.goto('bento://app/ru/ocr-pdf.html');
  await win.setInputFiles('#file-input', path.join(path.dirname(samplePdf), 'scan.pdf'));
  await win.waitForSelector('#lang-list label');
  for (const query of ['рус', 'Russian']) {
    await win.fill('#lang-search', query);
    const names = await win.locator('#lang-list label:visible').allTextContents();
    check(names.length === 1 && names[0].includes('Русский'), 'OCR language search: ' + query);
  }
  await win.fill('#lang-search', '');
  for (const code of ['rus', 'eng']) await win.check('input.lang-checkbox[value=' + code + ']');
  await win.click('#process-btn');
  await win.waitForSelector('#ocr-results:visible,#alert-ok:visible', {timeout: 60000});
  check((await win.inputValue('#ocr-text-output')).includes('Проверка текста'), 'OCR recognized Russian');
  console.log('OCR export:', await exportVia('#download-searchable-pdf', 'searchable.pdf'));
}

if (modes.has('compress')) {
  await win.goto('bento://app/compress-pdf.html');
  await win.waitForTimeout(1500);
  await (await win.$$('input[type=file]'))[0].setInputFiles(samplePdf);
  await win.waitForTimeout(2500);
  console.log('compress export:', await exportVia(process.env.COMPRESS_BTN || '#process-btn', 'compressed.pdf'));
  await win.screenshot({ path: path.join(outDir, 'compress_done.png'), fullPage: true });
}

if (modes.has('unlock')) {
  await win.goto('bento://app/unlock-pdf.html');
  await win.waitForTimeout(1500);
  await (await win.$$('input[type=file]'))[0].setInputFiles(lockedPdf);
  await win.waitForTimeout(2500);
  await win.fill(process.env.UNLOCK_PW || '#password-input', process.env.UNLOCK_PASSWORD || 'test123');
  console.log('unlock export:', await exportVia(process.env.UNLOCK_BTN || '#process-btn', 'unlocked.pdf'));
  await win.screenshot({ path: path.join(outDir, 'unlock_done.png'), fullPage: true });
}

if (modes.has('redact')) {
  // PDF editor (EmbedPDF): mark the line "Invoice number 0001, total 100.00"
  // on page 1 with the Redact tool, then "Download Edited PDF" -> "Apply and download".
  await win.goto('bento://app/edit-pdf.html');
  await win.waitForTimeout(1500);
  await win.setInputFiles('#file-input', samplePdf);
  await win.waitForSelector('[data-page-index="0"]', { timeout: 60000 });
  await win.waitForTimeout(4000);
  const redactTab = win.locator('[data-epdf-i="redact-mode"] button');
  if (await redactTab.isVisible()) {
    await redactTab.click();
  } else {
    // Narrow windows (about 1000 px, e.g. a 1024x768 screen) move the last
    // modes into the "more" button at the end of the tab bar.
    await win.locator('[data-epdf-i="mode-tabs"] button:visible').last().click();
    await win.getByRole('menuitem', { name: 'Redact', exact: true }).click();
    console.log('redact mode: from the more menu');
  }
  await win.waitForTimeout(800);
  await win.click('button[aria-label="Redact"]'); // the Redact tool
  await win.waitForTimeout(800);
  const page1 = win.locator('[data-page-index="0"]');
  await page1.scrollIntoViewIfNeeded();
  const box = await page1.boundingBox();
  const k = box.width / 595; // fixture pages are 595 x 842 pt; the line's baseline is at 134 pt from the top
  const [x1, y1, x2, y2] = [box.x + 66 * k, box.y + 119 * k, box.x + 330 * k, box.y + 139 * k];
  await win.mouse.move(x1, y1);
  await win.mouse.down();
  await win.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 5 });
  await win.mouse.move(x2, y2, { steps: 5 });
  await win.mouse.up();
  await win.waitForTimeout(1000);
  await win.screenshot({ path: path.join(outDir, 'redact_marked.png') });
  console.log('redact export:', await exportVia(async () => {
    await win.click('#download-edited-pdf');
    const dialog = win.getByRole('dialog');
    await dialog.waitFor({ timeout: 10000 });
    console.log('redact dialog:', (await dialog.innerText()).split('\n')[0]);
    await dialog.getByRole('button', { name: 'Apply and download' }).click();
  }, 'redacted.pdf'));
  await win.screenshot({ path: path.join(outDir, 'redact_done.png') });

  // Russian page: the editor's own name and EmbedPDF's viewer in Russian
  // (skin/embedpdf-ru.json, registered by skin/sova.js).
  await win.goto('bento://app/ru/edit-pdf.html');
  await win.waitForTimeout(1500);
  check((await win.textContent('h1')).trim() === bentoStrings.ru.tools.pdfEditor.name, 'redact: Russian page title');
  await win.setInputFiles('#file-input', samplePdf);
  await win.waitForSelector('[data-page-index="0"]', { timeout: 60000 });
  await win.waitForTimeout(3000);
  const tabs = (await win.locator('[data-epdf-i="mode-tabs"] button:visible').allInnerTexts()).map(s => s.trim()).filter(Boolean);
  const ruModes = Object.values(embedRu.mode);
  check(tabs.length >= 2 && tabs.includes(embedRu.mode.view) && tabs.every(s => ruModes.includes(s)),
    `redact: Russian mode tabs (${tabs.join(', ')})`);
  await win.screenshot({ path: path.join(outDir, 'redact_ru.png') });
}

if (modes.has('probe')) {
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

if (modes.has('unload')) {
  // An edit that is not downloaded makes BentoPDF block unloading
  // (beforeunload). Electron cancels silently, so main.js must ask instead
  // (will-prevent-unload). Dev only: the test answers the dialog in the main
  // process, where it records what the dialog would show.
  if (!app) throw new Error('unload mode works with dev only');
  await app.evaluate(({ dialog }) => {
    globalThis.sovaDialogs = [];
    dialog.showMessageBoxSync = (_w, o) => { globalThis.sovaDialogs.push(o); return globalThis.sovaAnswer; };
  });
  const answer = n => app.evaluate((_e, a) => { globalThis.sovaAnswer = a; }, n);
  const dialogs = () => app.evaluate(() => globalThis.sovaDialogs);
  const dirtyEdit = async prefix => {
    await win.goto(`bento://app/${prefix}edit-pdf-text.html`);
    await win.setInputFiles('#file-input', samplePdf);
    await win.waitForSelector('canvas#page', { state: 'visible', timeout: 60000 });
    await win.waitForTimeout(3000);
    await win.click('#find');
    await win.fill('#findText', FIND);
    await win.fill('#replText', REPLACE);
    await win.click('#replAll');
    await win.waitForTimeout(2500);
    await win.click('#findDone');
  };
  // Navigations a dialog may cancel go through location.href: Playwright's
  // goto would wait for a navigation that never happens.
  const leaveTo = async url => { await win.evaluate(u => { location.href = u; }, url).catch(() => {}); await win.waitForTimeout(2000); };

  await dirtyEdit('');
  await answer(1);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await win.waitForTimeout(2000);
  let d = await dialogs();
  check(d.length === 1 && !win.isClosed(), 'unload: closing after an edit asks; Stay keeps the window');
  check(d[0].message === sovaStrings.en.unsavedTitle && d[0].buttons.join('|') === `${sovaStrings.en.unsavedLeave}|${sovaStrings.en.unsavedStay}`,
    'unload: English dialog text');
  await answer(0);
  await dirtyEdit('ru/');
  d = await dialogs();
  check(d.length === 2 && win.url().endsWith('/ru/edit-pdf-text.html'), 'unload: Leave goes on to the next page');
  await answer(1);
  await leaveTo('bento://app/ru/index.html');
  d = await dialogs();
  check(d.length === 3 && d[2].message === sovaStrings.ru.unsavedTitle && win.url().endsWith('/ru/edit-pdf-text.html'),
    'unload: Russian dialog; Stay keeps the editor');
  await win.evaluate(() => document.querySelector('#save').click());
  await win.waitForTimeout(5000);
  await leaveTo('bento://app/ru/index.html');
  d = await dialogs();
  check(d.length === 3 && win.url().endsWith('/ru/index.html'), 'unload: after the download, leaving asks nothing');
}

fs.writeFileSync(path.join(outDir, 'console.log'), cons.join('\n'));
if (app) await app.close(); else { await browser.close().catch(() => {}); child.kill(); }
// The app may only load the libraries it bundles (logged as VENDORED).
const netLines = fs.existsSync(netLog) ? fs.readFileSync(netLog, 'utf8').split('\n').filter(line => line.trim()) : [];
const unexpected = netLines.filter(line => !/ VENDORED /.test(line));
if (unexpected.length) {
  console.error(`network log has ${unexpected.length} unexpected entr${unexpected.length === 1 ? 'y' : 'ies'}:\n${unexpected.join('\n')}`);
  process.exit(1);
}
// Edit PDF Text loads a bundled Noto font, so an empty log there means the
// logging itself is broken and the check above proved nothing.
if (modes.has('edit') && !netLines.some(line => / VENDORED .*NotoSans/.test(line))) {
  console.error('network log: no entry for the bundled font that edit loads; is BENTO_NET_LOG working?');
  process.exit(1);
}
console.log('network log: only bundled libraries');
console.log('done');
