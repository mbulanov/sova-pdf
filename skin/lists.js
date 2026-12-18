// Keep list items inside one paragraph. editcore's default Enter creates
// another PDF object, and its marker style command affects other columns.
const marker = /^(•|(?:\d+|[a-zA-Z]|[ivxlcdm]+|[IVXLCDM]+)[.)])[ \t\u00a0]+/;
// Apply text changes in original UTF-16 offsets. Preserve style and PDF
// source references on every retained fragment, including mixed fonts.
function splice(runs, edits) {
  const out = [];
  let at = 0, index = 0;
  function until(end, keep) {
    while (index < runs.length && at < end) {
      const run = runs[index];
      const start = at - run.start;
      const text = run.text.slice(start, end - run.start);
      if (keep && text) out.push({ ...run, text });
      at += text.length;
      if (start + text.length === run.text.length) index++;
    }
  }
  let len = 0;
  for (const r of runs) { r.start = len; len += r.text.length; }
  for (const { start, end, insert } of edits) {
    until(start, true);
    until(end, false);
    const ref = runs[index] || runs.at(-1);
    if (insert) out.push({ ...ref, text: insert, sourceIndex: -1, atomic: false });
  }
  until(len, true);
  return out;
}

export function setupLists(api, t) {
  const { state } = api;
  const style = document.getElementById('fMarkerStyle');
  function prefix(style, n, sep = '.') {
    if (style === 'bullet') return '• ';
    if (style === '1') return n + sep + ' ';
    let s = '';
    if (style.toLowerCase() === 'a') {
      while (n > 0) {
        s = String.fromCharCode(97 + (n - 1) % 26) + s;
        n = Math.floor((n - 1) / 26);
      }
    } else s = api.roman(n);
    return (style === style.toUpperCase() ? s.toUpperCase() : s) + sep + ' ';
  }
  // Infer the next marker from the document, even when another paragraph
  // last used the dropdown. Disambiguate h/i and iv/v by their predecessor.
  function sequence(m, previous) {
    if (m[1] === '•') return { format: 'bullet', n: 0 };
    const body = m[1].slice(0, -1);
    const sep = m[1].at(-1);
    if (previous) {
      const next = previous.n + 1;
      if (prefix(previous.format, next, sep).trim() === m[1])
        return { format: previous.format, n: next, sep };
    }
    const parsed = api.parseMarker(body);
    if (!parsed) return null;
    const format = parsed.kind === 'num' ? '1' : parsed.kind === 'alpha' ? 'a' : 'i';
    return { format: parsed.upper ? format.toUpperCase() : format, n: parsed.n, sep };
  }
  const segmenter = new Intl.Segmenter(document.documentElement.lang, { granularity: 'sentence' });
  // A free text box uses BR between items. DOM offsets are relative to
  // one text node and Range.toString() does not count those breaks.
  function freeRange(el) {
    const selection = getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;
    function offset(node, index) {
      const pre = document.createRange();
      pre.selectNodeContents(el);
      pre.setEnd(node, index);
      const fragment = pre.cloneContents();
      return fragment.textContent.length + fragment.querySelectorAll('br').length;
    }
    return { start: offset(range.startContainer, range.startOffset), end: offset(range.endContainer, range.endOffset) };
  }
  function read(edit) {
    const el = edit.editable;
    const runs = api.parse(el, edit.para?.runs || []);
    const text = runs.map(r => r.text).join('');
    const range = (edit.locked ? api.range(el) : freeRange(el)) || edit.lastSel;
    return { runs, text, range };
  }
  function apply(edit, runs, edits, caret) {
    const result = splice(runs, edits);
    api.unpristine();
    if (edit.locked) {
      if (!api.preview(edit, result)) return api.toast(t.listError);
    } else edit.editable.replaceChildren(...result.map(api.span));
    edit.lastSel = null;
    edit.editable.focus({ preventScroll: true });
    if (edit.locked) api.setCaret(edit.editable, caret);
    else api.freeSelect(edit.editable, caret, caret);
    api.update();
  }

  function list(kind) {
    if (!state.editing && state.selection?.kind === 'para') api.beginEdit(state.selection.para);
    const edit = state.editing;
    if (!edit) return;
    const { text, runs, range } = read(edit);
    const selected = range && range.end > range.start;
    const start = selected ? range.start : 0;
    const end = selected ? range.end : text.length;
    const items = [];
    for (const line of text.slice(start, end).matchAll(/[^\n]+/g)) {
      const at = start + line.index;
      let m = line[0].match(marker);
      if (m && !sequence(m)) m = null;
      if (!line[0].trim()) continue;
      if (kind === 'style' && (!m || m[1] === '•')) continue;
      if (m || !selected) items.push({ at, m });
      else {
        for (const part of segmenter.segment(line[0])) {
          if (!part.segment.trim()) continue;
          items.push({ at: at + part.index, split: part.index > 0 });
        }
      }
    }
    if (!items.length) return;
    const remove = kind !== 'style' && items.every(({m}) => m && (m[1] === '•') === (kind === 'bullet'));
    const edits = items.map(({at, m, split}, i) => {
      const space = split ? text.slice(0, at).match(/[ \t]+$/)?.[0].length || 0 : 0;
      const newline = split || (i === 0 && at > 0 && text[at - 1] !== '\n' && !remove);
      const insert = remove ? '' : prefix(kind === 'bullet' ? kind : style.value, i + 1);
      return { start: at - space, end: at + (m?.[0].length || 0), insert: (newline ? '\n' : '') + insert };
    });
    if (kind !== 'style' && !remove && end < text.length && text[end] !== '\n' && text[end - 1] !== '\n')
      edits.push({ start: end, end, insert: '\n' });
    apply(edit, runs, edits, end + edits.reduce((n, e) => n + e.insert.length + e.start - e.end, 0));
  }

  window.addEventListener('keydown', e => {
    const edit = state.editing;
    if (!edit || e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || !edit.editable.contains(e.target)) return;
    const { text, runs } = read(edit);
    const range = edit.locked ? api.range(edit.editable) : freeRange(edit.editable);
    const pos = range?.start ?? api.caret(edit.editable);
    if (pos < 0) return;
    const before = text.slice(0, pos);
    const lines = before.split('\n');
    const line = lines.at(-1);
    const m = line.match(marker);
    if (!m) return;
    const prev = lines.at(-2)?.match(marker);
    const current = sequence(m, prev && sequence(prev));
    if (!current) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const empty = line === m[0] && (!text[pos] || text[pos] === '\n');
    const { format, sep } = current;
    let count = current.n + 1;
    const insert = empty ? '' : '\n' + prefix(format, count, sep);
    const start = empty ? pos - line.length : pos;
    const end = range?.end ?? pos;
    const edits = [{ start, end, insert }];
    if (!empty && format !== 'bullet') {
      let at = text.indexOf('\n', end);
      while (at >= 0) {
        const next = text.slice(at + 1).match(marker);
        if (!next || next[1] !== prefix(format, count, sep).trim()) break;
        edits.push({ start: at + 1, end: at + 1 + next[0].length, insert: prefix(format, ++count, sep) });
        at = text.indexOf('\n', at + 1);
      }
    }
    apply(edit, runs, edits, start + insert.length);
  }, true);
  return list;
}
