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

export async function checkForUpdate() {
  const native = window.MQ_NATIVE;
  if (!native || !RELEASES_REPO) return;
  try {
    // Through the app's own proxy.php, like every other outside request.
    const r = await fetch('proxy.php?u=' + b64url(`https://api.github.com/repos/${RELEASES_REPO}/releases/latest`), { cache: 'no-store' });
    if (!r.ok) return;
    const v = String((await r.json())?.tag_name || '').replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+$/.test(v) || !newer(v, APP_VERSION)) return;
    toast(`Marquee ${v} is available`, { action: 'Details', ms: 15000, onAction: () => showUpdate(v, native) });
  } catch { /* offline or GitHub unreachable: try again next launch */ }
}

function showUpdate(version, native) {
  const file = native === 'android' ? 'Marquee.apk' : 'Marquee-Setup.exe';
  const url = `https://github.com/${RELEASES_REPO}/releases/latest/download/${file}`;
  const where = native === 'android' ? 'On a TV, type this address into the <b>Downloader</b> app; on a phone, open it in your browser.' : '';
  modal(`<span class="eyebrow">Update available</span>
    <h2>Marquee ${esc(version)}</h2>
    <p>You have ${esc(APP_VERSION)}. Download the new version and install it over this one. ${where}</p>
    <p style="word-break:break-all"><a href="${esc(url)}" target="_blank" rel="noopener"><b>${esc(url.replace(/^https:\/\//, ''))}</b></a></p>
    <p>Your profiles, lists and sign-in are kept.</p>
    <div class="row"><button class="btn" type="button" data-close>OK</button></div>`);
}
