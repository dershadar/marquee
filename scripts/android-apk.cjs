// Builds the signed release APK and copies it to dist/Marquee-<version>.apk for sideloading.
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const android = path.join(root, 'android');
const { version } = require(path.join(root, 'package.json'));
const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'inherit' });

// gradlew needs a JDK to start; fall back to the one Gradle is pinned to in ~/.gradle/gradle.properties.
if (!process.env.JAVA_HOME) {
  const props = path.join(require('node:os').homedir(), '.gradle', 'gradle.properties');
  const m = fs.existsSync(props) && fs.readFileSync(props, 'utf8').match(/^org\.gradle\.java\.home=(.+)$/m);
  if (m) process.env.JAVA_HOME = m[1].trim();
}

if (!fs.existsSync(path.join(android, 'keystore.properties'))) {
  console.error('android/keystore.properties is missing, so the APK would be unsigned and could not be installed.');
  process.exit(1);
}
require('./stamp-version.cjs');
run('npx cap sync android', root);
run(process.platform === 'win32' ? '.\\gradlew.bat assembleRelease' : './gradlew assembleRelease', android);

const out = path.join(root, 'dist', `Marquee-${version}.apk`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(path.join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), out);
console.log(`\nAPK ready: ${out}`);
