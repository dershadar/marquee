// Update check for the desktop and Android apps: asks GitHub for the latest release of RELEASES_REPO once per launch
// and, when it is newer than this build, says so and shows where to get it. The website is always current, so it
// never runs there.
import { APP_VERSION } from './version.js';
import { RELEASES_REPO } from './config.js';
import { toast, esc } from '../util.js';
import { modal } from '../ui.js';
import { b64url } from '../net.js';

const newer = (a, b) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

/** The newest release's version, or '' when GitHub can't be reached. */
async function latestVersion() {
  // Through the app's own proxy.php, like every other outside request.
  const r = await fetch('proxy.php?u=' + b64url(`https://api.github.com/repos/${RELEASES_REPO}/releases/latest`), { cache: 'no-store' });
  if (!r.ok) return '';
  const v = String((await r.json())?.tag_name || '').replace(/^v/, '');
  return /^\d+\.\d+\.\d+$/.test(v) ? v : '';
}

export async function checkForUpdate() {
  const native = window.MQ_NATIVE;
  if (!native || !RELEASES_REPO) return;
  try {
    const v = await latestVersion();
    if (!v || !newer(v, APP_VERSION)) return;
    toast(`Marquee ${v} is available`, { action: native === 'android' ? 'Update' : 'Details', ms: 15000, onAction: () => showUpdate(v, native) });
  } catch { /* offline or GitHub unreachable: try again next launch */ }
}

/** Settings → App → Check for updates. */
export async function checkNow() {
  const native = window.MQ_NATIVE;
  if (!native || !RELEASES_REPO) return;
  toast('Checking for updates…');
  let v = '';
  try { v = await latestVersion(); } catch { /* shown below */ }
  if (!v) return toast('Could not reach GitHub. Check the internet connection and try again.');
  if (!newer(v, APP_VERSION)) return toast(`You have the latest version (${APP_VERSION})`);
  showUpdate(v, native);
}

const fileFor = (native) => (native === 'android' ? 'Marquee.apk' : 'Marquee-Setup.exe');
const linkFor = (native) => `https://github.com/${RELEASES_REPO}/releases/latest/download/${fileFor(native)}`;

function showUpdate(version, native) {
  const url = linkFor(native);
  // Android downloads the APK itself and opens the installer: on TV boxes the Downloader app often fails.
  const act = native === 'android'
    ? '<button class="btn primary" type="button" id="updGo">Download and install</button>'
    : `<a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">Download</a>`;
  modal(`<span class="eyebrow">Update available</span>
    <h2>Marquee ${esc(version)}</h2>
    <p>You have ${esc(APP_VERSION)}. ${native === 'android' ? 'Marquee downloads the new version and opens the installer; choose Install (or Update) there.' : 'Download the new version and install it over this one.'} Your profiles, lists and sign-in are kept.</p>
    <div class="upd-bar" id="updBar" hidden><span id="updFill"></span></div>
    <p class="muted" id="updMsg" style="overflow-wrap:anywhere">${esc(url.replace(/^https:\/\//, ''))}</p>
    <div class="row">${act}<button class="btn" type="button" data-close>Later</button></div>`);
  document.getElementById('updGo')?.addEventListener('click', () => installAndroid(url));
  document.getElementById('updGo')?.focus();
}

async function installAndroid(url) {
  const go = document.getElementById('updGo'), msg = document.getElementById('updMsg'), bar = document.getElementById('updBar'), fill = document.getElementById('updFill');
  const say = (s) => { if (msg) msg.textContent = s; };
  const onProgress = (e) => {
    const { got = 0, total = 0 } = e.detail || e || {};
    if (bar) bar.hidden = false;
    if (fill && total) fill.style.width = Math.round((got / total) * 100) + '%';
    say(`Downloading… ${(got / 1e6).toFixed(1)}${total ? ` of ${(total / 1e6).toFixed(1)}` : ''} MB`);
  };
  window.addEventListener('mqupdate', onProgress);
  if (go) go.disabled = true;
  say('Downloading…');
  try {
    await window.Capacitor.nativePromise('MQDevice', 'installUpdate', { url });
    say('Downloaded. Choose Install (or Update) on the next screen.');
  } catch (e) {
    say(e?.code === 'permission'
      ? 'Android needs your permission first: turn on "Allow from this source" for Marquee on the screen that opened, come back, and choose Download and install again.'
      : (e?.message || 'The download failed.') + ' You can also type the link into the Downloader app.');
    if (bar) bar.hidden = true;
  } finally {
    window.removeEventListener('mqupdate', onProgress);
    if (go) { go.disabled = false; go.focus(); }
  }
}
