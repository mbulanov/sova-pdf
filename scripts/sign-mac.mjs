// Signs a packaged Sova PDF.app with a Developer ID Application identity:
// hardened runtime, Apple's timestamp, build/entitlements.mac.plist on every
// executable. Notarization happens later, on the dmg (scripts/release.sh).
// Usage: node scripts/sign-mac.mjs <path/to/Sova PDF.app> "<identity>"
import { sign } from '@electron/osx-sign';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [app, identity] = process.argv.slice(2);
if (!app || !identity) {
  console.error('usage: node scripts/sign-mac.mjs <app> <identity>');
  process.exit(2);
}
const entitlements = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'build', 'entitlements.mac.plist');

const resources = path.join(path.resolve(app), 'Contents', 'Resources') + path.sep;
await sign({
  app,
  identity,
  platform: 'darwin',
  // No provisioning profile and no entitlements derived from Info.plist:
  // the plist above is the whole list.
  preAutoEntitlements: false,
  // Resources holds no executable code (BentoPDF's site, fonts, app.asar):
  // the app's own signature seals it. Signing its nearly 5000 files one by one
  // only adds a timestamp request each.
  ignore: (file) => path.resolve(file).startsWith(resources),
  optionsForFile: () => ({ hardenedRuntime: true, entitlements }),
});
console.log(`signed ${app} with ${identity}`);
