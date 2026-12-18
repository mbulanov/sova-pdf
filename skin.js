// Sova PDF skin layer (server side): the app's own look on top of the
// unmodified BentoPDF build. Every HTML page from site/ gets the Sova
// stylesheet, script, header and current theme; files under /sova/ come
// from skin/. Nothing in site/ is changed on disk.
'use strict';

const path = require('path');
const fs = require('fs');
const { patchEditor, patchEditorPage } = require('./editor-patch');

const THEMES = ['light', 'dark'];

function createSkin({ skinDir, siteDir, userDataDir, legalFiles, version }) {
  const settingsFile = path.join(userDataDir, 'sova-settings.json');
  const strings = JSON.parse(fs.readFileSync(path.join(skinDir, 'i18n.json'), 'utf8'));
  const headerTpl = fs.readFileSync(path.join(skinDir, 'header.html'), 'utf8');
  // Sova's names for BentoPDF strings, by language and i18next namespace
  // (e.g. ru.tools.editPdfText.name), merged into /locales/<lang>/<ns>.json.
  const bentoStrings = JSON.parse(fs.readFileSync(path.join(skinDir, 'bento-strings.json'), 'utf8'));

  // Languages BentoPDF ships (a folder per language next to index.html).
  const languages = new Set(fs.readdirSync(siteDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^[a-z]{2}(-[A-Z]{2})?$/.test(d.name)
      && fs.existsSync(path.join(siteDir, d.name, 'index.html')))
    .map(d => d.name));
  const langs = ['en', ...[...languages].sort()];

  let settings = { theme: 'light' };
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (THEMES.includes(saved.theme)) settings.theme = saved.theme;
  } catch (_) {}

  function saveSettings() {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.writeFileSync(settingsFile, JSON.stringify(settings));
    } catch (_) {}
  }

  // "/ru/compress-pdf.html" -> { lang: 'ru', page: 'compress-pdf', prefix: '/ru' }
  function pageInfo(urlPath) {
    const parts = urlPath.split('/').filter(Boolean);
    let lang = 'en';
    if (parts.length && languages.has(parts[0])) lang = parts.shift();
    const file = parts.join('/') || 'index.html';
    const page = file.replace(/\.html$/, '') || 'index';
    // Pages in subfolders (pdfjs-viewer/, blog/) are not app screens: the
    // PDF.js viewers run inside iframes of the tool pages.
    return { lang, page, prefix: lang === 'en' ? '' : `/${lang}`, nested: file.includes('/') };
  }

  function text(lang) {
    return { ...strings.en, ...(strings[lang] || {}) };
  }

  const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function render(tpl, vars) {
    return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => escapeHtml(vars[k] ?? ''));
  }

  // Only names in the page chrome are rebranded (title, logo alt text);
  // BentoPDF's own texts, copyright and licence notices stay as they are.
  function rebrandChrome(html) {
    return html
      .replace(/<title>([^<]*)<\/title>/i, (_, t) => `<title>${t.replace(/Bento ?PDF/g, 'Sova PDF')}</title>`)
      .replace(/alt="Bento ?PDF Logo"/g, 'alt="Sova PDF"');
  }

  const isObject = v => v && typeof v === 'object' && !Array.isArray(v);
  const merge = (base, add) => {
    for (const [k, v] of Object.entries(add)) base[k] = isObject(v) && isObject(base[k]) ? merge(base[k], v) : v;
    return base;
  };

  // BentoPDF's strings with Sova's names, or null when Sova changes nothing
  // in that file: "/locales/ru/tools.json" (other languages) and the English
  // tool strings bundled in "/assets/i18n-<hash>.js" (en is never fetched).
  function transformStrings(urlPath, read) {
    if (urlPath === '/assets/edit-pdf-text-Cx4TUVUS.js') return patchEditorPage(read());
    if (urlPath === '/assets/app-DqilaQ-r.js') return patchEditor(read());
    if (urlPath === '/assets/tesseract-runtime-BFCY0uWC.js') {
      // Both the language picker and worker use Vite's inlined import.meta.env.
      const base = 'bento://app/sova-ocr';
      const env = {
        VITE_TESSERACT_AVAILABLE_LANGUAGES: 'eng,rus',
        VITE_TESSERACT_WORKER_URL: base + '/worker.min.js',
        VITE_TESSERACT_CORE_URL: base,
        VITE_TESSERACT_LANG_URL: base,
      };
      const runtime = read();
      if (require('node:crypto').createHash('sha256').update(runtime).digest('hex') !== 'ec563bdf9cc8011f0a2bbd9d6bad432da734d699b639afda41b21a371b751840')
        throw Error('Unexpected BentoPDF OCR runtime');
      return runtime.replaceAll('return{BASE_URL:`/`,DEV:', () =>
        'return{' + JSON.stringify(env).slice(1, -1) + ',BASE_URL:`/`,DEV:')
        .replace('eng:`English`', 'eng:document.documentElement.lang==="ru"?"Английский":"English"')
        .replace('rus:`Russian`', 'rus:document.documentElement.lang==="ru"?"Русский":"Russian"');
    }
    const m = urlPath.match(/^\/locales\/([^/]+)\/([^/]+)\.json$/);
    const add = m && bentoStrings[m[1]]?.[m[2]];
    if (add) {
      try { return JSON.stringify(merge(JSON.parse(read()), add)); } catch (_) { return null; }
    }
    if (!/^\/assets\/i18n-[\w-]+\.js$/.test(urlPath)) return null;
    // Minified as editPdfText:{name:`Edit PDF Text`,subtitle:`…`,…}. If a
    // BentoPDF update changes that, the English names stay BentoPDF's and
    // the e2e skin mode fails.
    let js = read();
    for (const [tool, keys] of Object.entries(bentoStrings.en.tools)) {
      for (const [key, value] of Object.entries(keys)) {
        js = js.replace(new RegExp(`(\\b${tool}:\\{[^{}]*?\\b${key}:)\`[^\`]*\``),
          (_, head) => `${head}\`${value.replace(/[`\\$]/g, '\\$&')}\``);
      }
    }
    return js;
  }

  // The same names in the page as served (BentoPDF's pages carry the texts
  // of their language until i18next replaces them), so the old ones never flash.
  function renameTools(html, lang) {
    const tools = bentoStrings[lang]?.tools;
    if (!tools) return html;
    for (const [tool, keys] of Object.entries(tools)) {
      for (const [key, value] of Object.entries(keys)) {
        const attr = `data-i18n="tools:${tool}.${key}"`;
        html = html.replace(new RegExp(`(${attr}[^>]*>)[^<]*`, 'g'), (_, open) => open + escapeHtml(value));
      }
    }
    return html;
  }

  function transformHtml(html, urlPath) {
    const { lang, page, prefix, nested } = pageInfo(urlPath);
    if (nested) return html;
    html = renameTools(html, lang);
    const t = text(lang);
    const home = page === 'index';
    // own: Sova has its own strings for this language (en, ru); elsewhere the
    // page keeps BentoPDF's translated texts and Sova's chrome falls back to English.
    const json = JSON.stringify({ lang, page, prefix, home, theme: settings.theme, langs, own: lang in strings, version, t })
      .replace(/</g, '\\u003c');
    const head = '<link rel="stylesheet" href="/sova/sova.css">'
      + `<script type="application/json" id="sova-data">${json}</script>`
      + '<script src="/sova/sova.js" defer></script>';
    // Sova's chrome is written in English or Russian (left to right) even on
    // BentoPDF's Arabic and Persian pages.
    const header = render(headerTpl, { ...t, home: `${prefix}/`, chromeLang: lang in strings ? lang : 'en' });
    return rebrandChrome(html)
      // Runs before BentoPDF's scripts (see skin/early.js; skin/fonts.js for
      // the text editor's fonts).
      .replace(/<head\b[^>]*>/i, m => `${m}<script src="/sova/early.js"></script>`
        + (page === 'edit-pdf-text' ? '<script src="/sova/fonts.js"></script>' : ''))
      // body.lp is BentoPDF's dark web-site look (home, about, FAQ); its rules
      // outrank the skin, so the Sova pages go without it.
      .replace(/(<body\b[^>]*\bclass="[^"]*?)\blp\b ?/i, '$1')
      .replace(/<html\b/i, `<html data-sova-theme="${settings.theme}" data-sova-page="${escapeHtml(page)}"${home ? ' data-sova-home' : ''}`)
      .replace(/<\/head>/i, `${head}</head>`)
      .replace(/<body\b[^>]*>/i, m => m + header);
  }

  // Small API for the page: GET /sova-api/theme, POST /sova-api/theme?set=dark,
  // GET /sova-api/legal/NOTICE|LICENSE (the About dialog).
  function api(request, url, onTheme) {
    if (url.pathname === '/sova-api/theme') {
      const want = url.searchParams.get('set');
      if (request.method === 'POST' && THEMES.includes(want)) {
        settings.theme = want;
        saveSettings();
        onTheme(want);
      }
      return { json: { theme: settings.theme } };
    }
    const legal = url.pathname.match(/^\/sova-api\/legal\/(NOTICE|LICENSE)$/);
    if (legal) {
      const file = legalFiles[legal[1]].find(f => fs.existsSync(f));
      return file ? { text: fs.readFileSync(file, 'utf8') } : null;
    }
    return null;
  }

  // Sova strings for the language of a page URL path (en for languages
  // without Sova strings), for dialogs the main process shows.
  const textFor = urlPath => text(pageInfo(urlPath).lang);

  return { transformHtml, transformStrings, api, textFor, get theme() { return settings.theme; } };
}

module.exports = { createSkin };
