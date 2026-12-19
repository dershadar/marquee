// Loaded before the app in the desktop and Android apps, and in the hosted copy (watch/) for Macs
// and iPhones. None of these has the PHP helpers (guide.php, tmdb.php, sports.php, account.php), so those requests
// are answered by js/native/vserver.js inside the app instead. proxy.php is answered by the app shell, or by
// site/watch/proxy.php for the hosted copy, whose index.php adds the mq-key meta tag that marks it.
(function () {
  const cap = window.Capacitor;
  const native = window.MQ_NATIVE || (cap && cap.isNativePlatform && cap.isNativePlatform() ? 'android' : '');
  const hosted = !native && !!document.querySelector('meta[name=mq-key]');
  tvLayout(native);
  if (!native && !hosted) return;
  if (native) {
    window.MQ_NATIVE = native;
    document.documentElement.classList.add('native', 'native-' + native);
  } else {
    window.MQ_HOSTED = true;
    document.documentElement.classList.add('hosted');
  }
  const origFetch = window.fetch.bind(window);
  window.MQ_FETCH = origFetch;
  const EP = /\/(guide|tmdb|sports|account)\.php$/;
  let vs = null;
  window.fetch = async function (input, init) {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw, location.href);
    if (u.origin === location.origin && EP.test(u.pathname)) {
      vs = vs || import('./vserver.js');
      return (await vs).handle(u, init || {});
    }
    return origFetch(input, init);
  };

  // TV boxes (the Android app asks the system, see DevicePlugin.java). A TV's WebView is usually only
  // 960 CSS pixels wide, which makes the desktop layout huge, so the page is laid out wider and scaled
  // down to fit. Settings > Screen size picks how wide. Add ?tv=1 to the address to try it on a computer.
  function tvLayout(native) {
    const q = /[?&]tv=([01])/.exec(location.search);
    let tv = false;
    try {
      if (q) localStorage.setItem('mq.tv', q[1]);
      // An explicit choice (?tv=1 or ?tv=0, remembered) wins everywhere, so TV mode can be tried on a phone too.
      const forced = localStorage.getItem('mq.tv');
      tv = forced === '1' || (forced !== '0' && native === 'android' && !!(window.MQAndroid && window.MQAndroid.isTv()));
    } catch (e) { /* storage blocked */ }
    if (!tv) return;
    window.MQ_TV = true;
    document.documentElement.classList.add('tv', 'kbd-nav');
    const WIDTHS = { small: 1600, medium: 1280, large: 0 };
    let size = 'medium';
    try { size = localStorage.getItem('mq.tvSize') || size; } catch (e) { /* storage blocked */ }
    const want = WIDTHS[size] ?? WIDTHS.medium;
    const meta = document.querySelector('meta[name=viewport]');
    if (meta && want && Math.min(innerWidth, screen.width || innerWidth) < want) meta.content = `width=${want}, user-scalable=no, viewport-fit=cover`;
    window.MQ_TV_SIZE = size;
    window.MQ_SET_TV_SIZE = (s) => { try { localStorage.setItem('mq.tvSize', s); } catch (e) { /* storage blocked */ } location.reload(); };
  }
})();
