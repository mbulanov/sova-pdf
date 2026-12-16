// Packages Sova PDF for macOS (arm64, x64) and Windows (x64) into dist/.
// Usage: node scripts/package.mjs [darwin-arm64 darwin-x64 win32-x64]
import { packager } from '@electron/packager';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'Sova PDF';
const ELECTRON = '45.6.2';

for (const dir of ['site', 'vendor']) {
  if (!fs.existsSync(path.join(ROOT, dir))) {
    console.error(`${dir}/ is missing: run "npm run fetch" first`);
    process.exit(1);
  }
}

const targets = process.argv.slice(2).length
  ? process.argv.slice(2).map(t => t.split('-'))
  : [['darwin', 'arm64'], ['darwin', 'x64'], ['win32', 'x64']];

// Only main.js, skin.js and package.json go into app.asar (the app has no
// runtime dependencies); site/, vendor/, skin/, NOTICE, FONTS, LibreOffice's
// licence document and LICENSE are copied next to it as extra resources.
const KEEP = new Set(['', '/main.js', '/skin.js', '/package.json']);
const ignore = p => !KEEP.has(p);

for (const [platform, arch] of targets) {
  const paths = await packager({
    dir: ROOT,
    name: NAME,
    executableName: platform === 'win32' ? NAME : undefined,
    platform,
    arch,
    out: path.join(ROOT, 'dist'),
    overwrite: true,
    asar: true,
    prune: true,
    electronVersion: ELECTRON,
    appBundleId: 'com.mbulanov.sovapdf',
    appCategoryType: 'public.app-category.productivity',
    icon: path.join(ROOT, 'build', platform === 'win32' ? 'icon.ico' : 'icon.icns'),
    extraResource: ['site', 'vendor', 'skin', 'build/NOTICE.txt', 'build/FONTS.txt', 'build/LibreOffice-LICENSE.html', 'LICENSE'].map(p => path.join(ROOT, p)),
    ignore,
    win32metadata: { CompanyName: 'Umio', FileDescription: NAME, ProductName: NAME },
  });
  console.log(`${platform}-${arch}:`, paths.join(', '));
}
