// Sova PDF: completes fonts that a PDF embeds only in part (subsets) before
// BentoPDF's text editor opens the file.
//
// BentoPDF's editor keeps a line's embedded font for the text it already
// has, so a letter the document never used comes out as an empty box. Sova
// looks for the full version of the same font: one of the fonts LibreOffice
// ships inside the app (site/libreoffice-wasm/soffice.data.gz) or a font
// installed on the computer. When every letter the PDF already has keeps its
// glyph width in that font, the embedded font is replaced by the full one
// (cut down to Latin, Greek, Cyrillic and common signs), so the editor can
// type any of those letters in the same font.
//
// First version: Type0 fonts with TrueType outlines and Identity-H encoding
// (LibreOffice, Chrome, Skia and many invoice generators write these). Other
// font types are reported as "unsupported" for the editor's hint.
//
// For each opened document the module also keeps which fonts stay partial
// and the text set in each, for the Find & Replace check.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { PDFDocument, PDFDict, PDFArray, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream } = require('pdf-lib');

const N = s => PDFName.of(s);
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const num = x => (x instanceof PDFNumber ? x.asNumber() : undefined);
const nameOf = x => (x instanceof PDFName ? x.decodeText() : '');
const SUBSET = /^[A-Z]{6}\+/;
// Letters added to a completed font: Latin with its extensions, Greek,
// Cyrillic, punctuation, currency and letter-like signs (№, ™).
const RANGES = [[0x20, 0x7e], [0xa0, 0x24f], [0x370, 0x3ff], [0x400, 0x52f], [0x1e00, 0x1eff],
  [0x2010, 0x205e], [0x20a0, 0x20c0], [0x2100, 0x2153], [0x2190, 0x2199], [0x2212, 0x2212]];
const MAX_PDF = 80 * 1024 * 1024;

// ---------- Reading TrueType and OpenType files ----------

function tableDir(b, at) {
  const tables = {};
  const count = b.readUInt16BE(at + 4);
  for (let i = 0; i < count; i++) {
    const r = at + 12 + 16 * i;
    if (r + 16 > b.length) break;
    tables[b.toString('latin1', r, r + 4)] = { offset: b.readUInt32BE(r + 8), length: b.readUInt32BE(r + 12) };
  }
  return tables;
}

const utf16 = (b, at, len) => {
  let s = '';
  for (let i = 0; i + 1 < len; i += 2) s += String.fromCharCode(b.readUInt16BE(at + i));
  return s;
};

// Family, style, full and PostScript names (English Windows names first).
function readNames(b) {
  const got = {};
  if (!b || b.length < 6) return { family: '', style: '', full: '', ps: '' };
  const count = b.readUInt16BE(2);
  const store = b.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const r = 6 + 12 * i;
    if (r + 12 > b.length) break;
    const pid = b.readUInt16BE(r), eid = b.readUInt16BE(r + 2), lang = b.readUInt16BE(r + 4), id = b.readUInt16BE(r + 6);
    const len = b.readUInt16BE(r + 8), at = store + b.readUInt16BE(r + 10);
    if (![1, 2, 4, 6, 16, 17].includes(id) || at + len > b.length) continue;
    let s, rank;
    if (pid === 3 && (eid === 0 || eid === 1)) { s = utf16(b, at, len); rank = lang === 0x409 ? 4 : 3; }
    else if (pid === 0) { s = utf16(b, at, len); rank = 2; }
    else if (pid === 1 && eid === 0) { s = b.toString('latin1', at, at + len); rank = lang === 0 ? 1 : 0; }
    else continue;
    if (!got[id] || got[id].rank < rank) got[id] = { s, rank };
  }
  const v = id => (got[id]?.s || '').replace(/\0/g, '').trim();
  return { family: v(16) || v(1), style: v(17) || v(2), full: v(4), ps: v(6) };
}

// Faces in a font file or collection, read through `read(pos, len)` so that
// system fonts are scanned without loading whole files.
function scanFaces(read) {
  const head = read(0, 12);
  if (head.length < 12) return [];
  const sig = head.toString('latin1', 0, 4);
  let offsets = [0];
  if (sig === 'ttcf') {
    const n = Math.min(head.readUInt32BE(8), 64);
    const list = read(12, 4 * n);
    offsets = Array.from({ length: list.length >> 2 }, (_, i) => list.readUInt32BE(4 * i));
  } else if (![0x00010000, 0x74727565, 0x4f54544f].includes(head.readUInt32BE(0))) {
    return [];
  }
  const faces = [];
  offsets.forEach((offset, index) => {
    const h = read(offset, 12);
    if (h.length < 12) return;
    const tables = tableDir(read(offset, 12 + 16 * h.readUInt16BE(4)), 0);
    if (!tables.name || !tables.cmap) return;
    const os2 = tables['OS/2'] ? read(tables['OS/2'].offset, 10) : null;
    faces.push({
      index, offset, glyf: !!tables.glyf,
      fsType: os2 && os2.length >= 10 ? os2.readUInt16BE(8) : 0,
      ...readNames(read(tables.name.offset, tables.name.length)),
    });
  });
  return faces;
}

function readCmap(c) {
  const map = new Map();
  if (!c || c.length < 4) return map;
  let best = -1, score = 0;
  const n = c.readUInt16BE(2);
  for (let i = 0; i < n; i++) {
    const r = 4 + 8 * i;
    if (r + 8 > c.length) break;
    const pid = c.readUInt16BE(r), eid = c.readUInt16BE(r + 2), off = c.readUInt32BE(r + 4);
    if (off + 2 > c.length) continue;
    const fmt = c.readUInt16BE(off);
    const s = fmt === 12 && ((pid === 3 && eid === 10) || pid === 0) ? 3
      : fmt === 4 && ((pid === 3 && eid === 1) || pid === 0) ? 2 : 0;
    if (s > score) { score = s; best = off; }
  }
  if (best < 0) return map;
  if (c.readUInt16BE(best) === 4) {
    const segX2 = c.readUInt16BE(best + 6);
    const ends = best + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
    for (let s = 0; s < segX2; s += 2) {
      const end = c.readUInt16BE(ends + s), start = c.readUInt16BE(starts + s);
      const delta = c.readUInt16BE(deltas + s), ro = c.readUInt16BE(ranges + s);
      for (let code = start; code <= end && code !== 0xffff; code++) {
        let g = 0;
        if (ro === 0) g = (code + delta) & 0xffff;
        else {
          const at = ranges + s + ro + 2 * (code - start);
          if (at + 2 <= c.length) { g = c.readUInt16BE(at); if (g) g = (g + delta) & 0xffff; }
        }
        if (g) map.set(code, g);
      }
    }
  } else {
    const groups = c.readUInt32BE(best + 12);
    for (let i = 0; i < groups; i++) {
      const r = best + 16 + 12 * i;
      if (r + 12 > c.length) break;
      const a = c.readUInt32BE(r), z = c.readUInt32BE(r + 4), g = c.readUInt32BE(r + 8);
      for (let code = a; code <= z && code - a < 0x10000; code++) map.set(code, g + code - a);
    }
  }
  return map;
}

// A TrueType face (glyf outlines) loaded whole, for completing a PDF font.
function loadFace(buf, offset = 0) {
  const tables = tableDir(buf, offset);
  const t = tag => (tables[tag] ? buf.subarray(tables[tag].offset, tables[tag].offset + tables[tag].length) : null);
  const head = t('head'), hhea = t('hhea'), maxp = t('maxp'), hmtx = t('hmtx'), loca = t('loca'), glyf = t('glyf');
  if (!head || !hhea || !maxp || !hmtx || !loca || !glyf) return null;
  const numGlyphs = maxp.readUInt16BE(4), upem = head.readUInt16BE(18), longLoca = head.readInt16BE(50) === 1;
  const metrics = Math.max(1, hhea.readUInt16BE(34));
  const os2 = t('OS/2');
  return {
    t, glyf, numGlyphs, upem,
    cmap: readCmap(t('cmap')),
    names: readNames(t('name')),
    fsType: os2 && os2.length >= 10 ? os2.readUInt16BE(8) : 0,
    advance: gid => hmtx.readUInt16BE(4 * Math.min(gid, metrics - 1)),
    range: gid => (longLoca
      ? [loca.readUInt32BE(4 * gid), loca.readUInt32BE(4 * gid + 4)]
      : [2 * loca.readUInt16BE(2 * gid), 2 * loca.readUInt16BE(2 * gid + 2)]),
  };
}

// Glyphs a composite glyph is built from.
function components(face, gid) {
  const [a, z] = face.range(gid);
  const g = face.glyf;
  if (z - a < 12 || g.readInt16BE(a) >= 0) return [];
  const out = [];
  let p = a + 10, flags;
  do {
    flags = g.readUInt16BE(p);
    out.push(g.readUInt16BE(p + 2));
    p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
  } while (flags & 0x20 && p + 4 <= z);
  return out;
}

const checksum = b => {
  let s = 0;
  for (let i = 0; i < b.length; i += 4) s = (s + b.readUInt32BE(i)) >>> 0;
  return s;
};

function writeSfnt(tables) {
  const tags = Object.keys(tables).sort();
  let pow = 1, log = 0;
  while (pow * 2 <= tags.length) { pow *= 2; log++; }
  const header = Buffer.alloc(12 + 16 * tags.length);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(tags.length, 4);
  header.writeUInt16BE(16 * pow, 6);
  header.writeUInt16BE(log, 8);
  header.writeUInt16BE(16 * (tags.length - pow), 10);
  const body = [];
  let off = header.length;
  tags.forEach((tag, i) => {
    const data = tables[tag];
    const padded = Buffer.alloc((data.length + 3) & ~3);
    data.copy(padded);
    const r = 12 + 16 * i;
    header.write(tag, r, 'latin1');
    header.writeUInt32BE(checksum(padded), r + 4);
    header.writeUInt32BE(off, r + 8);
    header.writeUInt32BE(data.length, r + 12);
    body.push(padded);
    off += padded.length;
  });
  const font = Buffer.concat([header, ...body]);
  const headAt = font.readUInt32BE(12 + 16 * tags.indexOf('head') + 8);
  font.writeUInt32BE((0xb1b0afba - checksum(font)) >>> 0, headAt + 8);
  return font;
}

// cmap with one format 4 table (Basic Multilingual Plane).
function buildCmap(map) {
  const codes = [...map.keys()].filter(c => c < 0xffff).sort((a, b) => a - b);
  const segs = [];
  for (const c of codes) {
    const g = map.get(c);
    const last = segs[segs.length - 1];
    if (last && c === last.end + 1 && g === last.gid + (c - last.start)) last.end = c;
    else segs.push({ start: c, end: c, gid: g });
  }
  segs.push({ start: 0xffff, end: 0xffff, gid: 0, last: true });
  const n = segs.length, segX2 = 2 * n;
  let pow = 1, log = 0;
  while (pow * 2 <= n) { pow *= 2; log++; }
  const len = 16 + 8 * n;
  const f = Buffer.alloc(len);
  f.writeUInt16BE(4, 0);
  f.writeUInt16BE(len, 2);
  f.writeUInt16BE(segX2, 6);
  f.writeUInt16BE(2 * pow, 8);
  f.writeUInt16BE(log, 10);
  f.writeUInt16BE(segX2 - 2 * pow, 12);
  segs.forEach((s, i) => {
    f.writeUInt16BE(s.end, 14 + 2 * i);
    f.writeUInt16BE(s.start, 16 + segX2 + 2 * i);
    f.writeUInt16BE(s.last ? 1 : (s.gid - s.start) & 0xffff, 16 + 2 * segX2 + 2 * i);
  });
  const cmap = Buffer.alloc(12 + len);
  cmap.writeUInt16BE(1, 2);
  cmap.writeUInt16BE(3, 4);
  cmap.writeUInt16BE(1, 6);
  cmap.writeUInt32BE(12, 8);
  f.copy(cmap, 12);
  return cmap;
}

// The face with only `gids` (and the glyphs they are built from) kept.
// Glyph ids stay as they are; dropped glyphs become empty.
function subsetFace(face, gids, unicodes) {
  const keepAll = (face.fsType & 0x0100) !== 0; // the font's licence forbids subsetting
  const todo = [...gids];
  while (todo.length) {
    for (const c of components(face, todo.pop())) {
      if (c < face.numGlyphs && !gids.has(c)) { gids.add(c); todo.push(c); }
    }
  }
  const parts = [];
  const loca = Buffer.alloc(4 * (face.numGlyphs + 1));
  let pos = 0;
  for (let gid = 0; gid < face.numGlyphs; gid++) {
    loca.writeUInt32BE(pos, 4 * gid);
    if (!keepAll && !gids.has(gid)) continue;
    const [a, z] = face.range(gid);
    if (z <= a) continue;
    const data = face.glyf.subarray(a, z);
    const pad = (4 - (data.length % 4)) % 4;
    parts.push(data, Buffer.alloc(pad));
    pos += data.length + pad;
  }
  loca.writeUInt32BE(pos, 4 * face.numGlyphs);
  const head = Buffer.from(face.t('head'));
  head.writeUInt32BE(0, 8);
  head.writeInt16BE(1, 50);
  const post = Buffer.alloc(32);
  const oldPost = face.t('post');
  if (oldPost && oldPost.length >= 32) oldPost.copy(post, 0, 0, 32);
  post.writeUInt32BE(0x00030000, 0);
  const tables = {
    head, post,
    hhea: face.t('hhea'), maxp: face.t('maxp'), hmtx: face.t('hmtx'),
    loca, glyf: Buffer.concat(parts), cmap: buildCmap(unicodes),
  };
  for (const tag of ['OS/2', 'name', 'cvt ', 'fpgm', 'prep', 'gasp']) if (face.t(tag)) tables[tag] = face.t(tag);
  return writeSfnt(tables);
}

// ---------- Where full fonts come from ----------

function fontDirs() {
  const home = os.homedir();
  if (process.platform === 'darwin') return ['/System/Library/Fonts', '/Library/Fonts', path.join(home, 'Library', 'Fonts')];
  if (process.platform === 'win32') {
    const dirs = [path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts')];
    if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'));
    return dirs;
  }
  return ['/usr/share/fonts', '/usr/local/share/fonts', path.join(home, '.local', 'share', 'fonts'), path.join(home, '.fonts')];
}

function createFontSource(siteDir) {
  const scanned = new Map(); // file -> { key, faces }
  let bundled = null;
  const loaded = new Map(); // bundled file name -> Buffer

  // Installed fonts. Files seen before are read again only if they changed.
  function systemFaces() {
    const faces = [];
    const walk = (dir, depth) => {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (depth < 3) walk(p, depth + 1); continue; }
        if (!/\.(ttf|otf|ttc)$/i.test(e.name)) continue;
        let st;
        try { st = fs.statSync(p); } catch (_) { continue; }
        const key = `${st.mtimeMs}:${st.size}`;
        let hit = scanned.get(p);
        if (!hit || hit.key !== key) {
          let found = [];
          try {
            const fd = fs.openSync(p, 'r');
            try {
              found = scanFaces((pos, len) => {
                const b = Buffer.alloc(Math.max(0, Math.min(len, 4 * 1024 * 1024)));
                return b.subarray(0, fs.readSync(fd, b, 0, b.length, pos));
              });
            } finally { fs.closeSync(fd); }
          } catch (_) {}
          hit = { key, faces: found.map(f => ({ ...f, file: p })) };
          scanned.set(p, hit);
        }
        faces.push(...hit.faces);
      }
    };
    for (const d of fontDirs()) walk(d, 0);
    return faces;
  }

  // LibreOffice's data file is about 100 MB unpacked: stream through it and
  // hold one font at a time.
  async function unpackBundled(want, each) {
    const dir = path.join(siteDir, 'libreoffice-wasm');
    const js = fs.readFileSync(path.join(dir, 'soffice.js'), 'utf8');
    const re = /\{filename:"([^"]*\/fonts\/[^"]*\.(?:ttf|otf|ttc))",start:(\d+),end:(\d+)\}/g;
    const files = [];
    for (let m; (m = re.exec(js));) if (want(m[1])) files.push({ name: m[1], start: +m[2], end: +m[3] });
    files.sort((x, y) => x.start - y.start);
    if (!files.length) return;
    const stream = fs.createReadStream(path.join(dir, 'soffice.data.gz')).pipe(zlib.createGunzip());
    let pos = 0, i = 0, buf = null;
    try {
      for await (const chunk of stream) {
        const end = pos + chunk.length;
        while (i < files.length && files[i].start < end) {
          const f = files[i];
          buf ??= Buffer.alloc(f.end - f.start);
          const from = Math.max(f.start, pos), to = Math.min(f.end, end);
          if (to > from) chunk.copy(buf, from - f.start, from - pos, to - pos);
          if (f.end > end) break;
          each(f.name, buf);
          buf = null;
          i++;
        }
        pos = end;
        if (i >= files.length) break;
      }
    } finally {
      stream.destroy();
    }
  }

  // The fonts LibreOffice ships inside the app (Liberation, Carlito,
  // Caladea, DejaVu, Noto and others).
  async function bundledFaces() {
    if (bundled) return bundled;
    const found = [];
    try {
      await unpackBundled(() => true, (name, buf) => {
        for (const f of scanFaces((pos, len) => buf.subarray(pos, pos + len))) found.push({ ...f, bundled: name });
      });
    } catch (_) {}
    bundled = found;
    return bundled;
  }

  async function faceBytes(f) {
    if (!f.bundled) return fs.readFileSync(f.file);
    if (!loaded.has(f.bundled)) {
      try {
        await unpackBundled(name => name === f.bundled, (name, buf) => loaded.set(name, buf));
      } catch (_) {}
      while (loaded.size > 12) loaded.delete(loaded.keys().next().value);
    }
    return loaded.get(f.bundled) || null;
  }

  // Fonts for one opened file. Installed fonts are listed again for every
  // file, so a font installed while the app is open is found when the file
  // is opened again.
  function session() {
    let installed = null;
    // Faces whose name matches a PDF font name ("ArialMT", "Arial-BoldMT",
    // "LiberationSans", "MyriadPro-Regular"): installed fonts first.
    const find = async psName => {
      const strip = s => s.replace(/(psmt|mt|ps)$/, '');
      const want = norm(psName);
      const loose = strip(want);
      const matches = f => [f.ps, f.full, f.family + f.style, /^(regular|roman|book|normal)$/i.test(f.style) ? f.family : '']
        .some(n => { const k = norm(n); return k && (k === want || strip(k) === loose); });
      installed ??= systemFaces();
      return [...installed.filter(matches), ...(await bundledFaces()).filter(matches)];
    };
    return { find, bytes: faceBytes };
  }

  return { session };
}

// ---------- PDF fonts ----------

const bytesOf = stream => Buffer.from(stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents());

function parseToUnicode(text) {
  const map = new Map();
  const code = h => parseInt(h.replace(/\s/g, ''), 16);
  const str = h => {
    const x = h.replace(/\s/g, '');
    if (x.length <= 2) return x ? String.fromCharCode(parseInt(x, 16)) : '';
    let s = '';
    for (let i = 0; i + 3 < x.length; i += 4) s += String.fromCharCode(parseInt(x.slice(i, i + 4), 16));
    return s;
  };
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]*)>/g)) map.set(code(m[1]), str(m[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*(<[0-9A-Fa-f\s]*>|\[[^\]]*\])/g)) {
      const a = code(m[1]), z = code(m[2]);
      if (!(z >= a) || z - a > 0xffff) continue;
      if (m[3][0] === '[') {
        const list = [...m[3].matchAll(/<([0-9A-Fa-f\s]*)>/g)].map(x => str(x[1]));
        for (let c = a; c <= z && c - a < list.length; c++) map.set(c, list[c - a]);
      } else {
        const start = str(m[3].slice(1, -1));
        if (!start) continue;
        for (let c = a; c <= z; c++) map.set(c, start.slice(0, -1) + String.fromCharCode(start.charCodeAt(start.length - 1) + (c - a)));
      }
    }
  }
  return map;
}

function buildToUnicode(cid2uni) {
  const hex = s => {
    let h = '';
    for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0');
    return h.toUpperCase();
  };
  const items = [...cid2uni].sort((a, b) => a[0] - b[0]);
  let out = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n'
    + '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n'
    + '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    out += `${chunk.length} beginbfchar\n`
      + chunk.map(([c, s]) => `<${c.toString(16).padStart(4, '0').toUpperCase()}> <${hex(s)}>`).join('\n')
      + '\nendbfchar\n';
  }
  return out + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
}

function parseW(w) {
  const map = new Map();
  if (!(w instanceof PDFArray)) return map;
  for (let i = 0; i < w.size();) {
    const first = num(w.lookup(i));
    const next = w.lookup(i + 1);
    if (first === undefined) break;
    if (next instanceof PDFArray) {
      for (let j = 0; j < next.size(); j++) map.set(first + j, num(next.lookup(j)));
      i += 2;
    } else {
      const last = num(next), width = num(w.lookup(i + 2));
      if (last === undefined) break;
      for (let c = first; c <= last && c - first < 0x10000; c++) map.set(c, width);
      i += 3;
    }
  }
  return map;
}

// "MyriadPro-Bold" -> "Myriad Pro Bold", "ArialMT" -> "Arial", "FSTruman" -> "FS Truman".
function humanize(ps) {
  const words = s => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim();
  const [family, style = ''] = ps.replace(/(PSMT|MT|PS)$/, '').split(/[-,]/);
  return [words(family), words(style)].filter(Boolean).join(' ').replace(/ (Regular|Roman|Book|Normal)$/i, '');
}

const displayOf = names => [names.family, /^(Regular|Roman|Book|Normal)$/i.test(names.style) ? '' : names.style]
  .filter(Boolean).join(' ');

// Glyph ids in `face` for the CIDs the PDF font already uses, or null if the
// face does not match: a letter is missing or a width differs.
function matchCids(face, cids, toUni, widths, dw) {
  const letter = cid => { const s = toUni.get(cid); return s && [...s].length === 1 ? s.codePointAt(0) : null; };
  const uses = new Map();
  for (const cid of cids) { const u = letter(cid); if (u !== null) uses.set(u, (uses.get(u) || 0) + 1); }
  const viaCmap = new Map();
  for (const cid of cids) {
    const u = letter(cid);
    if (u === null) continue;
    const gid = face.cmap.get(u);
    if (!gid) return null;
    viaCmap.set(cid, gid);
  }
  // Many subsetters keep the font's own glyph ids as CIDs. Then every glyph,
  // including ligatures and alternates without a Unicode value of their own,
  // is found by its id.
  const identity = viaCmap.size > 0 && cids.every(c => c < face.numGlyphs)
    && [...viaCmap].every(([cid, gid]) => cid === gid || uses.get(letter(cid)) > 1);
  const cid2gid = new Map(), cid2uni = new Map();
  const seen = new Set();
  for (const cid of cids) {
    if (toUni.has(cid)) cid2uni.set(cid, toUni.get(cid));
    if (identity) { cid2gid.set(cid, cid); continue; }
    const gid = viaCmap.get(cid);
    // A glyph without a Unicode value, or two glyphs for one letter: which
    // glyph of the full font it is cannot be told.
    if (!gid || seen.has(gid)) return null;
    seen.add(gid);
    cid2gid.set(cid, gid);
  }
  for (const [cid, gid] of cid2gid) {
    const w = widths.has(cid) ? widths.get(cid) : toUni.has(cid) ? dw : null;
    if (w !== null && Math.abs(w - (face.advance(gid) * 1000) / face.upem) > 1.5) return null;
  }
  return { cid2gid, cid2uni, identity };
}

async function completeType0(doc, dict, desc, faces) {
  const ctx = doc.context;
  const fd = desc.lookup(N('FontDescriptor'));
  const toUni = parseToUnicode(bytesOf(dict.lookup(N('ToUnicode'))).toString('latin1'));
  const widths = parseW(desc.lookup(N('W')));
  const dw = num(desc.lookup(N('DW'))) ?? 1000;
  const oldMap = desc.lookup(N('CIDToGIDMap'));
  const cids = [];
  if (oldMap instanceof PDFRawStream) {
    const m = bytesOf(oldMap);
    for (let c = 1; 2 * c + 1 < m.length; c++) if (m.readUInt16BE(2 * c)) cids.push(c);
  } else {
    // Identity: CIDs are the glyph ids of the embedded font. Count the ones
    // with an outline or a Unicode value (subsetters often keep the original
    // numbering and leave the other glyphs empty).
    const sub = loadFace(bytesOf(fd.lookup(N('FontFile2'))));
    if (!sub) return { status: 'unsupported' };
    for (let c = 1; c < sub.numGlyphs; c++) {
      const [a, z] = sub.range(c);
      if (z > a || toUni.has(c)) cids.push(c);
    }
  }
  if (!cids.length) return { status: 'unsupported' };
  const ps = nameOf(dict.lookup(N('BaseFont'))).replace(SUBSET, '');
  let status = 'missing';
  for (const cand of await faces.find(ps)) {
    if (!cand.glyf) { status = 'unsupported'; continue; }
    // Licence bits in the font: 2 alone = restricted, 0x200 = bitmaps only.
    if (((cand.fsType & 0xf) === 2) || (cand.fsType & 0x200)) { status = 'restricted'; continue; }
    const bytes = await faces.bytes(cand);
    const face = bytes && loadFace(bytes, cand.offset);
    if (!face) continue;
    const plan = matchCids(face, cids, toUni, widths, dw);
    if (!plan) { status = 'unsupported'; continue; }
    const { cid2gid, cid2uni } = plan;
    const existing = new Set(cid2gid.keys());
    const have = new Set(cid2uni.values());
    let next = plan.identity ? face.numGlyphs : Math.max(...existing) + 1;
    for (const [a, z] of RANGES) {
      for (let u = a; u <= z; u++) {
        const s = String.fromCodePoint(u);
        const gid = face.cmap.get(u);
        if (!gid || have.has(s)) continue;
        const cid = plan.identity && !cid2gid.has(gid) ? gid : next++;
        if (cid > 0xffff) continue;
        cid2gid.set(cid, gid);
        cid2uni.set(cid, s);
        have.add(s);
      }
    }
    const unicodes = new Map();
    for (const [cid, s] of cid2uni) if ([...s].length === 1) unicodes.set(s.codePointAt(0), cid2gid.get(cid));
    const fontBytes = subsetFace(face, new Set([0, ...cid2gid.values()]), unicodes);
    const sorted = [...cid2gid.keys()].sort((a, b) => a - b);
    const map = Buffer.alloc(2 * (sorted[sorted.length - 1] + 1));
    for (const [c, g] of cid2gid) map.writeUInt16BE(g, 2 * c);
    const w = [];
    let run = null;
    for (const c of sorted) {
      const width = existing.has(c) ? widths.get(c) ?? dw : Math.round((face.advance(cid2gid.get(c)) * 1000) / face.upem);
      if (run && c === run.last + 1) { run.ws.push(width); run.last = c; } else { run = { first: c, last: c, ws: [width] }; w.push(run); }
    }
    // Drop the replaced streams so the saved file does not carry them along.
    for (const [owner, key] of [[fd, 'FontFile2'], [fd, 'CIDSet'], [desc, 'CIDToGIDMap'], [dict, 'ToUnicode']]) {
      const ref = owner.get(N(key));
      if (ref instanceof PDFRef) ctx.delete(ref);
      owner.delete(N(key));
    }
    fd.set(N('FontFile2'), ctx.register(ctx.flateStream(fontBytes, { Length1: fontBytes.length })));
    desc.set(N('CIDToGIDMap'), ctx.register(ctx.flateStream(map)));
    desc.set(N('W'), ctx.obj(w.flatMap(r => [r.first, r.ws])));
    dict.set(N('ToUnicode'), ctx.register(ctx.flateStream(Buffer.from(buildToUnicode(cid2uni), 'latin1'))));
    return { status: 'completed', display: displayOf(face.names) || humanize(ps), family: face.names.family, added: sorted.length - existing.size };
  }
  return { status };
}

// What Sova knows about a font of the document, and completion if possible.
async function inspectFont(doc, dict, faces) {
  const base = nameOf(dict.lookup(N('BaseFont')));
  const subtype = nameOf(dict.lookup(N('Subtype')));
  const ps = base.replace(SUBSET, '');
  const info = { ps, display: humanize(ps), subset: SUBSET.test(base), kind: subtype, status: 'unsupported' };
  let fd = dict.lookup(N('FontDescriptor'));
  let desc = null;
  if (subtype === 'Type0') {
    desc = dict.lookup(N('DescendantFonts'));
    desc = desc instanceof PDFArray ? desc.lookup(0) : null;
    fd = desc instanceof PDFDict ? desc.lookup(N('FontDescriptor')) : null;
  }
  const embedded = fd instanceof PDFDict && ['FontFile', 'FontFile2', 'FontFile3'].some(k => fd.has(N(k)));
  // The editor names a line's font by the names inside the embedded font
  // when it has them.
  try {
    const file = embedded && (fd.lookup(N('FontFile2')) || fd.lookup(N('FontFile3')));
    const bytes = file instanceof PDFRawStream ? bytesOf(file) : null;
    if (bytes && bytes.length > 12) {
      const tables = tableDir(bytes, 0);
      if (tables.name) info.inner = readNames(bytes.subarray(tables.name.offset, tables.name.offset + tables.name.length));
    }
  } catch (_) {}
  if (!embedded) { info.status = 'system'; return info; }
  if (!info.subset) { info.status = 'embedded'; return info; }
  if (subtype === 'Type0' && desc instanceof PDFDict
    && nameOf(desc.lookup(N('Subtype'))) === 'CIDFontType2'
    && fd.get(N('FontFile2')) instanceof PDFRef
    && nameOf(dict.lookup(N('Encoding'))) === 'Identity-H'
    && dict.lookup(N('ToUnicode')) instanceof PDFRawStream) {
    info.kind = 'type0-truetype';
    try { Object.assign(info, await completeType0(doc, dict, desc, faces)); } catch (_) { info.status = 'unsupported'; }
  }
  return info;
}

// ---------- Text set in each font (for the Find & Replace check) ----------

const CP1252 = Array.from({ length: 256 }, (_, i) => new TextDecoder('windows-1252').decode(Uint8Array.of(i)));
const GLYPHS = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'",
  parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', period: '.', slash: '/',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[',
  backslash: '\\', bracketright: ']', underscore: '_', quoteright: '’', quoteleft: '‘', endash: '–', emdash: '—',
};
const glyphChar = n => GLYPHS[n] ?? (/^[A-Za-z]$/.test(n) ? n
  : /^uni([0-9A-F]{4})$/.test(n) ? String.fromCharCode(parseInt(n.slice(3), 16))
    : /^u([0-9A-F]{4,6})$/.test(n) ? String.fromCodePoint(parseInt(n.slice(1), 16)) : '');

function decoderFor(dict) {
  const tu = dict.lookup(N('ToUnicode'));
  let map = null;
  try { if (tu instanceof PDFRawStream) map = parseToUnicode(bytesOf(tu).toString('latin1')); } catch (_) {}
  if (nameOf(dict.lookup(N('Subtype'))) === 'Type0') {
    return b => { let s = ''; for (let i = 0; i + 1 < b.length; i += 2) s += map?.get(b.readUInt16BE(i)) ?? ''; return s; };
  }
  const table = CP1252.slice();
  const enc = dict.lookup(N('Encoding'));
  const diffs = enc instanceof PDFDict ? enc.lookup(N('Differences')) : null;
  if (diffs instanceof PDFArray) {
    let code = 0;
    for (let i = 0; i < diffs.size(); i++) {
      const x = diffs.lookup(i);
      if (x instanceof PDFNumber) code = x.asNumber();
      else if (x instanceof PDFName && code < 256) table[code++] = glyphChar(x.decodeText());
    }
  }
  return b => { let s = ''; for (const x of b) s += map?.get(x) ?? table[x] ?? ''; return s; };
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([37, 40, 41, 47, 60, 62, 91, 93, 123, 125]);

// Calls onOp(operator, operands) for a content stream.
function lex(b, onOp) {
  const stack = [], arrays = [], dicts = [];
  let i = 0;
  const n = b.length;
  while (i < n) {
    const c = b[i];
    if (WS.has(c)) { i++; continue; }
    if (c === 37) { while (i < n && b[i] !== 10 && b[i] !== 13) i++; continue; }
    if (c === 40) {
      const out = [];
      let depth = 1;
      i++;
      while (i < n) {
        const ch = b[i++];
        if (ch === 92) {
          const e = b[i++];
          if (e === 110) out.push(10); else if (e === 114) out.push(13); else if (e === 116) out.push(9);
          else if (e === 98) out.push(8); else if (e === 102) out.push(12);
          else if (e >= 48 && e <= 55) {
            let v = e - 48;
            for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + (b[i++] - 48);
            out.push(v & 255);
          } else if (e === 13) { if (b[i] === 10) i++; } else if (e !== 10) out.push(e);
          continue;
        }
        if (ch === 40) depth++;
        else if (ch === 41 && --depth === 0) break;
        out.push(ch);
      }
      stack.push({ str: Buffer.from(out) });
      continue;
    }
    if (c === 60) {
      if (b[i + 1] === 60) { dicts.push(stack.length); i += 2; continue; }
      let j = i + 1, hex = '';
      while (j < n && b[j] !== 62) { if (!WS.has(b[j])) hex += String.fromCharCode(b[j]); j++; }
      i = j + 1;
      stack.push({ str: Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex') });
      continue;
    }
    if (c === 62) {
      if (b[i + 1] === 62) { stack.splice(dicts.pop() ?? stack.length); stack.push({ dict: true }); i += 2; } else i++;
      continue;
    }
    if (c === 91) { arrays.push(stack.length); i++; continue; }
    if (c === 93) { const arr = stack.splice(arrays.pop() ?? stack.length); stack.push({ arr }); i++; continue; }
    if (c === 123 || c === 125 || c === 41) { i++; continue; }
    let j = i + 1;
    while (j < n && !WS.has(b[j]) && !DELIM.has(b[j])) j++;
    const word = b.toString('latin1', c === 47 ? i + 1 : i, j);
    i = j;
    if (c === 47) { stack.push({ name: word }); continue; }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { stack.push(+word); continue; }
    if (word === 'BI') {
      // Inline image: skip its data up to "EI".
      let k = b.indexOf('ID', i);
      if (k < 0) break;
      k += 3;
      while (k < n && !(b[k] === 69 && b[k + 1] === 73 && WS.has(b[k - 1]) && (k + 2 >= n || WS.has(b[k + 2])))) k++;
      i = k + 2;
      stack.length = 0; arrays.length = 0; dicts.length = 0;
      continue;
    }
    if (arrays.length || dicts.length) { stack.push({ op: word }); continue; }
    onOp(word, stack.splice(0));
    if (stack.length > 10000) stack.length = 0;
  }
}

function indexText(doc, records) {
  const seen = new Set();
  const recordOf = (fonts, name) => {
    if (!(fonts instanceof PDFDict)) return null;
    const dict = fonts.lookup(N(name));
    if (!(dict instanceof PDFDict)) return null;
    let rec = records.get(dict);
    if (!rec) { rec = { info: null, text: '', chars: new Set() }; records.set(dict, rec); }
    if (!rec.decode) rec.decode = decoderFor(dict);
    return rec;
  };
  const run = (bytes, resources, depth) => {
    const fonts = resources instanceof PDFDict ? resources.lookup(N('Font')) : null;
    const xobjects = resources instanceof PDFDict ? resources.lookup(N('XObject')) : null;
    let font = null;
    const saved = [];
    const show = v => {
      if (!font || !v || !v.str) return;
      const s = font.decode(v.str);
      if (font.text.length < 4e6) font.text += s;
      for (const ch of s) font.chars.add(ch);
    };
    lex(bytes, (op, args) => {
      if (op === 'q') saved.push(font);
      else if (op === 'Q') font = saved.length ? saved.pop() : font;
      else if (op === 'Tf') font = args[0]?.name ? recordOf(fonts, args[0].name) : null;
      else if (op === 'Tj' || op === "'") show(args[args.length - 1]);
      else if (op === '"') show(args[2]);
      else if (op === 'TJ') { for (const x of args[0]?.arr || []) show(x); }
      else if (op === 'Do' && depth < 4 && args[0]?.name && xobjects instanceof PDFDict) {
        const xo = xobjects.lookup(N(args[0].name));
        if (xo instanceof PDFRawStream && nameOf(xo.dict.lookup(N('Subtype'))) === 'Form' && !seen.has(xo)) {
          seen.add(xo);
          try { run(bytesOf(xo), xo.dict.lookup(N('Resources')) || resources, depth + 1); } catch (_) {}
        }
      }
    });
  };
  for (const page of doc.getPages()) {
    try {
      const contents = page.node.Contents();
      const streams = contents instanceof PDFArray ? contents.asArray().map(r => doc.context.lookup(r)) : [contents];
      const bytes = Buffer.concat(streams.filter(Boolean).map(s => Buffer.concat([bytesOf(s), Buffer.from('\n')])));
      run(bytes, page.node.Resources(), 0);
    } catch (_) {}
  }
}

// ---------- Public API ----------

const FONT_TYPES = new Set(['Type0', 'TrueType', 'Type1', 'MMType1']);
const fold = (s, caseSensitive, noAccents) => {
  let x = caseSensitive ? s : s.toLowerCase();
  if (noAccents) x = x.normalize('NFD').replace(/\p{M}/gu, '');
  return x.replace(/\s+/g, '');
};

function createFontCompleter({ siteDir }) {
  const source = createFontSource(siteDir);
  const docs = new Map(); // document id -> partial fonts with their text
  let counter = 0;

  // Completes the partial fonts of a PDF. Returns { info, bytes }: bytes is
  // null when the file stays as it is.
  async function complete(input) {
    const id = String(++counter);
    const result = { info: { doc: id, changed: false, fonts: [] }, bytes: null };
    if (input.length > MAX_PDF) return result;
    // Saving a signed PDF again would break its signature even without edits.
    if (input.includes('/ByteRange')) { result.info.signed = true; return result; }
    let doc;
    try {
      doc = await PDFDocument.load(input, { updateMetadata: false, throwOnInvalidObject: false });
    } catch (_) { return result; } // encrypted or unreadable: BentoPDF handles it as before
    const faces = source.session();
    const records = new Map(); // font dictionary -> { info, text, chars }
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict) || !obj.has(N('BaseFont')) || !FONT_TYPES.has(nameOf(obj.lookup(N('Subtype'))))) continue;
      records.set(obj, { info: await inspectFont(doc, obj, faces), text: '', chars: new Set() });
    }
    try { indexText(doc, records); } catch (_) {}
    const fonts = [...records].filter(([, r]) => r.info);
    if (fonts.some(([, r]) => r.info.status === 'completed')) {
      const bytes = Buffer.from(await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false }));
      // Open the original if the rewritten file does not read back the same.
      try {
        const again = await PDFDocument.load(bytes, { updateMetadata: false });
        if (again.getPageCount() !== doc.getPageCount()) throw new Error('page count');
        result.info.changed = true;
        result.bytes = bytes;
      } catch (_) {
        for (const [, r] of fonts) {
          if (r.info.status !== 'completed') continue;
          r.info.status = 'unsupported';
          r.chars = new Set(r.text);
          r.reverted = true;
        }
      }
    }
    for (const [dict, r] of fonts) {
      if (r.info.status === 'completed' || r.reverted) continue;
      // Letters a partial font has: the ones it maps to Unicode and the ones
      // the document sets in it.
      try {
        const tu = dict.lookup(N('ToUnicode'));
        if (tu instanceof PDFRawStream) for (const s of parseToUnicode(bytesOf(tu).toString('latin1')).values()) for (const ch of s) r.chars.add(ch);
      } catch (_) {}
    }
    docs.set(id, fonts.map(([, r]) => r).filter(r => r.info.subset && r.info.status !== 'completed' && r.text).map(r => ({
      display: r.info.display, chars: r.chars, text: r.text,
    })));
    while (docs.size > 8) docs.delete(docs.keys().next().value);
    // A short list: it travels in a response header.
    result.info.fonts = fonts.slice(0, 200).map(([, r]) => ({
      display: r.info.display, status: r.info.status, kind: r.info.kind,
      keys: [...new Set([r.info.ps, r.info.display, r.info.family, r.info.inner?.family, r.info.inner?.full, r.info.inner?.ps]
        .map(norm).filter(Boolean))],
    }));
    return result;
  }

  // Letters of `repl` that a partial font cannot show, for each partial font
  // that sets the text being replaced.
  function check({ doc, find, repl, caseSensitive, noAccents }) {
    const fonts = docs.get(String(doc));
    const needle = fold(String(find || ''), caseSensitive, noAccents);
    if (!fonts || !needle || !repl) return [];
    const letters = [...new Set([...String(repl)].filter(ch => !/\s/.test(ch)))];
    const out = [];
    for (const f of fonts) {
      if (!fold(f.text, caseSensitive, noAccents).includes(needle)) continue;
      const missing = letters.filter(ch => !f.chars.has(ch));
      if (missing.length && !out.some(o => o.font === f.display)) out.push({ font: f.display, letters: missing });
    }
    return out;
  }

  return { complete, check };
}

module.exports = { createFontCompleter, humanize };
