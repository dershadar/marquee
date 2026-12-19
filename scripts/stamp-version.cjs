// Writes the version from package.json into web/js/native/version.js, so the app knows what it is running.
// Run by the build scripts; the Android versionCode/versionName come from package.json in android/app/build.gradle.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const write = (file, text) => { if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) fs.writeFileSync(file, text); };

write(path.join(root, 'web', 'js', 'native', 'version.js'),
  `// Written by scripts/stamp-version.cjs from package.json. Do not edit.\nexport const APP_VERSION = '${version}';\n`);
// Older versions wrote the family's M3U link here. No build carries one now.
fs.rmSync(path.join(root, 'web', 'js', 'native', 'source.js'), { force: true });

module.exports = { version };
