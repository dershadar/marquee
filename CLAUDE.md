# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Marquee ("Marquee TV") is an IPTV player. The code and the desktop and Android builds are public (GitHub Releases of `RELEASES_REPO`), and the apps work only with a provider sign-in that each person enters themselves. Nothing that signs anyone in may go into the repo or a public build. One web front end (`web/`) ships as:

- a **Windows desktop app** (Electron), built into an NSIS installer;
- an **Android app** (Capacitor), installed by sideloading an APK on phones and TV boxes. It is not on the Play Store;
- a **Mac and iPhone/iPad web app**: a copy of `web/` served by a separate, private site (its PHP, including `watch/proxy.php`, is not in this repo), which people add to the Dock (Safari's File > Add to Dock) or Home Screen (Share > Add to Home Screen). Native Mac and iOS builds would need a Mac and, for iPhones, a paid Apple developer account, so there are none;
- a **website** with a PHP backend (`config.php`, `proxy.php`, `guide.php` and so on). That backend is not in this repo.

The source was recovered from a packaged build. `original-build/` holds that build untouched and is gitignored. There is no bundler, transpiler, linter or test suite. The front end is plain ES modules, served as-is. To check a change, run it (`npm start`, or serve `web/` in a browser). Without provider credentials, the welcome screen's "Try the demo" (`web/js/demo.js`) loads a library of free sample streams with a generated guide that exercises live TV, catch-up, sports, VOD, series and multiview.

## Git and releases

The repo is public. `main` is what is released and `staging` is where finished work collects. Never commit to either directly: branch from `staging` as `<type>/<short-description>` (`feature/`, `fix/`, `hotfix/`, `chore/`, `docs/`, `refactor/`), commit small with plain messages, and open a pull request into `staging` (a `hotfix/` goes into `main`). Merge `staging` into `main` to release. No AI or tool names in branches, commits or pull requests. Never force-push or rewrite pushed history. Secrets (provider links, keystore passwords, API keys other than the TMDB read token) never go in git.

## Commands

```bash
npm start                # run the desktop app from source
npm run dist:win         # build dist/Marquee Setup <version>.exe (and dist/win-unpacked/)
npm run android:sync     # copy web/ into the Android project (run after any web/ change)
npm run android:apk      # sync + signed release build -> dist/Marquee-<version>.apk (scripts/android-apk.cjs)
npm run release          # publish dist/ installers as GitHub Release v<version> (from main, after dist:win and android:apk)
npm run android:banner   # re-render the Android TV banner from assets/banner.html
```

`package.json` `version` is the single source of truth:
- `scripts/stamp-version.cjs` writes it to `web/js/native/version.js`, which is generated, so don't edit it by hand.
- `android/app/build.gradle` reads it for `versionName` and computes `versionCode` as major×10000 + minor×100 + patch.

To release, bump `version` (and run `node scripts/stamp-version.cjs`, committing `web/js/native/version.js` with it) and merge to `main`, then run `dist:win`, `android:apk` and `release`. `release` (`scripts/release.cjs`) refuses to publish from anything but a clean `main` that matches `origin/main`, refuses stub installers, and refuses any build that carries a provider link. It creates the GitHub Release `v<version>` on the public repo `RELEASES_REPO` (`web/js/native/config.js`) with `Marquee.apk` and `Marquee-Setup.exe` under fixed names, so `https://github.com/<repo>/releases/latest/download/Marquee.apk` is always the newest build (that's the address to type into Downloader on a TV). About 5 seconds after start, the desktop and Android apps ask GitHub's API for the latest release (through `proxy.php`) and, if it is newer, show a toast with that download address (`web/js/native/update.js`).

## Sign-in and profiles

No build carries a provider link: the code and every build are public, so each person enters their own sign-in (M3U link, provider login or the demo) on first run. `scripts/stamp-version.cjs` deletes any `web/js/native/source.js` left by older builds, which carried a family link. Installs that already have a sign-in saved keep it after updating. A new install (no sign-in and no profiles saved) opens on a first-run setup screen (`renderSetup` in `pages.js`, flag `mq.setup`) that asks for the viewer's name, their M3U link, an optional guide link and whether it is a kids profile, and stores them in the install's first profile and settings. "Sign in another way or try the demo" saves the name and goes to the regular welcome screen. When there is more than one profile, every launch asks "Who's watching?", with an Add profile option.

## Build machine

`local.json` at the repo root (gitignored) holds paths that exist only on the build PC. Today that is just `sourceFile`, the file with the family's old M3U link, which `release` searches the builds for (or set `MARQUEE_SOURCE_FILE`).

Android builds need JDK 21 and the Android SDK. On this machine the SDK is at `%LOCALAPPDATA%\Android\Sdk`, written in `android/local.properties` with forward slashes. Gradle is pinned to Microsoft OpenJDK 21 through `org.gradle.java.home` in `~/.gradle/gradle.properties`. Android Studio's bundled JDK 25 is too new for the project's Gradle 8.14. Gradle has to download from the network, so in a sandboxed shell it fails with `UnknownHostException` unless the sandbox is disabled.

Release APKs are signed only when `android/keystore.properties` exists (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`). That file and the keystore (`android/marquee-release.jks`) are gitignored, so they are backed up nowhere but this PC. Every update has to be signed with the same key, or Android won't install it over the existing app.

On Windows, electron-builder fails while unpacking its `winCodeSign` cache because the archive contains macOS symlinks. The fix is to extract that archive into `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\winCodeSign-2.6.0` while excluding `darwin/`. Smart App Control is enforced on this PC and sometimes blocks electron-builder from running the unsigned installer stub it uses to make the uninstaller. The error is `spawn UNKNOWN`, and the failed run leaves a ~160 KB file under the installer's name. Rerun `dist:win` until it finishes; `release.cjs` refuses to publish an installer under 40 MB. Smart App Control also judges the installed `Marquee.exe` by its exact bytes. electron-builder stamps the version into that file, so each release used to look like a new, unknown program, and 1.0.8 was blocked. `build/after-sign.cjs` now replaces it in every build with `build/pinned/Marquee.exe`, 1.0.7's exe, which Windows allows. That file is gitignored, 180 MB, and checked by SHA-256. It only works with Electron 33.2.1, which is why `electron` is pinned exactly. The app's code is in `app.asar`, which Smart App Control doesn't check. If you upgrade Electron, pin a new exe once a build of it is allowed.

## Architecture

The front end talks to "PHP endpoints" by relative URL. Each platform answers them differently:

| Endpoint | Website | Desktop | Android | Mac / iPhone (`watch/`) |
|---|---|---|---|---|
| `proxy.php` | PHP | `relay.cjs` (Node HTTP server on 127.0.0.1) | `ProxyWebViewClient.java` (intercepts WebView requests) | the private site's `watch/proxy.php` |
| `guide.php`, `tmdb.php`, `sports.php`, `account.php` | PHP | `web/js/native/vserver.js` | same JS | same JS |

- **`proxy.php`** fetches provider URLs (passed base64url-encoded in `?u=`) with a VLC user agent. It retries 5xx responses, passes `Range` through, rewrites HLS playlists so every segment and `URI="…"` points back through the proxy, and drops "decoy" variants (bandwidth below 0.25 × pixel count). `?health=1` returns `{ok, keyRequired, engine}`. `relay.cjs`, `android/app/src/main/java/com/marquee/tv/ProxyWebViewClient.java` and the private site's `watch/proxy.php` implement the same logic, so a fix to one must be made in the others.
- **`web/js/native/shim.js`** runs before the app. It detects a native shell (`window.MQ_NATIVE`, which `preload.cjs` sets to `'desktop'`, or the presence of Capacitor, which means `'android'`), adds `native` and `native-<platform>` classes to `<html>`, and patches `fetch` so the four PHP helper endpoints are answered by `vserver.js` inside the app. It does the same for the hosted copy (an `mq-key` meta tag), which sets `window.MQ_HOSTED` and the `hosted` class instead of `MQ_NATIVE`, so there's no Exit button or update check. iPhones have no MediaSource for mpegts.js, so `player.js` asks Xtream servers for `.m3u8` instead of `.ts` there, and full screen uses `video.webkitEnterFullscreen()`.
- **`web/js/native/config.js`** holds the native-only settings: the TMDB token, the XMLTV guide URLs, the guide window and `RELEASES_REPO`. `guideworker.js` streams and filters the very large `.xml.gz` guide files.
- **Desktop** (`main.cjs`): runs a single instance and starts `relay.cjs` on the first free port among 47821 to 47824. The port has to stay fixed, because saved IndexedDB and localStorage data is tied to that origin. External links open in the system browser, and the display is kept awake during playback.
- **Android** (`android/`): a Capacitor project with `webDir: web`. `MainActivity` installs `ProxyWebViewClient` and sends the Back button to `window.mqBack` in `main.js` (close the player, dialog or menu, go back a page, then on Home return to the rail), leaving the app only when that returns false. `MainActivity.dispatchKeyEvent` also hands the remote's OK (D-pad centre) to the page as Enter, because the WebView keeps OK for itself while a text box has focus; that is what lets OK on a text box open the on-screen keyboard (a WebView opens it only for the viewer's own key or touch, so don't open it from native code: `showSoftInput`/`restartInput` moved focus off the box). `spatialKey` turns Enter on a checkbox into a tick and on a drop-down into opening it, since Enter would otherwise send the form. To test this without a TV, install a debug build (`gradlew assembleDebug`) on an emulator, run `adb shell settings put secure show_ime_with_hard_keyboard 1`, set `localStorage mq.tv=1` through the WebView's DevTools port, and send `adb shell input keyevent KEYCODE_DPAD_CENTER`; `dumpsys input_method` shows `mInputShown`. `DevicePlugin` tells the page whether it is on a TV (`window.MQAndroid.isTv()`) before it loads, and does voice search: its `listen()` opens Android's speech recogniser, started by the Speak button on Search or by a remote's search/voice key (`MainActivity.dispatchKeyEvent`), and Assistant searches ("search Marquee for …") arrive as intents. `heard()` in `main.js` turns what was said into an action (tune a channel, open a page or title, or search). The manifest allows cleartext HTTP (providers are often plain http) and adds a `LEANBACK_LAUNCHER` entry for TV boxes. `android/app/src/main/assets/public/` is a generated copy of `web/`, so never edit it. App icons are generated from `assets/` with `npx @capacitor/assets generate --android`. The Android TV banner (`res/drawable-xhdpi/banner.png`, 640×360) is drawn in `assets/banner.html`; re-render it with `npm run android:banner`.

If `npm start` or `npx electron` reports "Electron failed to install correctly", the binary never unpacked. Extract `%LOCALAPPDATA%\electron\Cache\electron-v33.2.1-win32-x64.zip` into `node_modules/electron/dist/` and write `electron.exe` to `node_modules/electron/path.txt`.

Front-end modules (`web/js/`), all of which share the catalog state `C` from `catalog.js`:

- `main.js`: boot, routing, and all input handling.
- `morph.js`: pages are written as HTML strings and put on screen with `draw(v, html)`, which updates the page in place when the same page is drawn again (so focus, row scroll and loaded pictures survive). Use it instead of `innerHTML` for page views.
- `views.js`: section pages. `pages.js`: detail pages, dialogs, settings, sign-in and profiles. `components.js`: tiles and shelves.
- `catalog.js`: Xtream Codes and M3U loading, the XMLTV guide, and category classification. The apps open with the library saved in IndexedDB even when it is due a refresh, and `refreshLibrary()` in `main.js` fetches the new one in the background. Copies of a channel in the same category that differ only by quality or backup markers ("ESPN FHD", "ESPN (Backup)") are merged into one (`mergeVariants`); the others are kept as `alts`, which the player switches to when a stream fails or keeps freezing. `player.js`: live TV, VOD, catch-up, multiview and PiP, using the vendored `hls.min.js` and `mpegts.min.js`.
- `net.js`: provider requests through `proxy.php`. `server.js`: calls to the app's own helpers, which carry the `X-Src` and `X-Key` headers.
- `user.js`: settings and per-profile data. `meta.js`, `library.js`: TMDB data and IMDb-ID stream links. `guidesrv.js`, `guidematch.js`, `locals.js`: matching channels to the guide and grouping local stations. `sports.js`, `teams.js`, `avail.js`: ESPN data and checking whether VOD titles are actually available.
- `spatial.js`: D-pad and arrow-key focus navigation for TV remotes. Any new interactive element must be reachable with it. It also keeps focus on the same item when `render()` redraws a page, and returns to the item you left when you go Back.
- TV layout: on a TV, `shim.js` adds the `tv` class to `<html>` and widens the viewport (1280 CSS px by default, chosen in Settings > Screen size) so the whole interface is scaled down to fit; `.tv` rules at the end of `marquee.css` fit it to a 16:9 screen. Add `?tv=1` to the URL to preview the TV styling in a desktop browser (`?tv=0` turns it off; the viewport scaling itself only happens on a real TV).

Shared front-end code runs on every platform. Branch on `window.MQ_NATIVE`, `window.MQ_HOSTED` or the `native-*` and `hosted` classes rather than assuming one platform.
