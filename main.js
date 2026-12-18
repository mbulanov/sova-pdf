// Sova PDF: wraps the static BentoPDF build in Electron so files are
// processed locally and the app makes no outside network requests.
// The bento:// scheme and BENTO_* variables are internal names kept from
// the first verified build.
'use strict';

const { app, BrowserWindow, dialog, nativeTheme, protocol, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const { attachSaves } = require('./save');
const { createSkin } = require('./skin');
const { createFontCompleter } = require('./fonts');

const SCHEME = 'bento';
const ORIGIN = `${SCHEME}://app`;

const RES = app.isPackaged ? process.resourcesPath : __dirname;
const SITE_DIR = path.join(RES, 'site');
const VENDOR_DIR = path.join(RES, 'vendor');
const SKIN_DIR = path.join(RES, 'skin');

// CDN hosts whose pinned files ship inside the app (vendor/<host>/<path>).
// Requests to these hosts are answered from disk and never reach the network.
const VENDORED_HOSTS = new Set(['cdn.jsdelivr.net', 'rawcdn.githack.com']);

const NET_LOG = process.env.BENTO_NET_LOG || null;
const TEST_DOWNLOAD_DIR = process.env.BENTO_TEST_DOWNLOAD_DIR || null;
// Tests run with their own profile so they don't touch the user's settings.
if (process.env.BENTO_USER_DATA_DIR) app.setPath('userData', path.resolve(process.env.BENTO_USER_DATA_DIR));

// Window background before the page paints, per theme (Sova paper colours).
const PAPER = { light: '#f6f5f1', dark: '#1c1d1a' };
let skin = null;
let fonts = null;

function logNet(line) {
  if (!NET_LOG) return;
  try { fs.appendFileSync(NET_LOG, `${new Date().toISOString()} ${line}\n`); } catch (_) {}
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
  '.data': 'application/octet-stream',
  '.gz': 'application/gzip',
  '.zip': 'application/zip',
  '.icc': 'application/vnd.iccprofile',
  '.py': 'text/plain; charset=utf-8',
};

// Content-Security-Policy for app pages: only our own origin, blobs and data.
const CSP = [
  "default-src 'self' blob: data:",
  "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' blob: https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob: https://cdn.jsdelivr.net https://rawcdn.githack.com",
  "connect-src 'self' blob: data: https://cdn.jsdelivr.net https://rawcdn.githack.com",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function baseHeaders(contentType) {
  return {
    'Content-Type': contentType,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'credentialless',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  };
}

// Resolve a URL path inside root; returns null if it escapes root or is missing.
function resolveInside(root, urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch (_) { return null; }
  const full = path.normalize(path.join(root, rel));
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  const candidates = [full];
  if (!path.extname(full)) candidates.push(full + '.html');
  candidates.push(path.join(full, 'index.html'));
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c; } catch (_) {}
  }
  return null;
}

function fileResponse(filePath, extraHeaders) {
  const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  const headers = { ...baseHeaders(type), ...(extraHeaders || {}) };
  const stream = fs.createReadStream(filePath);
  return new Response(Readable.toWeb(stream), { status: 200, headers });
}

function notFound(url) {
  logNet(`404 ${url}`);
  return new Response('Not found', { status: 404, headers: baseHeaders('text/plain') });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
  },
]);

// Turn off Chromium background networking where Electron lets us.
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('no-pings');

function isAllowedUrl(url) {
  if (url.startsWith(`${ORIGIN}/`) || url === ORIGIN) return true;
  if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('devtools:') || url.startsWith('chrome-extension:')) return true;
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && VENDORED_HOSTS.has(u.hostname)) return true;
  } catch (_) {}
  return false;
}

function setupSession(ses) {
  // Belt: cancel every request that is not to our own origin or a vendored CDN path.
  ses.webRequest.onBeforeRequest((details, cb) => {
    if (isAllowedUrl(details.url)) return cb({});
    logNet(`BLOCKED ${details.method} ${details.url}`);
    cb({ cancel: true });
  });

  // Braces: answer vendored CDN URLs from disk, everything else on http(s) with 403.
  const handleWeb = async (request) => {
    const u = new URL(request.url);
    if (u.protocol === 'https:' && VENDORED_HOSTS.has(u.hostname)) {
      const f = resolveInside(path.join(VENDOR_DIR, u.hostname), u.pathname);
      if (f) { logNet(`VENDORED ${request.url}`); return fileResponse(f); }
      return notFound(request.url);
    }
    logNet(`REFUSED ${request.method} ${request.url}`);
    return new Response('Offline build: network access is disabled', { status: 403, headers: baseHeaders('text/plain') });
  };
  ses.protocol.handle('https', handleWeb);
  ses.protocol.handle('http', handleWeb);

  ses.protocol.handle(SCHEME, async (request) => {
    const u = new URL(request.url);
    let p = u.pathname;
    if (p.startsWith('/sova-ocr/')) {
      const f = resolveInside(path.join(VENDOR_DIR, 'ocr'), p.slice('/sova-ocr/'.length));
      return f ? fileResponse(f) : notFound(request.url);
    }
    if (p === '/sova-api/fonts/complete' && request.method === 'POST') {
      // The text editor sends a PDF before opening it; the answer is the PDF
      // with its partial fonts completed (empty if nothing changed) and what
      // Sova knows about each font.
      let out;
      try { out = await fonts.complete(Buffer.from(await request.arrayBuffer())); } catch (_) { out = { info: null, bytes: null }; }
      return new Response(out.bytes, {
        status: 200,
        headers: { ...baseHeaders('application/pdf'), 'X-Sova-Fonts': encodeURIComponent(JSON.stringify(out.info)) },
      });
    }
    if (p === '/sova-api/fonts/check' && request.method === 'POST') {
      let found = [];
      try { found = fonts.check(JSON.parse(await request.text())); } catch (_) {}
      return new Response(JSON.stringify(found), { status: 200, headers: baseHeaders('application/json; charset=utf-8') });
    }
    if (p.startsWith('/sova-api/')) {
      const out = skin.api(request, u, applyTheme);
      if (!out) return notFound(request.url);
      return out.text !== undefined
        ? new Response(out.text, { status: 200, headers: baseHeaders(MIME['.txt']) })
        : new Response(JSON.stringify(out.json), { status: 200, headers: baseHeaders('application/json; charset=utf-8') });
    }
    if (p.startsWith('/sova/')) {
      const f = resolveInside(SKIN_DIR, p.slice('/sova'.length));
      return f ? fileResponse(f) : notFound(request.url);
    }
    if (p === '/' || p === '') p = '/index.html';
    const f = resolveInside(SITE_DIR, p);
    if (!f) return notFound(request.url);
    if (f.endsWith('.html')) {
      const html = skin.transformHtml(fs.readFileSync(f, 'utf8'), p);
      return new Response(html, { status: 200, headers: { ...baseHeaders(MIME['.html']), 'Content-Security-Policy': CSP } });
    }
    // BentoPDF's strings with Sova's tool names (skin/bento-strings.json).
    const strings = skin.transformStrings(p, () => fs.readFileSync(f, 'utf8'));
    if (strings !== null) return new Response(strings, { status: 200, headers: baseHeaders(MIME[path.extname(f)]) });
    return fileResponse(f);
  });

  // local-fonts: the text editor lists the installed fonts in Format > Font
  // (skin/early.js leaves out the script fallbacks it would otherwise load).
  const allowed = ['clipboard-sanitized-write', 'fullscreen', 'fileSystem', 'local-fonts'];
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.includes(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.includes(permission));

  ses.setSpellCheckerEnabled(false);

  ses.on('will-download', (_e, item) => {
    if (TEST_DOWNLOAD_DIR) item.setSavePath(path.join(TEST_DOWNLOAD_DIR, item.getFilename()));
    // Otherwise Electron shows the normal "Save as" dialog.
  });
}

// One switch for the whole app: CSS reads data-sova-theme, while the PDF
// editor (EmbedPDF), scrollbars and form controls follow prefers-color-scheme,
// which Electron derives from nativeTheme.themeSource.
function applyTheme(theme) {
  nativeTheme.themeSource = theme;
  for (const w of BrowserWindow.getAllWindows()) w.setBackgroundColor(PAPER[theme]);
}

function createWindow(url) {
  const win = new BrowserWindow({
    width: 1400,
    height: 950,
    title: 'Sova PDF',
    backgroundColor: PAPER[skin.theme],
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      webSecurity: true,
    },
  });
  attachSaves(win, skin, app.isPackaged && TEST_DOWNLOAD_DIR);
  // Page titles come from BentoPDF ("Compress PDF - BentoPDF", set again by its scripts).
  win.on('page-title-updated', (e, title) => {
    e.preventDefault();
    win.setTitle(title.replace(/Bento ?PDF/g, 'Sova PDF'));
  });
  win.webContents.on('will-navigate', (e, target) => {
    if (!target.startsWith(`${ORIGIN}/`)) { logNet(`NAV-DENIED ${target}`); e.preventDefault(); }
  });
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith(`${ORIGIN}/`) || target.startsWith(`blob:${ORIGIN}/`)) return { action: 'allow' };
    logNet(`POPUP-DENIED ${target}`);
    return { action: 'deny' };
  });
  // BentoPDF's editors keep the page from unloading while an edit is not
  // downloaded (beforeunload). A browser would ask "Leave site?"; Electron
  // silently cancels instead, so closing the window or quitting did nothing.
  // Ask in Sova's words: leaving goes ahead, staying keeps the edit.
  win.webContents.on('will-prevent-unload', (e) => {
    let urlPath = '/';
    try { urlPath = new URL(win.webContents.getURL()).pathname; } catch {}
    const t = skin.textFor(urlPath);
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: [t.unsavedLeave, t.unsavedStay],
      defaultId: 1,
      cancelId: 1,
      message: t.unsavedTitle,
      detail: t.unsavedDetail,
    });
    if (choice === 0) e.preventDefault(); // ignore beforeunload: close or navigate
  });
  win.loadURL(url || `${ORIGIN}/index.html`);
  return win;
}

app.whenReady().then(() => {
  skin = createSkin({
    skinDir: SKIN_DIR,
    siteDir: SITE_DIR,
    userDataDir: app.getPath('userData'),
    version: app.getVersion(),
    // Packaged: next to site/ in Resources; from source: the repository files.
    legalFiles: {
      NOTICE: [path.join(RES, 'NOTICE.txt'), path.join(RES, 'build', 'NOTICE.txt')],
      LICENSE: [path.join(RES, 'LICENSE')],
    },
  });
  fonts = createFontCompleter({ siteDir: SITE_DIR });
  applyTheme(skin.theme);
  setupSession(session.defaultSession);
  createWindow(process.env.BENTO_START_URL);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { app.quit(); });

