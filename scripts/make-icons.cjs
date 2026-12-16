// Builds the app icons from the approved Sova PDF mark (MagicPath "Sova PDF ·
// Identity", app icon tile: owl #f6f5f1 on pine #356657, face #356657).
// Writes build/icon.svg and build/icon-win.svg (sources), build/icon.icns
// (macOS, needs iconutil) and build/icon.ico (Windows, PNG entries).
// Run on a Mac: npx electron scripts/make-icons.cjs
'use strict';

const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BUILD = path.join(__dirname, '..', 'build');

// The mark, unchanged: viewBox 0 0 80 80 (see skin/header.html).
const OWL = (face) => '<path d="M5 7Q5 3 9 5L24 12Q40 6 56 12L71 5Q75 3 75 7V51H61Q50 51 50 62V75H39C19 75 5 61 5 41Z"/>'
  + '<path d="M55 74V63Q55 56 62 56H74Z"/>'
  + `<path fill="${face}" d="M13 34C13 21 25 15 40 27C55 15 67 21 67 34C67 45 57 49 48 46L40 55L32 46C23 49 13 45 13 34Z"/>`
  + '<circle cx="27" cy="34" r="6.5"/><circle cx="53" cy="34" r="6.5"/>';

// The Identity tile is 108 px with radius 26 and an 86 px owl, a soft drop
// shadow (0 3px 5px #20212620) and a top inner highlight (inset 0 1px 1px
// #ffffff40). `tile` is its size on a `canvas`-sized icon; the rest scales.
function iconSvg(canvas, tile) {
  const k = tile / 108;
  const at = (canvas - tile) / 2;
  const owl = 86 * k;
  const r = 26 * k;
  const rect = (dy, extra) => `<rect x="${at}" y="${at + dy}" width="${tile}" height="${tile}" rx="${r}" ${extra}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas} ${canvas}" width="${canvas}" height="${canvas}">
<defs>
<filter id="shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="${3 * k}" stdDeviation="${2.5 * k}" flood-color="#202126" flood-opacity="0.125"/></filter>
<filter id="soft"><feGaussianBlur stdDeviation="${0.5 * k}"/></filter>
<mask id="highlight">${rect(0, 'fill="#fff"')}${rect(k, 'fill="#000" filter="url(#soft)"')}</mask>
</defs>
${rect(0, 'fill="#356657" filter="url(#shadow)"')}
${rect(0, 'fill="#fff" fill-opacity="0.25" mask="url(#highlight)"')}
<g fill="#f6f5f1" transform="translate(${at + (tile - owl) / 2} ${at + (tile - owl) / 2}) scale(${owl / 80})">${OWL('#356657')}</g>
</svg>
`;
}

async function render(svg, size) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sova-icon-'));
  fs.writeFileSync(path.join(dir, 'icon.svg'), svg);
  fs.writeFileSync(path.join(dir, 'icon.html'), `<html><body style="margin:0;background:transparent;overflow:hidden"><img width="${size}" height="${size}" src="icon.svg"></body></html>`);
  const win = new BrowserWindow({ width: size, height: size, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  await win.loadFile(path.join(dir, 'icon.html'));
  await new Promise(r => setTimeout(r, 300));
  let image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  win.destroy();
  if (image.getSize().width !== size) image = image.resize({ width: size, height: size, quality: 'best' });
  return image;
}

// ICO with PNG-compressed entries (supported since Windows Vista).
function ico(pngs) {
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(([size, png], i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(png.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...pngs.map(([, png]) => png)]);
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  // macOS: Apple's grid puts an 824 px body on a 1024 px canvas.
  const macSvg = iconSvg(1024, 824);
  // Windows: the tile fills the square, with room for its shadow.
  const winSvg = iconSvg(256, 240);
  fs.writeFileSync(path.join(BUILD, 'icon.svg'), macSvg);
  fs.writeFileSync(path.join(BUILD, 'icon-win.svg'), winSvg);

  const mac = await render(macSvg, 1024);
  const set = fs.mkdtempSync(path.join(os.tmpdir(), 'sova-icon-')) + '/icon.iconset';
  fs.mkdirSync(set);
  for (const size of [16, 32, 128, 256, 512]) {
    fs.writeFileSync(`${set}/icon_${size}x${size}.png`, mac.resize({ width: size, quality: 'best' }).toPNG());
    fs.writeFileSync(`${set}/icon_${size}x${size}@2x.png`, mac.resize({ width: size * 2, quality: 'best' }).toPNG());
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(BUILD, 'icon.icns')]);
  fs.writeFileSync(path.join(BUILD, 'icon-1024.png'), mac.toPNG());

  const win = await render(winSvg, 256);
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  fs.writeFileSync(path.join(BUILD, 'icon.ico'), ico(sizes.map(s => [s, (s === 256 ? win : win.resize({ width: s, quality: 'best' })).toPNG()])));
  console.log('icons written to', BUILD);
  app.quit();
}).catch(err => {
  console.error(err);
  app.exit(1);
});
