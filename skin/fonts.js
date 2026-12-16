// Sova PDF skin, Edit PDF Text only: letters a document's fonts do not have.
//
// 1. Before the editor opens a PDF, the main process completes the fonts the
//    PDF embeds only in part (fonts.js in the app), so typed letters keep the
//    line's font.
// 2. When a typed letter is still missing from the line's font, a hint says
//    why it comes out as an empty box and what to do.
// 3. Find & Replace asks before replacing text with letters its font lacks.
//
// Loaded in <head> before BentoPDF's scripts; Sova's strings come from
// #sova-data once the page has parsed.
(() => {
  'use strict';
  let info = null; // what the main process found in the open file

  // ---------- 1. Completion on open ----------
  // Every way of opening a file in the editor (file picker, drop, the
  // toolbar's Open) reads it with File.arrayBuffer().
  const read = Blob.prototype.arrayBuffer;
  const opened = new WeakMap();
  const isPdf = f => f instanceof File && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  async function complete(file) {
    const bytes = await read.call(file);
    try {
      const res = await fetch('/sova-api/fonts/complete', { method: 'POST', body: bytes });
      if (!res.ok) return bytes;
      info = JSON.parse(decodeURIComponent(res.headers.get('X-Sova-Fonts') || 'null'));
      // For the e2e test and for debugging: what happened to the fonts.
      document.documentElement.dataset.sovaFonts = (info?.fonts || []).map(f => `${f.display}: ${f.status}`).join('; ');
      const out = await res.arrayBuffer();
      return info?.changed && out.byteLength ? out : bytes;
    } catch (_) {
      return bytes; // the file opens as it is
    }
  }
  // After installing a font the user opens the same file again. The
  // editor's own Open (#file) keeps the last pick, so picking the same file
  // there would not fire again; clear it once the editor has read it.
  document.addEventListener('change', e => {
    const input = e.target;
    if (input instanceof HTMLInputElement && input.id === 'file' && input.type === 'file') setTimeout(() => { input.value = ''; });
  }, true);
  Blob.prototype.arrayBuffer = function arrayBuffer() {
    if (!isPdf(this)) return read.call(this);
    if (!opened.has(this)) opened.set(this, complete(this));
    // A copy each time: the editor may hand its buffer to a worker.
    return opened.get(this).then(b => b.slice(0));
  };

  // ---------- Strings and small helpers ----------
  let data = null;
  const sova = () => (data ??= JSON.parse(document.getElementById('sova-data')?.textContent || '{"t":{}}'));
  const t = (key, vars) => String(sova().t[key] ?? key).replace(/\{(\w+)\}/g, (_, v) => vars?.[v] ?? '');
  const lang = () => (sova().own ? sova().lang : 'en');
  const quote = ch => (lang() === 'ru' ? `«${ch}»` : `“${ch}”`);
  const letterList = letters => letters.map(quote).join(', ');
  const cap = s => s.charAt(0).toLocaleUpperCase(lang()) + s.slice(1);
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
  const norm = s => String(s || '').replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // "MyriadPro-Bold" -> "Myriad Pro Bold" (same rule as fonts.js).
  const humanize = ps => {
    const words = s => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim();
    const [family, style = ''] = String(ps || '').replace(/^[A-Z]{6}\+/, '').replace(/(PSMT|MT|PS)$/, '').split(/[-,]/);
    return [words(family), words(style)].filter(Boolean).join(' ').replace(/ (Regular|Roman|Book|Normal)$/i, '');
  };
  // The editor names a line's font by its family ("MyriadPro") and marks bold
  // and italic separately; the PDF has a font per style ("MyriadPro-Bold").
  const fontInfo = span => {
    const family = norm(span.dataset.family);
    const bold = ['1', '2'].includes(span.dataset.bold), italic = ['1', '2'].includes(span.dataset.italic);
    const styled = bold && italic ? ['bolditalic', 'boldoblique'] : bold ? ['bold'] : italic ? ['italic', 'oblique'] : [];
    for (const key of [...styled.map(s => family + s), family]) {
      const rec = info?.fonts?.find(f => f.keys.includes(key));
      if (rec) return rec;
    }
    return null;
  };

  // ---------- 2. Hint while typing ----------
  // The editor shows each line in a font it builds from the PDF's embedded
  // font (data-docfont). A letter that font lacks falls back to another font
  // on screen, but comes out as an empty box in the saved PDF.
  const canvas = document.createElement('canvas').getContext('2d');
  const glyphs = new Map();
  const loaded = family => [...document.fonts].some(f => f.family.replace(/^["']|["']$/g, '') === family && f.status === 'loaded');
  const hasGlyph = (family, ch) => {
    const key = `${family}\n${ch}`;
    if (!glyphs.has(key)) {
      // Missing glyphs fall back to the next font, so the width equals the
      // fallback's own in both generic families.
      glyphs.set(key, ['monospace', 'serif'].some(fallback => {
        canvas.font = `40px ${fallback}`;
        const alone = canvas.measureText(ch).width;
        canvas.font = `40px "${family}", ${fallback}`;
        return canvas.measureText(ch).width !== alone;
      }));
    }
    return glyphs.get(key);
  };
  // The span is drawn in the document's font (the editor's own condition).
  const style = v => (v === '2' ? '2' : v === '1' ? '1' : '0');
  const usesDocFont = s => s.dataset.docfont && s.dataset.docfontFor === s.dataset.family
    && (s.dataset.docfontB ?? '0') === style(s.dataset.bold) && (s.dataset.docfontI ?? '0') === style(s.dataset.italic);

  const before = new WeakMap(); // editable -> letters it had before typing
  const dismissed = new WeakMap(); // editable -> fonts whose hint was closed
  let hint = null;

  // Letters typed into a line that its document font lacks.
  function missingIn(editable) {
    const had = before.get(editable) || new Set();
    for (const span of editable.querySelectorAll('[data-docfont]')) {
      if (!usesDocFont(span) || !loaded(span.dataset.docfont)) continue;
      const letters = [...new Set(span.textContent)].filter(ch => /\S/.test(ch) && !had.has(ch) && !hasGlyph(span.dataset.docfont, ch));
      if (letters.length) return { span, letters, docfont: span.dataset.docfont, family: span.dataset.family };
    }
    return null;
  }

  function closeHint() {
    hint?.node.remove();
    clearInterval(hint?.timer);
    hint = null;
  }

  function removeLetters(editable, docfont, letters) {
    const wanted = new Set(letters);
    editable.focus();
    // The editor may redraw the line after each deletion, so look up the
    // last remaining letter every time.
    for (let guard = 0; guard < 500; guard++) {
      let last = null;
      for (const span of editable.querySelectorAll(`[data-docfont="${CSS.escape(docfont)}"]`)) {
        const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
        for (let n; (n = walker.nextNode());) {
          for (const m of n.data.matchAll(/./gsu)) if (wanted.has(m[0])) last = [n, m.index, m[0].length];
        }
      }
      if (!last) break;
      const range = document.createRange();
      range.setStart(last[0], last[1]);
      range.setEnd(last[0], last[1] + last[2]);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      if (!document.execCommand('delete')) break;
    }
  }

  function addTextBox() {
    const tools = [...document.querySelectorAll('[data-tool="addText"]')];
    (tools.find(b => b.offsetParent) || tools[0])?.click();
  }

  function showHint(editable, found) {
    const rec = fontInfo(found.span);
    const font = rec?.display || humanize(found.family);
    const many = found.letters.length > 1;
    const box = t(many ? 'glyphBoxMany' : 'glyphBoxOne');
    const variant = rec?.status === 'missing' && rec.kind === 'type0-truetype' ? 'install'
      : ['completed', 'embedded', 'system'].includes(rec?.status) ? 'noLetter' : 'cannot';
    const body = variant === 'install' ? t('glyphInstall', { font, box })
      : variant === 'noLetter' ? t(many ? 'glyphNoLetterMany' : 'glyphNoLetterOne', { font })
        : t('glyphCannot', { font, Box: cap(box) });
    const dismiss = () => {
      if (!dismissed.has(editable)) dismissed.set(editable, new Set());
      dismissed.get(editable).add(found.docfont);
      closeHint();
    };
    const button = (text, onclick, primary) => el('button', {
      type: 'button', class: primary ? 'sova-btn sova-btn-primary' : 'sova-btn', text, onclick,
    });
    const node = el('div', { class: 'sova-glyph-hint', role: 'status', 'aria-live': 'polite', lang: lang(), dir: 'ltr', 'data-variant': variant },
      el('p', { class: 'sova-glyph-title', text: t(many ? 'glyphTitleMany' : 'glyphTitleOne', { letters: letterList(found.letters) }) }),
      el('p', { class: 'sova-glyph-body', text: body }),
      el('div', { class: 'sova-glyph-actions' },
        button(t(many ? 'glyphRemoveMany' : 'glyphRemoveOne'), () => {
          removeLetters(editable, found.docfont, found.letters);
          closeHint();
        }),
        variant === 'install'
          ? button(t('glyphOk'), dismiss, true)
          : button(t('glyphNewBox'), () => { dismiss(); addTextBox(); }, true)));
    closeHint();
    document.body.append(node);
    // The hint belongs to this line: it goes when the line stops being edited.
    const timer = setInterval(() => { if (!editable.isConnected) closeHint(); }, 400);
    hint = { node, editable, docfont: found.docfont, timer };
  }

  function check(editable) {
    if (!editable.isConnected) return;
    const found = missingIn(editable);
    if (!found) { if (hint?.editable === editable) closeHint(); return; }
    if (dismissed.get(editable)?.has(found.docfont)) return;
    showHint(editable, found);
  }

  // The editor ends editing on a mousedown outside its own panels (a window
  // listener in the capture phase). This script runs before the editor's, so
  // its listener comes first: clicks on the hint keep the line in editing,
  // with its caret.
  window.addEventListener('mousedown', e => {
    if (e.target instanceof Element && e.target.closest('.sova-glyph-hint')) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

  const editableOf = target => (target instanceof Element ? target.closest('[contenteditable="true"]') : null);
  document.addEventListener('beforeinput', e => {
    const editable = editableOf(e.target);
    if (editable && !before.has(editable)) before.set(editable, new Set(editable.textContent));
  }, true);
  let pending = 0;
  document.addEventListener('input', e => {
    const editable = editableOf(e.target);
    if (!editable) return;
    clearTimeout(pending);
    // After the editor has put the typed text into its spans.
    pending = setTimeout(() => check(editable), 120);
  }, true);

  // ---------- 3. Find & Replace ----------
  let replacing = false;
  function confirmReplace(found) {
    return new Promise(resolve => {
      const many = found.length > 1 || found[0].letters.length > 1;
      const title = found.length > 1 ? t('replTitleFonts')
        : t(many ? 'replTitleMany' : 'replTitleOne', { font: found[0].font, letters: letterList(found[0].letters) });
      const dialog = el('dialog', { class: 'sova-confirm', lang: lang(), dir: 'ltr' },
        el('h3', { text: title }),
        found.length > 1 && el('ul', {}, ...found.map(f => el('li', { text: `${f.font}: ${letterList(f.letters)}` }))),
        el('p', { text: t(many ? 'replDetailMany' : 'replDetailOne') }),
        el('div', { class: 'sova-glyph-actions' },
          el('button', { type: 'button', class: 'sova-btn', text: t('replCancel'), onclick: () => dialog.close('cancel') }),
          el('button', { type: 'button', class: 'sova-btn sova-btn-primary', text: t('replAnyway'), onclick: () => dialog.close('go') })));
      dialog.addEventListener('close', () => { dialog.remove(); resolve(dialog.returnValue === 'go'); });
      document.body.append(dialog);
      dialog.showModal();
    });
  }
  window.addEventListener('click', e => {
    const button = e.target instanceof Element ? e.target.closest('#replOne, #replAll') : null;
    if (!button || replacing || !info?.doc) return;
    const find = document.getElementById('findText')?.value || '';
    const repl = document.getElementById('replText')?.value || '';
    if (!find.trim() || !repl.trim()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const body = JSON.stringify({
      doc: info.doc, find, repl,
      caseSensitive: !!document.getElementById('caseSens')?.checked,
      noAccents: !!document.getElementById('noAccents')?.checked,
    });
    fetch('/sova-api/fonts/check', { method: 'POST', body })
      .then(r => r.json()).catch(() => [])
      .then(found => (found.length ? confirmReplace(found) : true))
      .then(go => {
        if (!go) return;
        replacing = true;
        try { button.click(); } finally { replacing = false; }
      });
  }, true);
})();
