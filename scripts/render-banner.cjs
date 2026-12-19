// Renders assets/banner.html to the Android TV launcher banner. Run with: npx electron scripts/render-banner.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'android', 'app', 'src', 'main', 'res', 'drawable-xhdpi', 'banner.png');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 640, height: 360, show: false, useContentSize: true, webPreferences: { offscreen: true } });
  await win.loadFile(path.join(root, 'assets', 'banner.html'));
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 100)))');
  await new Promise((r) => setTimeout(r, 300));
  const img = (await win.webContents.capturePage()).resize({ width: 640, height: 360, quality: 'best' });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, img.toPNG());
  console.log('Wrote ' + out);
  app.quit();
});
