// MAIN-world agent. Runs in every frame of every page, idle until "armed" by the background
// (only in the tab the groupwatching room is watching). Finds the main <video>, reports its state,
// obeys play/pause/seek, and reports clicks on the site's own controls as "user" actions.
(() => {
  if (window.__28agentLoaded) return;
  window.__28agentLoaded = true;

  let armed = false;
  let timer = null;
  let desiredPaused = null;   // null until the room sends its first command
  let lastSeekCmd = 0;
  const hooked = new WeakSet();

  const post = (type, data = {}) => window.postMessage({ __28agent: type, ...data }, '*');

  // Largest visible <video> in this frame.
  function findVideo() {
    let best = null, bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) { best = v; bestArea = area; }
    }
    return best ? { v: best, area: bestArea } : null;
  }

  // Netflix crashes (error M7375) if you set video.currentTime; use its internal player API instead.
  function netflixPlayer() {
    if (!location.hostname.endsWith('netflix.com')) return null;
    try {
      const vp = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
      const ids = vp.getAllPlayerSessionIds();
      const id = ids.find((s) => s.startsWith('watch')) || ids[0];
      return id ? vp.getVideoPlayerBySessionId(id) : null;
    } catch { return null; }
  }

  function hook(v) {
    if (hooked.has(v)) return;
    hooked.add(v);
    // Ignore anything until the room has given its first command (so a site's own autoplay
    // on load doesn't start the whole room). After that, events that disagree with what the
    // room asked for are the viewer clicking the site's own controls.
    v.addEventListener('play', () => {
      if (armed && desiredPaused === true) post('user', { action: 'play', t: curTime(v) });
    });
    v.addEventListener('pause', () => {
      if (armed && desiredPaused === false && !v.ended) post('user', { action: 'pause', t: curTime(v) });
    });
    v.addEventListener('seeked', () => {
      if (armed && desiredPaused !== null && Date.now() - lastSeekCmd > 2000) post('user', { action: 'seek', t: curTime(v) });
    });
  }

  function curTime(v) {
    const nf = netflixPlayer();
    if (nf) { try { return nf.getCurrentTime() / 1000; } catch {} }
    return v.currentTime;
  }
  function duration(v) {
    const nf = netflixPlayer();
    if (nf) { try { return nf.getDuration() / 1000; } catch {} }
    return Number.isFinite(v.duration) ? v.duration : 0;
  }

  function report() {
    const f = findVideo();
    if (!f) { post('status', { status: { hasVideo: false } }); return; }
    const v = f.v;
    hook(v);
    post('status', {
      status: {
        hasVideo: true,
        area: f.area,
        time: curTime(v),
        duration: duration(v),
        paused: v.paused,
        buffering: !v.ended && !v.error && (v.readyState < 3 || v.seeking),
        url: location.href,
        title: document.title,
        at: Date.now(),
      },
    });
  }

  function arm(on) {
    armed = on;
    clearInterval(timer);
    timer = null;
    if (on) { timer = setInterval(report, 250); report(); }
    else desiredPaused = null;
  }

  function run(c) {
    if (c.action === 'arm') return arm(true);
    if (c.action === 'disarm') return arm(false);
    if (!armed) return;
    if (c.action === 'rain') return rain(String(c.text || '').slice(0, 60), String(c.color || '#ffc23d'));
    const f = findVideo();
    if (!f) return;
    const v = f.v;
    const nf = netflixPlayer();
    if (c.action === 'play') {
      desiredPaused = false;
      if (nf) nf.play();
      else v.play()?.catch((e) => post('error', { msg: 'Video tab blocked autoplay — click the video there once. (' + e.name + ')' }));
    } else if (c.action === 'pause') {
      desiredPaused = true;
      nf ? nf.pause() : v.pause();
    } else if (c.action === 'seek') {
      lastSeekCmd = Date.now();
      if (desiredPaused === null) desiredPaused = v.paused;
      nf ? nf.seek(Math.round(c.t * 1000)) : (v.currentTime = c.t);
    }
    report();
  }

  // /makeitrain from the room: the words fall over this page (works in fullscreen too).
  // Web Animations only, no <style> tag, so sites with strict CSP still allow it.
  // *bold* _italic_ #big# (same markers as the chat)
  const FMT = /\*(?=\S)([^*\n]*?\S)\*|_(?=\S)([^_\n]*?\S)_|#(?=\S)([^#\n]*?\S)#/;
  function fmt(t) {
    const frag = document.createDocumentFragment();
    for (let m; (m = FMT.exec(t)); ) {
      if (m.index) frag.append(t.slice(0, m.index));
      const el = document.createElement('span');
      if (m[1] != null) el.style.fontWeight = '900'; else if (m[2] != null) el.style.fontStyle = 'italic'; else el.style.fontSize = '2em';
      el.appendChild(fmt(m[1] ?? m[2] ?? m[3])); frag.appendChild(el);
      t = t.slice(m.index + m[0].length);
    }
    if (t) frag.append(t);
    return frag;
  }
  function rain(text, color) {
    if (!text || !/^#[0-9a-f]{3,8}$/i.test(color)) return;
    const fs = document.fullscreenElement;
    const host = fs && fs.tagName !== 'VIDEO' ? fs : document.documentElement;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden';
    host.appendChild(box);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches, rnd = (a, b) => a + Math.random() * (b - a);
    let last = 0;
    for (let i = 0, n = text.length > 12 ? 24 : 36; i < n; i++) {
      const sp = document.createElement('span');
      sp.appendChild(fmt(text));
      sp.style.cssText = `position:absolute;left:${rnd(-5, 95)}%;top:-12vh;white-space:nowrap;font:900 ${rnd(20, 56) | 0}px/1 system-ui,sans-serif;color:${color};text-shadow:0 2px 8px #000a`;
      box.appendChild(sp);
      const delay = rnd(0, 2200), dur = rnd(2400, 4200);
      last = Math.max(last, delay + dur);
      sp.animate(reduce
        ? [{ opacity: 0, transform: `translateY(${rnd(20, 90)}vh)` }, { opacity: 1, offset: .3 }, { opacity: 0, transform: `translateY(${rnd(20, 90)}vh)` }]
        : [{ transform: `translate(0,0) rotate(${rnd(-25, 25)}deg)` }, { transform: `translate(${rnd(-8, 8)}vw,125vh) rotate(${rnd(-40, 40)}deg)` }],
        { duration: dur, delay, easing: 'cubic-bezier(.4,0,.8,.6)', fill: 'both' });
    }
    setTimeout(() => box.remove(), last + 200);
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.__28agent !== 'cmd') return;
    run(e.data.cmd);
  });

  post('loaded');
})();
