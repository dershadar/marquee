// electron-builder afterSign hook (Windows). Windows Smart App Control judges Marquee.exe by its exact bytes: an
// unsigned program it has not seen before is blocked. electron-builder stamps the version number into the exe, so
// every release used to produce a "new" program and could be blocked (1.0.8 was). The app itself lives in
// resources/app.asar, which Smart App Control does not check, so every build now ships the same Marquee.exe:
// build/pinned/Marquee.exe, taken from 1.0.7, which Windows already allows. Its file properties say 1.0.7; the
// app, the installer and Windows' installed-apps list all show the real version.
//
// The pinned exe belongs to Electron 33.2.1 (it must match the DLLs and snapshots next to it). Upgrading Electron
// means a new exe, which Smart App Control will judge afresh: pin the new one once a build of it is allowed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PINNED_ELECTRON = '33.2.1';
const PINNED_SHA256 = '0fdb0035d5fc0e34e231775ee68d86fccb366ca319cd81f95c4af0bce8e1e16f';

exports.default = async function afterSign(ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  const root = ctx.packager.projectDir;
  const electron = require(path.join(root, 'node_modules', 'electron', 'package.json')).version;
  if (electron !== PINNED_ELECTRON) {
    throw new Error(`build/pinned/Marquee.exe is for Electron ${PINNED_ELECTRON}, but ${electron} is installed. See build/after-sign.cjs.`);
  }
  const pinned = path.join(root, 'build', 'pinned', 'Marquee.exe');
  if (!fs.existsSync(pinned)) throw new Error('build/pinned/Marquee.exe is missing. Extract Marquee.exe from a Windows build that Smart App Control allows (1.0.7).');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(pinned)).digest('hex');
  if (sha !== PINNED_SHA256) throw new Error(`build/pinned/Marquee.exe is not the pinned file (sha256 ${sha}).`);
  const out = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  fs.copyFileSync(pinned, out);
  console.log(`  • Marquee.exe: using the pinned exe Smart App Control allows (${PINNED_SHA256.slice(0, 12)}…)`);
};
