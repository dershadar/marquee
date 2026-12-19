// Publishes the built installers as a GitHub Release of the public repo (RELEASES_REPO in web/js/native/config.js):
// tag v<version>, with Marquee.apk and Marquee-Setup.exe under fixed names so the "latest" download links never change.
// Run after dist:win and android:apk, from main with everything committed and pushed. Needs the GitHub CLI (gh),
// signed in to the account that owns the repo.
// Before uploading it checks that no build carries the family's M3U link, because the releases are public.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const repo = fs.readFileSync(path.join(root, 'web', 'js', 'native', 'config.js'), 'utf8').match(/RELEASES_REPO = '([^']+)'/)?.[1];
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const fail = (msg) => { console.error(msg); process.exit(1); };

if (!repo) fail('RELEASES_REPO is not set in web/js/native/config.js.');
if (git('status', '--porcelain')) fail('Commit your changes first: releases are made from committed code.');
if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('Release from main (the merged code), not from a feature branch.');
git('fetch', 'origin', 'main');
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) fail('main differs from origin/main. Pull or push first.');

const files = {
  'Marquee.apk': { from: path.join(root, 'dist', `Marquee-${version}.apk`), min: 1 << 20, build: 'npm run android:apk' },
  'Marquee-Setup.exe': { from: path.join(root, 'dist', `Marquee Setup ${version}.exe`), min: 40 << 20, build: 'npm run dist:win' },
};
for (const [name, f] of Object.entries(files)) {
  if (!fs.existsSync(f.from)) fail(`Missing ${f.from} (for ${name}). Run ${f.build} first.`);
  // A failed electron-builder run can leave a small stub under the installer's name; never publish one.
  if (fs.statSync(f.from).size < f.min) fail(`${f.from} is only ${fs.statSync(f.from).size} bytes, so its build failed. Run ${f.build} again.`);
}

// No provider link may be in a public build. Every file of the web copy the APK was built from, and app.asar (stored
// uncompressed), are searched for the family's link (the file named by MARQUEE_SOURCE_FILE, or sourceFile in the
// gitignored local.json) and for any link that carries a username.
let local = {};
try { local = JSON.parse(fs.readFileSync(path.join(root, 'local.json'), 'utf8')); } catch { /* not set up */ }
let link = '';
try { link = String(JSON.parse(fs.readFileSync(process.env.MARQUEE_SOURCE_FILE || local.sourceFile, 'utf8')).link || '').trim(); } catch { /* not on this machine */ }
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const assets = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'public');
const asar = path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar');
if (!fs.existsSync(assets) || !fs.existsSync(asar)) fail('Build output to check is missing. Run npm run dist:win and npm run android:apk first.');
for (const file of [asar, ...walk(assets)]) {
  const data = fs.readFileSync(file);
  if (link && data.includes(link)) fail(`${file} contains the family M3U link. Remove it and rebuild before publishing.`);
  if (/[?&]username=[A-Za-z0-9]/.test(data.toString('latin1'))) fail(`${file} contains a link with a username in it. Remove it and rebuild before publishing.`);
}

const out = path.join(root, 'dist', 'release');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const [name, f] of Object.entries(files)) fs.copyFileSync(f.from, path.join(out, name));

const tag = `v${version}`;
const notes = `Marquee ${version}\n\n- Android phones and TV boxes: Marquee.apk. On a TV, type https://github.com/${repo}/releases/latest/download/Marquee.apk into the Downloader app.\n- Windows: Marquee-Setup.exe.\n\nInstall over the previous version; profiles, lists and sign-in are kept.`;
execFileSync('gh', ['release', 'create', tag, '--repo', repo, '--target', git('rev-parse', 'HEAD'), '--title', `Marquee ${version}`, '--notes', notes,
  ...Object.keys(files).map((n) => path.join(out, n))], { cwd: root, stdio: 'inherit' });
console.log(`\nReleased ${tag}: https://github.com/${repo}/releases/tag/${tag}`);
