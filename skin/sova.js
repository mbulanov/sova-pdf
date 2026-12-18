// Sova PDF skin (page side): settings popover, About dialog and the home
// screen from the MagicPath design. BentoPDF's own scripts keep running
// underneath; this file only adds the Sova layer on top of them.
(() => {
  'use strict';
  const data = JSON.parse(document.getElementById('sova-data').textContent);
  const root = document.documentElement;
  if (data.page === 'ocr-pdf') {
    const list = document.getElementById('lang-list');
    const aliases = { rus: 'русский russian ru rus', eng: 'английский english en eng' };
    const index = () => list.querySelectorAll('.lang-checkbox').forEach(box => {
      const label = box.closest('label');
      label.dataset.search = aliases[box.value] || label.dataset.search;
    });
    if (list) {
      new MutationObserver(index).observe(list, { childList: true });
      index();
    }
  }
  const t = (key, vars) => String(data.t[key] ?? key).replace(/\{(\w+)\}/g, (_, v) => vars?.[v] ?? '');
  // Sova's strings are English or Russian, so its own blocks read left to
  // right even on BentoPDF's Arabic and Persian pages (see skin/header.html).
  const chrome = { lang: data.own ? data.lang : 'en', dir: 'ltr' };
  // Every language BentoPDF ships, named in that language ("Deutsch", "Русский").
  const langName = code => {
    try {
      const name = new Intl.DisplayNames([code], { type: 'language' }).of(code);
      return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
    } catch (_) { return code; }
  };

  const el = (tag, props = {}, ...kids) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    node.append(...kids.filter(Boolean));
    return node;
  };

  // BentoPDF sets translated page titles at runtime ("BentoPDF - PDF Tools").
  const fixTitle = () => {
    const title = document.title.replace(/Bento ?PDF/g, 'Sova PDF');
    if (title !== document.title) document.title = title;
  };
  new MutationObserver(fixTitle).observe(document.head, { subtree: true, childList: true, characterData: true });
  fixTitle();

  // ---------- Theme and language ----------
  function setTheme(theme) {
    root.dataset.sovaTheme = theme;
    data.theme = theme;
    // Persists the choice and switches Electron's nativeTheme, which the PDF
    // editor and native controls follow.
    fetch(`/sova-api/theme?set=${theme}`, { method: 'POST' }).catch(() => {});
  }

  function setLanguage(lang) {
    if (lang === data.lang) return;
    try { localStorage.setItem('bentopdf-language', lang); } catch (_) {}
    const rest = location.pathname.slice(data.prefix.length) || '/';
    location.href = (lang === 'en' ? '' : `/${lang}`) + rest + location.search;
  }

  // ---------- Settings popover ----------
  const gear = document.getElementById('sova-gear');
  const prefs = document.getElementById('sova-prefs');
  let pop = null;

  function segment(label, items, current, onPick) {
    const seg = el('div', { class: 'sova-seg', role: 'group', 'aria-label': label });
    for (const [value, text] of items) {
      const btn = el('button', { type: 'button', 'aria-pressed': String(value === current), text, 'data-value': value });
      btn.addEventListener('click', () => {
        for (const b of seg.children) b.setAttribute('aria-pressed', String(b === btn));
        onPick(value);
      });
      seg.append(btn);
    }
    return seg;
  }

  function languageSelect() {
    const select = el('select', { class: 'sova-select', id: 'sova-lang', 'aria-label': t('language') });
    for (const code of data.langs) select.append(el('option', { value: code, text: langName(code) }));
    select.value = data.lang;
    select.addEventListener('change', () => setLanguage(select.value));
    return select;
  }

  function closePop() {
    if (!pop) return;
    pop.remove();
    pop = null;
    gear.setAttribute('aria-expanded', 'false');
  }

  function openPop() {
    pop = el('div', { class: 'sova-pop', id: 'sova-pop', role: 'dialog', 'aria-label': t('settings') },
      el('strong', { text: t('appearance') }),
      segment(t('appearance'), [['light', t('light')], ['dark', t('dark')]], data.theme, setTheme),
      el('strong', { text: t('language') }),
      languageSelect(),
      el('div', { class: 'sova-links' },
        el('button', { type: 'button', id: 'sova-open-shortcuts', text: t('shortcuts'), onclick: openBentoSettings }),
        el('button', { type: 'button', id: 'sova-open-about', text: t('about'), onclick: openAbout }),
      ),
    );
    prefs.append(pop);
    gear.setAttribute('aria-expanded', 'true');
  }

  gear?.addEventListener('click', () => (pop ? closePop() : openPop()));
  document.addEventListener('pointerdown', e => { if (pop && !prefs.contains(e.target)) closePop(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && pop) { closePop(); gear.focus(); } });

  // BentoPDF's settings (shortcuts, full width, compact mode) live in a modal
  // on its home page; elsewhere go home and open it there.
  function openBentoSettings() {
    closePop();
    const btn = document.getElementById('open-shortcuts-btn');
    if (btn) btn.click();
    else location.href = `${data.prefix}/#sova-settings`;
  }

  // ---------- About (licence notices required by the AGPL) ----------
  async function openAbout() {
    closePop();
    const dialog = el('dialog', { class: 'sova-about', 'aria-labelledby': 'sova-about-title', ...chrome });
    const legal = el('pre', { class: 'sova-legal', tabindex: '0', lang: 'en', dir: 'ltr' });
    const show = async (name, btn) => {
      for (const b of dialog.querySelectorAll('.sova-tabs button')) b.setAttribute('aria-pressed', String(b === btn));
      try {
        const res = await fetch(`/sova-api/legal/${name}`);
        if (!res.ok) throw new Error(res.status);
        legal.textContent = await res.text();
      } catch (_) { legal.textContent = t('aboutLegalMissing'); }
    };
    const tabs = el('div', { class: 'sova-tabs sova-seg' });
    for (const [name, label] of [['NOTICE', t('aboutNotices')], ['LICENSE', t('aboutLicense')]]) {
      const b = el('button', { type: 'button', 'aria-pressed': 'false', text: label });
      b.addEventListener('click', () => show(name, b));
      tabs.append(b);
    }
    dialog.append(
      el('button', { type: 'button', class: 'sova-dismiss', 'aria-label': t('back'), onclick: () => dialog.close() }, glyph('close', 20)),
      el('div', { class: 'sova-about-head' }, owl(44), el('h3', { id: 'sova-about-title', text: t('aboutTitle') })),
      el('p', { text: t('aboutLead') }),
      el('p', { text: t('aboutBased') }),
      el('p', { class: 'sova-sub', text: t('aboutCopyright') }),
      el('p', { class: 'sova-source', text: t('aboutSourceText', { version: data.version }) }),
      el('p', { class: 'sova-sub', text: t('aboutWarranty') }),
      tabs, legal,
    );
    dialog.addEventListener('close', () => dialog.remove());
    dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
    document.body.append(dialog);
    dialog.showModal();
    show('NOTICE', tabs.firstChild);
  }

  // ---------- Icons from the MagicPath design ----------
  const SVG = 'http://www.w3.org/2000/svg';
  const svg = (attrs, inner) => {
    const s = document.createElementNS(SVG, 'svg');
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = inner;
    return s;
  };
  const GLYPHS = {
    search: 'M17 17l5 5 M19 11a8 8 0 1 1-16 0a8 8 0 1 1 16 0',
    close: 'M6 6l12 12M6 18L18 6',
    down: 'M5 9L12 16L19 9',
    arrow: 'M4 12H20M14 6L20 12L14 18',
    text: 'M5 7V4H19V7M12 4V20M9 20H15',
    workflow: 'M2 9H8V15H2Z M16 3H22V9H16Z M16 15H22V21H16Z M8 12H12M16 6H14Q12 6 12 8V16Q12 18 14 18H16',
    multi: 'M3 19V7L6 3L9 7V21H3Z M3 8H9M3 17H9 M14 3H21V21H14Z M14 8H17M14 12H16M14 16H17',
    merge: 'M8 6V4Q8 2 10 2H20Q22 2 22 4V14Q22 16 20 16H18M2 10Q2 8 4 8H14Q16 8 16 10V20Q16 22 14 22H4Q2 22 2 20Z M6 15H12M9 12V18',
    split: 'M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M8.5 7.6L21 20M8.5 16.4L21 4',
    compress: 'M12 2V9M8 5L12 9L16 5M12 22V15M8 19L12 15L16 19M3 12H21',
    editor: 'M4 15L16 3Q17 2 18 3L21 6Q22 7 21 8L9 20L3 21Z M14 5L19 10M4 15L9 20',
    jpg: 'M5 20Q3 20 3 18V6Q3 4 5 4H19Q21 4 21 6V18Q21 20 19 20Z M3 16L8 11L14 17M12 15L16 11L21 16 M16 8a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 1 1 2.6 0',
    sign: 'M3 21L6 9L15 5L19 9L15 18Z M3 21L10 14 M12.8 12.5a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 1 1 3.2 0 M14 4L17 1L23 7L20 10Z',
    crop: 'M6 2V16Q6 18 8 18H22M2 6H4M10 6H16Q18 6 18 8V14M18 18V22',
    extract: 'M3 3H10V10H3Z M14 3H21V10H14Z M3 14H10V21H3Z M14 21L21 14M15 14H21V20',
    duplicate: 'M8 6V4Q8 2 10 2H16L21 7V16Q21 17 20 17H19 M4 7H12L16 11V20Q16 22 14 22H5Q3 22 3 20V9Q3 7 4 7Z M7 14H12M7 17H11',
  };
  const glyph = (name, size = 24) => svg({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, `<path d="${GLYPHS[name]}"/>`);
  const owl = (size = 40) => svg({ viewBox: '0 0 80 80', width: size, height: size, fill: 'currentColor' },
    '<path d="M5 7Q5 3 9 5L24 12Q40 6 56 12L71 5Q75 3 75 7V51H61Q50 51 50 62V75H39C19 75 5 61 5 41Z"/><path d="M55 74V63Q55 56 62 56H74Z"/>'
    + '<path fill="var(--sova-paper)" d="M13 34C13 21 25 15 40 27C55 15 67 21 67 34C67 45 57 49 48 46L40 55L32 46C23 49 13 45 13 34Z"/><circle cx="27" cy="34" r="6.5"/><circle cx="53" cy="34" r="6.5"/>');

  const art = edit => svg({ viewBox: '0 0 176 132', class: 'sova-art', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, edit
    ? '<g><g transform="rotate(-13 84 68)"><rect x="48" y="24" width="71" height="93" rx="7" fill="#214B3E" opacity=".65"/>'
      + '<path d="M52 18H98L117 37V104Q117 111 110 111H52Q45 111 45 104V25Q45 18 52 18Z" fill="#F6F5F1" stroke="#214B3E" stroke-width="1.6"/>'
      + '<path d="M98 18V32Q98 37 103 37H117Z" fill="#B2CCB7" stroke="#214B3E" stroke-width="1.6"/>'
      + '<path stroke="#356657" stroke-width="4" d="M59 39H80"/><path stroke="#8CA99A" stroke-width="2.5" d="M59 53H103M59 62H95M59 71H101"/>'
      + '<path d="M58 93Q72 80 68 90T78 90Q81 87 84 91T93 91" stroke="#356657" stroke-width="2"/></g>'
      + '<g transform="rotate(36 116 72)" stroke="#1F483A" stroke-width="1.8"><path d="M108 40Q108 35 113 35H119Q124 35 124 40V97L116 113L108 97Z" fill="#B2CCB7"/>'
      + '<path fill="#F6F5F1" d="M108 97H124L116 113Z"/><path fill="#1F483A" d="M113 107L116 113L119 107Z"/><path d="M116 52V96"/><path fill="#F6F5F1" d="M108 46H124V52H108Z"/></g></g>'
    : '<g stroke="#285345" stroke-width="1.9"><path d="M38 80L93 61L145 79L89 101Z" fill="#97B5A4" stroke="none" opacity=".45"/>'
      + [9, 0, -9].map((y, i) => `<g transform="translate(0 ${y})"><path d="M35 65L86 47Q89 46 92 47L139 63Q144 65 139 67L89 86Q86 87 83 86L35 69Q30 67 35 65Z" fill="${['#88AD98', '#B2CCB7', '#F9FAF5'][i]}"/></g>`).join('')
      + '<path d="M54 58L83 48M65 62L98 50M77 66L100 58" stroke="#90AB9B" stroke-width="2.4"/>'
      + '<path d="M88 14V37M78 27L88 37L98 27M88 118V100M78 110L88 100L98 110" stroke-width="5"/></g>');

  // ---------- Home screen ----------
  // BentoPDF renders the tool catalog into #tool-grid and keeps owning it
  // (favourites, collapsed categories, search, shortcuts). The Sova layer
  // moves that grid into the MagicPath layout and restyles it in place.
  const TOOL_GLYPHS = {
    'edit-pdf-text': 'text', 'pdf-workflow': 'workflow', 'pdf-multi-tool': 'multi', 'merge-pdf': 'merge',
    'split-pdf': 'split', 'compress-pdf': 'compress', 'edit-pdf': 'editor', 'jpg-to-pdf': 'jpg',
    'sign-pdf': 'sign', 'crop-pdf': 'crop', 'extract-pages': 'extract', 'organize-pdf': 'duplicate',
  };
  const slugOf = card => (card.getAttribute('href') || '').split('/').pop().replace(/\.html$/, '');

  function enhanceGrid(grid) {
    for (const card of grid.querySelectorAll('.tool-card:not([data-sova])')) {
      card.dataset.sova = '';
      const slug = slugOf(card);
      const icon = card.firstElementChild;
      if (TOOL_GLYPHS[slug] && icon && icon.tagName !== 'H3') icon.replaceWith(glyph(TOOL_GLYPHS[slug]));
      // The design's short descriptions exist in Sova's languages only;
      // elsewhere BentoPDF's translated description stays.
      const sub = card.querySelector('p');
      if (sub && data.own && data.t[`tool.${slug}`]) sub.textContent = t(`tool.${slug}`);
    }
    for (const header of grid.querySelectorAll('.category-header:not([data-sova])')) {
      header.dataset.sova = '';
      for (const node of [...header.children]) if (node.tagName !== 'SPAN') node.remove();
      const chevron = glyph('down', 18);
      chevron.classList.add('category-chevron');
      header.append(chevron);
    }
  }

  function buildHome() {
    const gridView = document.getElementById('grid-view');
    const grid = document.getElementById('tool-grid');
    const search = document.getElementById('search-bar');
    if (!gridView || !grid || !search) return;

    const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
    search.className = '';
    if (data.own) {
      search.removeAttribute('data-i18n-placeholder');
      search.placeholder = t('searchTools');
    }
    search.setAttribute('aria-label', data.own ? t('searchTools') : search.placeholder || t('searchTools'));
    search.autocomplete = 'off';
    search.spellcheck = false;

    const clear = el('button', { type: 'button', class: 'sova-clear', 'aria-label': t('clearSearch'), title: t('clearSearch') }, glyph('close', 18));
    const find = el('label', { class: 'sova-find' }, glyph('search', 18), search, clear,
      el('kbd', { text: isMac ? '⌘ K' : 'Ctrl K' }));
    const quick = el('div', { class: 'sova-quick' },
      ...[['edit', 'edit-pdf-text'], ['compress', 'compress-pdf']].map(([key, page]) => el('a', { href: `${data.prefix}/${page}.html`, class: `sova-card is-${key}`, ...chrome },
        el('div', {}, el('b', {}, t(`quick.${key}`), glyph('arrow', 21)), el('span', { text: t(`quick.${key}Sub`) })),
        art(key === 'edit'))));
    const resultsToggle = el('button', { type: 'button', 'aria-expanded': 'true' });
    const results = el('h2', { class: 'sova-results', ...chrome }, resultsToggle);
    const showAll = el('button', { type: 'button', text: t('showAll') });
    const empty = el('div', { class: 'sova-empty', ...chrome }, el('b', { text: t('noTools') }), showAll);
    const home = el('main', { class: 'sova-home sova-wrap', id: 'sova-home' },
      el('div', { class: 'sova-heading' }, el('h1', { text: t('pdfTools'), ...chrome }), find),
      quick, results, empty, grid);
    gridView.prepend(home);

    const resetSearch = () => {
      search.value = '';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      search.focus();
    };
    clear.addEventListener('click', e => { e.preventDefault(); resetSearch(); });
    showAll.addEventListener('click', resetSearch);
    resultsToggle.addEventListener('click', () => {
      const open = home.classList.toggle('results-collapsed');
      resultsToggle.setAttribute('aria-expanded', String(!open));
    });

    // Same ranking as the design: titles that start with the query first,
    // then titles that contain it, then matches in the description.
    function rank(list, query) {
      const score = tile => {
        const title = (tile.querySelector('h3')?.textContent || '').toLowerCase();
        return title.startsWith(query) ? 0 : title.includes(query) ? 1 : 2;
      };
      const tiles = [...list.children];
      const sorted = tiles.map((tile, i) => [score(tile), i, tile]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
      if (sorted.some((tile, i) => tile !== tiles[i])) list.append(...sorted);
    }

    function sync() {
      enhanceGrid(grid);
      const query = search.value.trim().toLowerCase();
      const list = document.getElementById('search-results');
      const count = query && list ? list.children.length : 0;
      if (query && list) rank(list, query);
      home.classList.toggle('is-searching', !!query);
      home.classList.toggle('is-empty', !!query && count === 0);
      find.classList.toggle('has-query', !!search.value);
      resultsToggle.replaceChildren(t('searchResults', { n: count }), glyph('down', 18));
    }

    search.addEventListener('input', () => {
      home.classList.remove('results-collapsed');
      resultsToggle.setAttribute('aria-expanded', 'true');
      setTimeout(sync);
    });
    search.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        const first = document.querySelector('#search-results .tool-card[href]');
        if (first && search.value.trim()) location.href = first.href;
      } else if (e.key === 'Escape') {
        if (search.value) resetSearch();
        search.blur();
      }
    });
    window.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        closePop();
        search.focus();
        search.select();
      }
    }, true);
    new MutationObserver(sync).observe(grid, { childList: true, subtree: true });
    sync();

    // "Shortcuts & preferences" from another page lands here.
    if (location.hash === '#sova-settings') {
      history.replaceState(null, '', location.pathname + location.search);
      // BentoPDF wires the button after its translations load; retry briefly.
      const open = (tries = 0) => {
        document.getElementById('open-shortcuts-btn')?.click();
        const modal = document.getElementById('shortcuts-modal');
        if ((!modal || modal.classList.contains('hidden')) && tries < 50) setTimeout(open, 100, tries + 1);
      };
      open();
    }
  }

  if (data.home) buildHome();

  // ---------- PDF editor (EmbedPDF) language ----------
  // BentoPDF starts EmbedPDF's viewer in English on every page. EmbedPDF
  // ships a few languages of its own; Sova adds Russian
  // (skin/embedpdf-ru.json, over the English set so nothing shows a raw key)
  // and switches the viewer to the page's language when it has it.
  async function localizeViewer(container) {
    const i18n = (await container.registry)?.getPlugin('i18n')?.provides();
    if (!i18n) return;
    if (data.lang === 'ru' && !i18n.hasLocale('ru')) {
      const en = i18n.getLocaleInfo('en');
      const ru = await fetch('/sova/embedpdf-ru.json').then(r => r.json());
      const merge = (base, add) => {
        for (const [k, v] of Object.entries(add)) base[k] = v && typeof v === 'object' ? merge(base[k] || {}, v) : v;
        return base;
      };
      i18n.registerLocale({ code: 'ru', name: 'Русский', translations: merge(structuredClone(en.translations), ru) });
    }
    const code = [data.lang, data.lang === 'zh' ? 'zh-CN' : null].find(c => c && i18n.hasLocale(c));
    if (code && i18n.getLocale() !== code) i18n.setLocale(code);
  }
  if (data.lang !== 'en' && (data.page === 'edit-pdf' || data.page === 'pdf-multi-tool')) {
    // The viewer is created when a file is opened.
    const seen = new WeakSet();
    const scan = () => {
      for (const container of document.querySelectorAll('embedpdf-container')) {
        if (seen.has(container)) continue;
        seen.add(container);
        localizeViewer(container).catch(() => {});
      }
    };
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
    scan();
  }

})();
