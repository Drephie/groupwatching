// groupwatching client: synced player, chat, resizable layout, fullscreen layout, WebRTC call.
const $ = (s) => document.querySelector(s);
const socket = io({ autoConnect: false });

let myId = null;
let users = [];
let roomState = null;   // last state from server
let clockOffset = 0;    // serverTime - localTime (ms)
const serverNow = () => Date.now() + clockOffset;

// ======================================================================
// Players. Both expose the same interface; neither emits sync events —
// only our own controls talk to the server, so programmatic changes never echo.
// ======================================================================
const videoEl = $('#video');
videoEl.addEventListener('error', () => {
  if (player === htmlPlayer) return linkFailed(); // a link: say why on the stage
  setStatus('Video failed to load: ' + (videoEl.error?.message || 'unsupported or blocked URL'));
});
let hls = null;

// A direct link (.mp4 / .m3u8) that won't play: each viewer's stage says why and what to do instead.
// The browser fetches the video straight from its site; groupwatching never fetches or relays it,
// so a site that refuses other pages (signed links, no CORS) can't be fixed from here.
const vidFail = { on: false, tries: 0 };
videoEl.addEventListener('playing', () => { vidFail.tries = 0; });
const hostOfMedia = () => { try { return new URL(roomState?.media?.url).hostname; } catch { return 'the site'; } };

// The native player hides the reason: ask the site once for the first bytes to get its answer.
async function linkFailed() {
  if (vidFail.on || !roomState?.media) return;
  if (videoEl.error?.code === MediaError.MEDIA_ERR_DECODE) return showLinkFail('codec');
  const url = roomState.media.url;
  let code = 0;
  try { const r = await fetch(url, { headers: { Range: 'bytes=0-1' }, cache: 'no-store' }); code = r.status; r.body?.cancel(); } catch {}
  if (roomState?.media?.url !== url || player !== htmlPlayer) return;
  showLinkFail(code >= 400 ? code : code ? 'codec' : 0);
}

// why: an HTTP status, 0 (blocked / unreachable) or 'codec'
function showLinkFail(why) {
  vidFail.on = true;
  hls?.stopLoad();
  const host = hostOfMedia(), hlsLink = roomState?.media?.type === 'hls';
  const [title, cause, todo] =
    why === 401 || why === 403 ? ['The site refused the link', `${host} said no to this link (error ${why}). Links like this are signed for the site’s own page, often for one viewer and a few hours, so they don’t play anywhere else. It can even play for the person who copied it and fail for everyone else.`, 'own']
    : why === 404 || why === 410 ? ['The link has expired', `${host} says this link no longer exists (error ${why}). Signed stream links stop working after a while.`, 'own']
    : why === 'codec' ? ['This browser can’t play this video', 'The video arrived but its format isn’t one this browser plays.', 'codec']
    : why >= 500 ? ['The site isn’t answering', `${host} is having trouble (error ${why}). Try again in a minute.`, 'retry']
    : ['The site blocks other pages', `${host} doesn’t let other websites play this video, or it can’t be reached from here.`, 'own'];
  const tip = {
    own: (hlsLink ? 'Paste the link of the page the film plays on (not the .m3u8), choose ' : 'Paste the page link, choose ') + '“Player: own tab (extension)” and Load. Everyone then plays it in their own tab, still in sync. Or get a fresh link and load that.',
    codec: 'Try Chrome or Safari, or another version of the video.',
    retry: '',
  }[todo];
  const p = $('#vidErr'), msg = p.querySelector('.msg');
  const b = document.createElement('b'); b.textContent = title;
  msg.replaceChildren(b, cause, ...(tip ? [document.createElement('br'), document.createElement('br'), tip] : []));
  $('#vidErrExt').hidden = todo !== 'own';
  p.hidden = false;
  if (lastBufReport) bufTick(); // don't hold the room for a video that can't play here
}
function hideLinkFail() { vidFail.on = false; vidFail.tries = 0; $('#vidErr').hidden = true; }
$('#vidErrRetry').onclick = () => { if (player === htmlPlayer && roomState?.media) { htmlPlayer.load(roomState.media); applyState(roomState, true); } };
$('#vidErrExt').onclick = () => {
  $('#modeSel').value = 'ext';
  const u = $('#urlIn'); u.value = ''; u.placeholder = 'Paste the page link (not the .m3u8), then Load'; u.focus();
};

// hls.js: retry what can heal (a blip, a 5xx), give up at once on what can't (403/404: refused or expired)
function onHlsError(h, url, d) {
  if (!d.fatal || hls !== h || vidFail.on) return;
  const code = d.response?.code || 0;
  if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
    if (code >= 400 && code < 500) return showLinkFail(code);
    if (vidFail.tries++ < 3) {
      return setTimeout(() => {
        if (hls !== h) return;
        if (/manifest/i.test(d.details)) h.loadSource(url); else h.startLoad();
      }, 1500 * vidFail.tries);
    }
    return showLinkFail(code);
  }
  if (d.type === Hls.ErrorTypes.MEDIA_ERROR && vidFail.tries++ < 2) {
    if (vidFail.tries === 2) h.swapAudioCodec();
    return h.recoverMediaError();
  }
  showLinkFail(d.type === Hls.ErrorTypes.MEDIA_ERROR ? 'codec' : code);
}

const htmlPlayer = {
  load(media) {
    if (hls) { hls.destroy(); hls = null; }
    hideLinkFail();
    // hls.js wherever it runs (it reports why a stream fails); the browser's own HLS only as a fallback (iPhone)
    if (media.type === 'hls' && window.Hls?.isSupported()) {
      const h = hls = new Hls({ manifestLoadingMaxRetry: 1, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 3 });
      h.on(Hls.Events.ERROR, (_, d) => onHlsError(h, media.url, d));
      h.loadSource(media.url);
      h.attachMedia(videoEl);
    } else {
      videoEl.src = media.url;
    }
    videoEl.load();
  },
  unload() { hideLinkFail(); if (hls) { hls.destroy(); hls = null; } videoEl.removeAttribute('src'); videoEl.load(); },
  play() { if (vidFail.on) return Promise.resolve(); return videoEl.play().catch((e) => setStatus('Autoplay blocked — click ▶ once. (' + e.name + ')')); },
  pause() { videoEl.pause(); },
  seek(t) { videoEl.currentTime = t; },
  time() { return videoEl.currentTime || 0; },
  duration() { return videoEl.duration || 0; },
  paused() { return videoEl.paused; },
  // Buffering = not enough data to keep playing (or mid-seek). Works paused too.
  buffering() { return !vidFail.on && !!videoEl.currentSrc && !videoEl.error && !videoEl.ended && (videoEl.readyState < 3 || videoEl.seeking); },
  setVolume(v) { videoEl.volume = v; },
  setRate(r) { if (videoEl.playbackRate !== r) { videoEl.defaultPlaybackRate = r; videoEl.playbackRate = r; } },
};

// ======================================================================
// Own copy: a video file each person opens from their own computer (local.js). Nothing is uploaded;
// the room only knows the file's name, size and length. Same interface as the other players.
// ======================================================================
const LOCAL = window.GW_LOCAL;
const myFiles = new Map();       // "size:name" -> File opened on this page
const probed = new WeakMap();    // File -> Promise of its header info (tracks, codecs, length)
const probeOf = (f) => { if (!probed.has(f)) probed.set(f, LOCAL.probe(f).catch((e) => { console.warn('probe', e); return null; })); return probed.get(f); };
const soundEl = new Audio();     // plays decoded sound when the picture's own can't play in this browser
const own = { media: null, file: null, url: null, info: null, bridge: null, track: 0, handle: null, error: '' };
const ownKey = (m) => m.size + ':' + m.name;

function ownReset() {
  own.bridge?.stop(); own.bridge = null;
  if (own.url) URL.revokeObjectURL(own.url);
  own.url = null; own.file = null; own.info = null; own.track = 0; own.error = '';
  videoEl.muted = false;
  if (videoEl.getAttribute('src')) { videoEl.removeAttribute('src'); videoEl.load(); }
  $('#trackCtl').hidden = true;
}

const localPlayer = {
  load(media) {
    ownReset(); own.media = media; own.handle = null;
    const f = myFiles.get(ownKey(media));
    if (f) ownOpen(f); else ownFind(media);
    ownPanel();
  },
  unload() { ownReset(); own.media = null; own.handle = null; ownPanel(); },
  play() { if (own.file) return htmlPlayer.play(); },
  pause() { if (own.file) videoEl.pause(); },
  seek(t) { if (own.file) videoEl.currentTime = t; },
  // until this viewer opens their copy, follow the room's clock so nothing tries to "correct" it
  time: () => (own.file ? videoEl.currentTime || 0 : roomState ? targetPos(roomState) : 0),
  duration: () => videoEl.duration || own.media?.duration || 0,
  paused: () => !own.file || videoEl.paused,
  // 'pick' = still opening their copy: holds the room like buffering, said differently
  buffering() {
    if (!own.file) return 'pick';
    if (htmlPlayer.buffering()) return true;
    return !!own.bridge && !own.bridge.ready(videoEl.currentTime);
  },
  setVolume(v) { videoEl.volume = v; soundEl.volume = v; },
  setRate: htmlPlayer.setRate,
};

// A file this viewer opened for the room's video: check it's the same one, then play it.
async function ownOpen(file) {
  const m = own.media;
  if (!m || !file) return;
  if (file.size !== m.size) {
    own.error = `That file is ${LOCAL.sizeLabel(file.size)}, the room’s is ${LOCAL.sizeLabel(m.size)}. Open the same file as everyone else.`;
    return ownPanel();
  }
  myFiles.set(ownKey(m), file);
  ownReset();
  own.file = file;
  own.url = URL.createObjectURL(file);
  videoEl.src = own.url;
  videoEl.load();
  ownPanel();
  if (roomState) applyState(roomState, true); // straight to the room's spot
  const info = await probeOf(file);
  if (own.file !== file || !info) return;
  own.info = info;
  const sel = $('#trackSel');
  sel.replaceChildren(...info.audio.map((a, i) => new Option(a.label, i)));
  $('#trackCtl').hidden = info.audio.length < 2;
  if (info.audio.length && !info.audio[0].native) ownSound(0);
}

// Choose the sound: the picture's own (first track, when the browser plays it), or one decoded here.
async function ownSound(i) {
  own.bridge?.stop(); own.bridge = null; own.track = i;
  $('#trackSel').value = i;
  const tr = own.info?.audio[i];
  if (!tr || (i === 0 && tr.native)) { videoEl.muted = false; return; }
  videoEl.muted = true;
  soundEl.volume = videoEl.volume;
  const b = own.bridge = new LOCAL.AudioBridge(own.file, tr, soundEl, () => videoEl.currentTime);
  b.lastStart = Date.now();
  try { await b.start(videoEl.currentTime); }
  catch (e) { if (own.bridge === b) setStatus('No sound: ' + (b.failed || e.message || e)); }
  ownFollow();
}
$('#trackSel').onchange = (e) => ownSound(+e.target.value);

// Keep the decoded sound with the picture: same play/pause, same speed, same spot (within ~15 ms).
function ownFollow() {
  const b = own.bridge;
  if (!b || !own.file || !b.sb) return;
  const v = videoEl.currentTime, rate = videoEl.playbackRate || 1;
  // jumped outside what is decoded (a seek): decode again from there
  const end = b.end();
  if ((v < b.from - 0.05 || v > end + 5) && Date.now() - b.lastStart > 400) {
    b.lastStart = Date.now();
    soundEl.pause();
    b.start(v).catch(() => {});
    return;
  }
  const playing = !videoEl.paused && !videoEl.seeking && videoEl.readyState >= 3;
  if (!playing || !b.has(v)) {
    if (!soundEl.paused) soundEl.pause();
    if (b.has(v) && Math.abs(soundEl.currentTime - v) > 0.03) soundEl.currentTime = v;
    soundEl.playbackRate = rate;
    return;
  }
  const drift = soundEl.currentTime - v; // + = sound ahead
  if (soundEl.paused || Math.abs(drift) > 0.25) { soundEl.currentTime = v; soundEl.playbackRate = rate; }
  else if (Math.abs(drift) > 0.012) soundEl.playbackRate = rate * (1 - Math.max(-0.03, Math.min(0.03, drift * 1.5))); // ease back in, no jump
  else soundEl.playbackRate = rate;
  if (soundEl.paused) soundEl.play().catch(() => {});
}
for (const ev of ['play', 'pause', 'seeking', 'seeked', 'ratechange', 'playing', 'waiting']) videoEl.addEventListener(ev, ownFollow);
videoEl.addEventListener('volumechange', () => { soundEl.volume = videoEl.volume; });
setInterval(ownFollow, 200);

// Not opened yet: a file remembered from before opens without the picker when the browser still allows it.
async function ownFind(media) {
  const h = await LOCAL.recall(media.name, media.size);
  if (own.media !== media) return;
  own.handle = h;
  if (h) {
    try { if ((await h.queryPermission({ mode: 'read' })) === 'granted') { const f = await h.getFile(); if (own.media === media) return ownOpen(f); } }
    catch { own.handle = null; }
  }
  ownPanel();
}
async function ownPick(useHandle) {
  const m = own.media;
  let f = null;
  if (useHandle && own.handle) {
    try { if ((await own.handle.requestPermission({ mode: 'read' })) === 'granted') f = await own.handle.getFile(); } catch { own.handle = null; }
  }
  if (!f) f = await LOCAL.pick();
  if (f && own.media === m) ownOpen(f);
}

function ownPanel() {
  const p = $('#localPanel'), m = own.media;
  p.hidden = !m || !!own.file;
  if (p.hidden) return;
  const msg = p.querySelector('.msg'), btns = p.querySelector('.btns');
  const b = document.createElement('b'); b.textContent = m.name;
  const meta = [LOCAL.sizeLabel(m.size), m.duration ? fmt(m.duration) : ''].filter(Boolean).join(' · ');
  msg.replaceChildren(b, `${meta}\nEveryone plays this from their own copy. Nothing is uploaded.`);
  if (own.error) { const e = document.createElement('div'); e.className = 'err'; e.textContent = own.error; msg.append(e); }
  const btn = (txt, pri, fn) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = txt; if (pri) x.className = 'pri'; x.onclick = fn; return x; };
  btns.replaceChildren(...(own.handle
    ? [btn('Open ' + (m.name.length > 40 ? m.name.slice(0, 38) + '…' : m.name), true, () => ownPick(true)), btn('Choose file…', false, () => ownPick(false))]
    : [btn('Open your copy', true, () => ownPick(false))]));
}

// Loading a file for the whole room (the file button, or dropping a video).
async function loadLocalFile(file) {
  if (!file) return;
  if (!LOCAL.isVideo(file)) return setStatus(`${file.name} isn’t a video file`);
  setStatus('Opening ' + file.name + '…');
  const info = await probeOf(file);
  myFiles.set(file.size + ':' + file.name, file);
  socket.emit('load', { type: 'local', name: file.name, size: file.size, duration: info?.duration || 0 });
}
$('#fileBtn').onclick = async () => loadLocalFile(await LOCAL.pick());

let yt = null, ytReady = false, ytApiPromise = null;
function loadYtApi() {
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((res) => {
    window.onYouTubeIframeAPIReady = res;
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  });
  return ytApiPromise;
}
const ytPlayer = {
  async load(media) {
    ytReady = false;
    await loadYtApi();
    if (yt) { yt.cueVideoById(media.id); ytReady = true; return; }
    yt = new YT.Player('yt', {
      videoId: media.id,
      playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1 },
      events: { onReady: () => { ytReady = true; yt.setVolume(+$('#vol').value * 100); applyState(roomState, true); } },
    });
  },
  unload() { if (yt && ytReady) yt.stopVideo(); },
  play() { ytReady && yt.playVideo(); },
  pause() { ytReady && yt.pauseVideo(); },
  seek(t) { ytReady && yt.seekTo(t, true); },
  time() { return ytReady ? yt.getCurrentTime() || 0 : 0; },
  duration() { return ytReady ? yt.getDuration() || 0 : 0; },
  paused() { return !ytReady || ![1, 3].includes(yt.getPlayerState()); },
  buffering() { return !ytReady || yt.getPlayerState() === 3; },
  setVolume(v) { ytReady && yt.setVolume(v * 100); },
  setRate(r) { if (ytReady && yt.getPlaybackRate() !== r) yt.setPlaybackRate(r); },
  // YouTube plays only some speeds (usually 0.25 steps); the speed control steps through these instead
  rates() { return ytReady ? yt.getAvailablePlaybackRates() : [1]; },
};

let player = null;      // active player
let loadedUrl = null;

// Sites with DRM / no direct stream: play in each viewer's own tab via the groupwatching extension (list in sources.js).
const EXT_SITES = GW_SOURCES.EXT_SITES;

function parseUrl(raw, mode = 'auto') {
  const url = raw.trim();
  if (mode === 'ext') return { type: 'ext', url };
  if (mode === 'auto') { try { if (EXT_SITES.test(new URL(url).hostname)) return { type: 'ext', url }; } catch {} }
  const ytm = url.match(/(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/);
  if (ytm) return { type: 'youtube', id: ytm[1], url };
  if (/\.m3u8(\?|#|$)/i.test(url)) return { type: 'hls', url };
  return { type: 'file', url };
}

function switchMedia(media) {
  loadedUrl = media?.url || null;
  lastBufReport = false; bufSince = 0;
  if (player) player.unload();
  $('#empty').style.display = media ? 'none' : '';
  document.body.classList.toggle('noMedia', !media);
  $('#extPanel').hidden = true;
  nowShowing.load(media);
  if (!media) { player = null; return; }
  const isYt = media.type === 'youtube', isExt = media.type === 'ext', isLocal = media.type === 'local';
  videoEl.style.display = isYt || isExt ? 'none' : '';
  $('#ytHolder').style.display = isYt ? '' : 'none';
  $('#extPanel').hidden = !isExt;
  player = isYt ? ytPlayer : isExt ? extPlayer : isLocal ? localPlayer : htmlPlayer;
  player.load(media);
}

// ======================================================================
// Now showing: the film's poster, backdrop and title logo (from TMDB, via the server's /artwork)
// over a video file before it plays, while it is paused and while the room waits on buffering.
// Only for direct video links (files, HLS): YouTube and Netflix show their own.
// The answer is kept in localStorage per file, so a film is looked up once per browser.
// ======================================================================
const nowShowing = (() => {
  // the two images are made here, not in the page, so no empty <img> ships before a film is known
  const el = $('#nowShowing'), poster = new Image(), logo = new Image();
  poster.className = 'nsPoster'; poster.alt = ''; logo.className = 'nsLogo';
  el.querySelector('.nsCard').prepend(poster); el.querySelector('.nsLabel').after(logo);
  const setSrc = (img, url) => { if (url) img.src = url; else img.removeAttribute('src'); };
  const WEEK = 7 * 24 * 3600e3;
  let art = null, forUrl = null, wantSince = 0;
  // v2: answers saved before the stricter title match (a wrong film) are ignored
  for (const k of Object.keys(localStorage)) if (k.startsWith('gw-art:')) localStorage.removeItem(k);
  const keyOf = (url) => { try { const u = new URL(url); return 'gw-art2:' + u.host + u.pathname; } catch { return 'gw-art2:' + url; } };
  function fill() {
    el.classList.remove('show');
    el.classList.toggle('hasPoster', !!art?.poster);
    el.classList.toggle('hasLogo', !!art?.logo);
    el.querySelector('.nsBg').style.backgroundImage = art?.backdrop ? `url("${art.backdrop}")` : '';
    setSrc(poster, art?.poster); setSrc(logo, art?.logo);
    logo.alt = art?.title || '';
    el.querySelector('.nsTitle').textContent = art?.title || '';
    el.querySelector('.nsCredit').hidden = !art?.id;
  }
  // a missing image falls back: no poster -> text only; no logo -> the title set in type
  poster.onerror = () => el.classList.remove('hasPoster');
  logo.onerror = () => el.classList.remove('hasLogo');
  async function load(media) {
    art = null; forUrl = media?.url || null; fill();
    if (!media || !['file', 'hls', 'local'].includes(media.type)) return;
    const url = media.url, key = keyOf(url);
    let got;
    try { const c = JSON.parse(localStorage.getItem(key)); if (c && Date.now() - c.at < (c.art ? WEEK : WEEK / 7)) got = c.art; } catch {}
    if (got === undefined) {
      try {
        const r = await fetch(media.type === 'local' ? '/artwork?name=' + encodeURIComponent(media.name) : '/artwork?url=' + encodeURIComponent(url));
        const d = await r.json();
        got = d.art || (d.guess ? { title: d.guess.title, year: d.guess.year ? String(d.guess.year) : '' } : null);
        if (r.ok && !d.off) localStorage.setItem(key, JSON.stringify({ at: Date.now(), art: got }));
      } catch { got = null; }
    }
    if (forUrl !== url) return; // another video was loaded meanwhile
    art = got; fill(); tick();
    if (roomState?.reason === 'load') updateStatus();
  }
  // Show while: nothing is playing, or the room is held for someone buffering. Hide at once on play;
  // appear after a short beat so a quick pause/seek does not flash the card.
  function tick() {
    const want = !!art && (player === htmlPlayer || (player === localPlayer && !!own.file)) && !!roomState && (!roomState.playing || roomState.held || lastBufReport) && !$('#leader:not([hidden])');
    if (!want) { wantSince = 0; el.classList.remove('show'); return; }
    if (!wantSince) wantSince = Date.now();
    if (Date.now() - wantSince < 450 && player.time() > 1) return;
    const started = player.time() > 1;
    el.querySelector('.nsMeta').textContent = [art.year, roomState.held || lastBufReport ? 'Loading…' : started ? 'Paused at ' + fmt(player.time()) : 'Starts when someone presses play'].filter(Boolean).join('  ·  ');
    el.classList.add('show');
  }
  return { load, tick, title: () => (art?.title ? art.title + (art.year ? ` (${art.year})` : '') : ''), art: () => art };
})();

// ======================================================================
// Extension player: the video plays in this viewer's own tab (Netflix etc.),
// the groupwatching extension relays commands and status. Same interface as the others.
// ======================================================================
const ext = { available: false, status: null, attachedUrl: null };
const toExt = (msg) => window.postMessage({ __28: 'to-ext', msg }, location.origin);

function extNow() {
  const s = ext.status;
  if (!s) return 0;
  return s.time + (!s.paused && !s.buffering ? (Date.now() - s.at) / 1000 : 0);
}
const extPlayer = {
  load(media) { ext.status = null; ext.attachedUrl = null; toExt({ type: 'attach', url: media.url }); updateExtPanel(); },
  unload() { toExt({ type: 'detach' }); ext.status = null; ext.attachedUrl = null; },
  play() {
    toExt({ type: 'cmd', cmd: { action: 'play' } });
    if (ext.status) Object.assign(ext.status, { time: extNow(), at: Date.now(), paused: false });
  },
  pause() {
    toExt({ type: 'cmd', cmd: { action: 'pause' } });
    if (ext.status) Object.assign(ext.status, { time: extNow(), at: Date.now(), paused: true });
  },
  seek(t) {
    toExt({ type: 'cmd', cmd: { action: 'seek', t } });
    if (ext.status) Object.assign(ext.status, { time: t, at: Date.now() });
  },
  time: extNow,
  duration: () => ext.status?.duration || 0,
  paused: () => !ext.status || ext.status.paused,
  // Without the extension this viewer can't take part, so don't hold the room for them.
  // With it, hold until their tab has a playable video.
  buffering: () => ext.available && (!ext.status || ext.status.buffering),
  setVolume() {},
};

function updateExtPanel() {
  const p = $('#extPanel');
  if (p.hidden) return;
  const host = (() => { try { return new URL(roomState?.media?.url).hostname; } catch { return 'video'; } })();
  if (!ext.available) {
    p.querySelector('.msg').innerHTML = `This video plays in each person's own <b>${host}</b> tab through the <b>groupwatching extension</b>, which isn't installed or isn't connected.<br><br>Install: <code>chrome://extensions</code> → Developer mode → Load unpacked → pick the <code>groupwatching/extension</code> folder. Then reload this page.`;
    p.querySelector('.btns').hidden = true;
    return;
  }
  p.querySelector('.btns').hidden = false;
  const s = ext.status;
  let line;
  if (!ext.attachedUrl) line = 'Opening the tab…';
  else if (!s) line = `Waiting for the video in your ${host} tab… (log in / open the episode there)`;
  else line = `${s.title || host} · ${fmt(s.time)} / ${fmt(s.duration)} · ${s.buffering ? 'buffering' : s.paused ? 'paused' : 'playing'}`;
  p.querySelector('.msg').textContent = `Playing in your ${host} tab. Keep this groupwatching tab open (chat + call live here).\n\n${line}`;
}

window.addEventListener('message', (e) => {
  if (e.source !== window || e.data?.__28 !== 'from-ext') return;
  const m = e.data.msg || {};
  switch (m.type) {
    case 'ready': ext.available = true; updateExtPanel(); break;
    case 'attached': ext.attachedUrl = m.url; ext.status = null; updateExtPanel(); break;
    case 'status':
      ext.status = m.status;
      if (player === extPlayer) { updateExtPanel(); bufTick(); driftTick(); }
      break;
    case 'user': // viewer used the streaming site's own controls → tell the room
      if (player !== extPlayer) break;
      if (m.action === 'play') socket.emit('play', m.t);
      else if (m.action === 'pause') socket.emit('pause', m.t);
      else if (m.action === 'seek') socket.emit('seek', m.t);
      break;
    case 'detached': ext.status = null; ext.attachedUrl = null; updateExtPanel(); setStatus(m.reason || 'Video tab detached'); break;
    case 'error': setStatus(m.msg); break;
    case 'load-ext': loadMedia({ type: 'ext', url: m.url }); break;      // from the extension popup
  }
});
toExt({ type: 'hello' });
$('#extFocus').onclick = () => toExt({ type: 'focus' });
$('#extReopen').onclick = () => roomState?.media && extPlayer.load(roomState.media);

// ======================================================================
// Sync
// ======================================================================
// Where the room says the playhead should be right now.
function targetPos(s) {
  if (s.playing && !s.held) return s.position + ((serverNow() - s.serverTime) / 1000) * (s.rate || 1);
  return s.position;
}

function applyState(s, force = false) {
  if (!s) return;
  roomState = s;
  if ((s.media?.url || null) !== loadedUrl) switchMedia(s.media);
  updateStatus();
  updateRateUi();
  if (!player) return;
  player.setRate?.(s.rate || 1);

  const iBuffer = lastBufReport;
  // While held, everyone pauses except the ones buffering (they keep loading).
  const shouldPlay = s.playing && (!s.held || iBuffer);
  const target = targetPos(s);
  const drift = Math.abs(player.time() - target);
  const tolerance = iBuffer ? 2 : 0.4;
  const pausedSnap = !shouldPlay && drift > 0.05; // when stopped, everyone shows the same frame
  if (force || ['seek', 'load'].includes(s.reason) || drift > tolerance || pausedSnap) player.seek(target);

  if (shouldPlay && player.paused()) player.play();
  else if (!shouldPlay && !player.paused()) player.pause();
}

socket.on('state', (s) => { applyState(s); if (s.countdown) showLeader({ until: s.countdown }); else if (s.reason === 'play' || s.reason === 'load') showLeader(null); });

// Gala Night: a film leader counts 3-2-1 over the player before playback starts (the server starts it for everyone).
let leaderT = null;
function showLeader(c) {
  let el = $('#leader');
  clearInterval(leaderT);
  if (!c || c.until <= serverNow()) { if (el) el.hidden = true; return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'leader'; el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<i class="ldX"></i><i class="ldY"></i><div class="ldRing"><i class="ldSweep"></i><b class="ldNum"></b></div><div class="ldBy"></div>';
    $('#playerBox').appendChild(el);
  }
  if (c.by) el.querySelector('.ldBy').textContent = `${c.by} rolled the film`;
  el.hidden = false;
  const tick = () => {
    const left = c.until - serverNow();
    if (left <= 0) { el.hidden = true; clearInterval(leaderT); return; }
    el.querySelector('.ldNum').textContent = Math.min(3, Math.ceil(left / 1000));
  };
  tick();
  leaderT = setInterval(tick, 100);
}
socket.on('countdown', showLeader);

// Buffering detection: poll, debounce "start buffering" by 300ms so tiny hiccups don't freeze the room.
let lastBufReport = false, bufSince = 0;
function bufTick() {
  if (!player || !roomState) return;
  const raw = player.buffering();
  if (raw) {
    const want = raw === 'pick' ? 'pick' : true; // 'pick': still opening their own copy of a local file
    if (!bufSince) bufSince = Date.now();
    if (lastBufReport !== want && (want === 'pick' || Date.now() - bufSince > 300)) { lastBufReport = want; socket.emit('buffering', want); }
  } else {
    bufSince = 0;
    if (lastBufReport) { lastBufReport = false; socket.emit('buffering', false); }
  }
}
setInterval(bufTick, 150);

// Drift correction + make sure actual play/pause matches the room (e.g. after autoplay retry).
// Also driven by extension status messages, which (unlike timers) aren't throttled when this tab is in the background.
let lastDrift = 0;
function driftTick() {
  if (Date.now() - lastDrift < 900) return;
  lastDrift = Date.now();
  const s = roomState;
  if (!player || !s || lastBufReport) return;
  const shouldPlay = s.playing && !s.held;
  const drift = Math.abs(player.time() - targetPos(s));
  if (drift > (shouldPlay ? 1 : 0.5)) player.seek(targetPos(s));
  if (shouldPlay && player.paused()) player.play();
  if (!shouldPlay && !player.paused()) player.pause();
}
setInterval(driftTick, 1000);

// Clock sync: take the lowest-latency of 5 pings.
async function syncClock() {
  let best = null;
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const r = await new Promise((res) => socket.emit('ping-time', t0, res));
    const t1 = Date.now();
    const rtt = t1 - t0;
    if (!best || rtt < best.rtt) best = { rtt, offset: r.serverTime - (t0 + t1) / 2 };
  }
  clockOffset = best.offset;
}

// ======================================================================
// Controls (the only things that send play/pause/seek/load)
// ======================================================================
const fmt = (t) => { t = Math.max(0, t | 0); const h = (t / 3600) | 0, m = ((t % 3600) / 60) | 0, s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };

function togglePlay() {
  if (!player || !roomState) return;
  const counting = $('#leader') && !$('#leader').hidden; // Gala Night countdown running: pressing again stops it
  if (roomState.playing || counting) socket.emit('pause', player.time());
  else socket.emit('play', player.time());
}
$('#playBtn').onclick = togglePlay;
videoEl.onclick = togglePlay;

let seeking = false;
const seekEl = $('#seek');
// UI helpers: swap an SVG icon from the sprite in index.html; fill a slider's track up to its value
function setIcon(el, name) { const u = el.querySelector('use'); if (u && u.getAttribute('href') !== '#i-' + name) u.setAttribute('href', '#i-' + name); }
function fillRange(el) { const p = ((el.value - el.min) / (el.max - el.min)) * 100 || 0; el.style.setProperty('--p', p + '%'); }
seekEl.addEventListener('input', () => fillRange(seekEl));
seekEl.oninput = () => { seeking = true; $('#timeLabel').textContent = fmt(seekEl.value / 1000 * (player?.duration() || 0)) + ' / ' + fmt(player?.duration() || 0); };
seekEl.onchange = () => { seeking = false; if (player) socket.emit('seek', seekEl.value / 1000 * player.duration()); };

$('#vol').oninput = (e) => { fillRange(e.target); player?.setVolume(+e.target.value); };
fillRange($('#vol'));

// Loading a link: legal platforms go straight through. Any other link needs the viewer's
// "I have the right to stream this" agreement first (asked once, remembered). The server checks again.
const agreed = () => localStorage.getItem('gwAgreed') === '1';
let pendingMedia = null;
function loadMedia(media) {
  if (!GW_SOURCES.hostOf(media.url)) return setStatus('Paste a full link starting with https://');
  if (!GW_SOURCES.isTrusted(media.url) && !agreed()) { pendingMedia = media; openAgree(); return false; }
  socket.emit('load', { ...media, agreed: agreed() });
  return true;
}
function doLoad() {
  const raw = $('#urlIn').value;
  if (!raw.trim()) return;
  if (loadMedia(parseUrl(raw, $('#modeSel').value)) !== false) $('#urlIn').value = '';
}
function openAgree() {
  $('#agreeChk').checked = false; $('#agreeOk').disabled = true;
  $('#agreeDlg').showModal();
}
$('#agreeChk').onchange = (e) => { $('#agreeOk').disabled = !e.target.checked; };
$('#agreeCancel').onclick = () => { pendingMedia = null; $('#agreeDlg').close(); };
$('#agreeOk').onclick = () => {
  if (!$('#agreeChk').checked) return;
  localStorage.setItem('gwAgreed', '1');
  $('#agreeDlg').close();
  if (pendingMedia && loadMedia(pendingMedia)) $('#urlIn').value = '';
  pendingMedia = null;
};
socket.on('load-error', (msg) => {
  if (msg === 'agree-first') { localStorage.removeItem('gwAgreed'); return setStatus('Confirm you have the right to stream this link, then load it again.'); }
  setStatus(msg); addMsg({ system: true, text: msg });
});
// Room closed by the moderators: everyone is sent back to the start screen.
socket.on('room-closed', () => {
  alert('This room was closed for breaking the groupwatching terms.');
  location.href = '/';
});

// Report this room: reason + (optionally) the link playing now.
function openReport() {
  $('#settings').open && $('#settings').close();
  $('#reportReason').value = ''; $('#reportMsg').textContent = '';
  const url = roomState?.media?.url;
  $('#reportUrlRow').hidden = !url; $('#reportUrl').textContent = url || ''; $('#reportIncl').checked = true;
  $('#reportDlg').showModal();
}
$('#reportCancel').onclick = () => $('#reportDlg').close();
$('#reportSend').onclick = async () => {
  const reason = $('#reportReason').value.trim();
  if (reason.length < 3) { $('#reportMsg').textContent = 'Say what is wrong.'; return $('#reportReason').focus(); }
  $('#reportSend').disabled = true;
  const r = await fetch('/report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room: roomSlug, url: $('#reportIncl').checked ? roomState?.media?.url || '' : '', reason }) }).catch(() => null);
  const j = await r?.json().catch(() => null);
  $('#reportSend').disabled = false;
  if (r?.ok) { $('#reportMsg').textContent = 'Thanks, the report was sent.'; setTimeout(() => $('#reportDlg').close(), 1200); }
  else $('#reportMsg').textContent = j?.error || 'Could not send. Try again later.';
};
document.querySelectorAll('.reportLink').forEach((a) => (a.onclick = (e) => { e.preventDefault(); openReport(); }));
fetch('/config').then((r) => r.json()).then((c) => document.querySelectorAll('.contactLink').forEach((a) => { a.href = 'mailto:' + c.contact; a.textContent = c.contact; })).catch(() => {});
$('#loadBtn').onclick = doLoad;
$('#urlIn').onkeydown = (e) => { if (e.key === 'Enter') doLoad(); };

document.addEventListener('keydown', (e) => {
  // typing somewhere (inputs, the report box) or inside an open dialog: keys belong to that, not the player
  if (e.target.closest('input, textarea, select, [contenteditable], dialog, #empty')) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  if (e.key === 'f') toggleFs();
});

setInterval(() => {
  if (!player) return;
  const d = player.duration(), t = player.time();
  if (!seeking) {
    seekEl.value = d ? (t / d) * 1000 : 0;
    fillRange(seekEl);
    $('#timeLabel').textContent = fmt(t) + ' / ' + fmt(d);
  }
  setIcon($('#playBtn'), roomState?.playing ? 'pause' : 'play');
  nowShowing.tick();
}, 250);

function setStatus(t) { $('#status').textContent = t; }
function updateStatus() {
  const s = roomState;
  const ov = $('#overlayStatus');
  if (s?.held) {
    const parts = [];
    if (s.pickingNames?.length) parts.push(s.pickingNames.join(', ') + ' to open the file');
    if (s.bufferingNames.length) parts.push(s.bufferingNames.join(', ') + ' (buffering)');
    const msg = 'Waiting for ' + parts.join(' and ') + '…';
    ov.textContent = msg; ov.classList.add('show'); setStatus(''); // said once, on the video
  } else {
    ov.classList.remove('show');
    const said = { load: 'loaded ' + (nowShowing.title() || 'a video'), play: 'pressed play', pause: 'paused', seek: 'skipped to ' + fmt(s?.position || 0), rate: (s?.rate || 1) === 1 ? 'set the speed back to normal' : `set the speed to ${(s?.rate || 1).toFixed(1)}×` }[s?.reason];
    if (s?.by && said) setStatus(`${s.by} ${said}`);
    else if (s?.reason === 'release') setStatus('Everyone is caught up');
  }
}

// ======================================================================
// Chat + users
// ======================================================================
// *bold*  _italic_  #twice as big#  (can nest: *_both_*). Builds DOM nodes, never HTML.
const FMT_RE = /\*(?=\S)([^*\n]*?\S)\*|_(?=\S)([^_\n]*?\S)_|#(?=\S)([^#\n]*?\S)#/;
function formatText(text) {
  const frag = document.createDocumentFragment();
  let rest = text;
  for (let m; (m = FMT_RE.exec(rest)); ) {
    if (m.index) frag.append(rest.slice(0, m.index));
    const el = document.createElement(m[1] != null ? 'strong' : m[2] != null ? 'em' : 'span');
    if (m[3] != null) el.className = 'x2';
    el.appendChild(formatText(m[1] ?? m[2] ?? m[3]));
    frag.appendChild(el);
    rest = rest.slice(m.index + m[0].length);
  }
  if (rest) frag.append(rest);
  return frag;
}
function addMsg(m) {
  const box = $('#msgs');
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
  const d = document.createElement('div');
  d.className = 'm' + (m.system ? ' sys' : '') + (m.whisper ? ' wh' : '') + (m.stamp ? ' stamp' : '');
  if (m.system) d.textContent = galaLine(m.text);
  else {
    const b = document.createElement('b');
    b.textContent = m.from + ': ';
    if (m.fromId) { b.dataset.uid = m.fromId; const c = colorOf(m.fromId); if (c) b.style.setProperty('--uc', c); }
    if (m.whisper) b.textContent = m.fromId === myId ? `You → ${m.toName}: ` : `${m.from} → you: `;
    const body = document.createElement('span');
    body.appendChild(formatText(m.text));
    if (m.stamp) {
      const a = document.createElement('a');
      a.href = m.stamp.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.className = 'stampLink';
      a.textContent = `📌 ${fmt(m.stamp.t)}`; a.title = m.stamp.url;
      body.textContent = ''; if (m.text) body.append(' ', formatText(m.text));
      d.append(b, a, body); box.appendChild(d); if (stick) box.scrollTop = box.scrollHeight; return;
    }
    // only emoji (1-3)? show it big
    if (/^(\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f|\s){1,12}$/u.test(m.text) && /\p{Extended_Pictographic}/u.test(m.text) && [...m.text.replace(/\s/g, '')].length <= 6) body.className = 'big';
    d.append(b, body);
  }
  box.appendChild(d);
  if (stick) box.scrollTop = box.scrollHeight;
}
socket.on('chat', (m) => {
  const rain = !m.system && /^\/makeitrain\s+\S/i.test(m.text || '');
  if (rain) { makeItRain(m.text.replace(/^\/makeitrain\s+/i, ''), m.fromId); m = { ...m, text: m.text.replace(/^\/makeitrain\s+/i, '') }; }
  addMsg(m);
});

// /makeitrain <text>: the text falls across everyone's screen, in the sender's colour.
let rains = 0;
function makeItRain(text, fromId) {
  text = text.trim().slice(0, 60);
  if (!text.replace(/[*_#]/g, '').trim() || rains >= 3) return;
  rains++;
  const box = $('#rain') || $('#app').appendChild(Object.assign(document.createElement('div'), { id: 'rain' })); // inside #app, so it shows in fullscreen too
  if (player === extPlayer) toExt({ type: 'cmd', cmd: { action: 'rain', text, color: colorOf(fromId) || '#ffc23d' } }); // and over the video in the other tab
  box.setAttribute('aria-hidden', 'true');
  const c = colorOf(fromId), n = text.replace(/[*_#]/g, '').length > 12 ? 24 : 36, rnd = (a, b) => a + Math.random() * (b - a);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const sp = document.createElement('span');
    sp.appendChild(formatText(text)); // *bold* _italic_ #big# work in the rain too
    const delay = rnd(0, 2.2), dur = rnd(2.4, 4.2);
    last = Math.max(last, delay + dur);
    sp.style.cssText = `left:${rnd(-5, 95)}%;--sz:${rnd(20, 56) | 0}px;--delay:${delay}s;--dur:${dur}s;--dx:${rnd(-8, 8)}vw;--r0:${rnd(-25, 25)}deg;--r1:${rnd(-40, 40)}deg;--y:${rnd(10, 80)}%` + (c ? `;--uc:${c}` : '');
    box.appendChild(sp);
    setTimeout(() => sp.remove(), (delay + dur) * 1000 + 100);
  }
  setTimeout(() => { rains--; }, last * 1000 + 150);
}
// ---------------- emoji ----------------
const EMOJI = {
  Faces: '😀 😂 🤣 😊 😍 🥰 😘 😎 🤩 🥳 😏 😅 😭 😢 😡 🤯 😱 😴 🤔 🙄 😬 🤐 😇 🤗 🫠 💀 👻 🤡',
  Hands: '👍 👎 👏 🙌 🙏 👋 🤝 ✌️ 🤞 🫶 💪 👀 🤌 ☝️',
  Hearts: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💕 💯 ✨ 🔥 ⭐',
  Watching: '🍿 🎬 📺 🎮 🎵 🎉 🍕 🍔 🍩 🥤 🍺 🍷 ☕ 🛋️ 🌙 ⏸️ ▶️ 🔊',
  Animals: '🐶 🐱 🐭 🐰 🦊 🐻 🐼 🐸 🐵 🦄 🐙 🦋',
};
const SHORTCUTS = { ':)': '🙂', ':-)': '🙂', ':D': '😄', ';)': '😉', ':(': '🙁', ':P': '😛', ':p': '😛', ':O': '😮', ':o': '😮', '<3': '❤️', ':/': '😕', 'xD': '😆', 'XD': '😆' };
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const SHORTCUT_RE = new RegExp('(^|\\s)(' + Object.keys(SHORTCUTS).map(esc).join('|') + ')(?=\\s|$)', 'g');
const withEmoji = (text) => text.replace(SHORTCUT_RE, (m, pre, code) => pre + SHORTCUTS[code]);

const pop = $('#emojiPop');
for (const [cat, list] of Object.entries(EMOJI)) {
  const h = document.createElement('div'); h.className = 'cat'; h.textContent = cat;
  const g = document.createElement('div'); g.className = 'grid';
  for (const em of list.split(' ')) { const b = document.createElement('button'); b.type = 'button'; b.textContent = em; g.appendChild(b); }
  pop.append(h, g);
}
pop.addEventListener('click', (e) => {
  const em = e.target.closest('button')?.textContent;
  if (!em) return;
  const inp = $('#chatIn'), a = inp.selectionStart ?? inp.value.length, b = inp.selectionEnd ?? a;
  inp.value = inp.value.slice(0, a) + em + inp.value.slice(b);
  inp.focus();
  inp.setSelectionRange(a + em.length, a + em.length);
});
// ---------------- chat commands ----------------
const CMDS = [
  ['/makeitrain', 'wow', 'makes your words rain on everyone\'s screen'],
  ['/whisper', 'name message', 'only that person sees it'],
  ['/timestamp', 'note', 'saves the video time with a link, and copies it'],
  ['/style', '', 'shows the text styles (only you see it)'],
];
// "/whisper Sam Smith hi" -> the longest name the text starts with
function whisperTarget(rest) {
  const low = rest.toLowerCase();
  return users.filter((u) => u.id !== myId && (low === u.name.toLowerCase() || low.startsWith(u.name.toLowerCase() + ' ')))
    .sort((x, y) => y.name.length - x.name.length)[0] || null;
}
function cmdHint() {
  const v = $('#chatIn').value, word = v.split(' ')[0].toLowerCase();
  let h = $('#cmdHint');
  const list = v.startsWith('/') ? CMDS.filter(([c]) => c.startsWith(word) || (v.includes(' ') && c === word)) : [];
  if (!list.length) { h?.remove(); return; }
  if (!h) { h = document.createElement('div'); h.id = 'cmdHint'; $('#chatForm').before(h); }
  h.textContent = '';
  if (word === '/whisper' && v.includes(' ') && !whisperTarget(v.slice(9))) {
    // pick who to whisper to
    const others = users.filter((u) => u.id !== myId);
    const lbl = document.createElement('span'); lbl.textContent = others.length ? 'Whisper to: ' : 'Nobody else is here yet.'; h.appendChild(lbl);
    const q = v.slice(9).toLowerCase();
    for (const u of others.filter((x) => x.name.toLowerCase().startsWith(q))) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'whoBtn'; btn.textContent = u.name;
      const c = colorOf(u.id); if (c) btn.style.setProperty('--uc', c);
      btn.onclick = () => { $('#chatIn').value = `/whisper ${u.name} `; $('#chatIn').focus(); cmdHint(); };
      h.appendChild(btn);
    }
    return;
  }
  for (const [c, arg, what] of list) {
    const row = document.createElement('div'); row.className = 'cmdRow';
    const bb = document.createElement('b'); bb.textContent = c; row.append(bb, `${arg ? ' ' + arg : ''} · ${what}`);
    row.onclick = () => { $('#chatIn').value = c + ' '; $('#chatIn').focus(); cmdHint(); };
    h.appendChild(row);
  }
}
$('#chatIn').addEventListener('input', () => { tabCycle = null; cmdHint(); });
// Tab completes a command: /s + Tab -> /style (shortest match first); Tab again cycles through the others.
let tabCycle = null; // { matches, i }
$('#chatIn').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || e.shiftKey) return;
  const inp = $('#chatIn'), v = inp.value;
  if (!v.startsWith('/') || (v.includes(' ') && !tabCycle)) return;
  if (!tabCycle) {
    const matches = CMDS.map(([c]) => c).filter((c) => c.startsWith(v.toLowerCase())).sort((a, b) => a.length - b.length);
    if (!matches.length) return;
    tabCycle = { matches, i: 0 };
  } else tabCycle.i = (tabCycle.i + 1) % tabCycle.matches.length;
  e.preventDefault();
  inp.value = tabCycle.matches[tabCycle.i] + ' ';
  const keep = tabCycle; cmdHint(); tabCycle = keep;
});
// link to the stream at time t (YouTube links jump straight there)
function stampUrl(t) {
  try {
    const u = new URL(loadedUrl);
    if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(u.hostname)) { u.searchParams.set('t', `${t | 0}s`); return u.href; }
    return u.href;
  } catch { return null; }
}
function chatNote(text) { addMsg({ system: true, text }); }
// returns true if the line was a command handled here
function runCommand(v) {
  const word = v.split(' ')[0].toLowerCase(), rest = v.slice(word.length).trim();
  if (word === '/style') {
    const box = $('#msgs'), d = document.createElement('div');
    d.className = 'm styleHelp';
    for (const [code, label] of [['*bold*', 'bold'], ['_italic_', 'italic'], ['#big#', 'twice as big'], ['*_both_*', 'mix them']]) {
      const row = document.createElement('div'), c = document.createElement('code'), out = document.createElement('span');
      c.textContent = code; out.appendChild(formatText(code)); row.append(c, ' → ', out, ` (${label})`); d.appendChild(row);
    }
    box.appendChild(d); box.scrollTop = box.scrollHeight;
    return true;
  }
  if (word === '/whisper') {
    const u = whisperTarget(rest);
    if (!u) { chatNote('Whisper to who? Type /whisper and pick a name.'); return true; }
    const text = rest.slice(u.name.length).trim();
    if (!text) { chatNote(`Type a message after ${u.name}.`); return true; }
    socket.emit('whisper', { to: u.id, text });
    return true;
  }
  if (word === '/timestamp') {
    const url = player && loadedUrl ? stampUrl(player.time()) : null;
    if (!url) { chatNote('Nothing is playing, so there is no time to save.'); return true; }
    const t = player.time();
    socket.emit('stamp', { t, url, note: rest });
    navigator.clipboard?.writeText(`${fmt(t)}${rest ? ' ' + rest : ''} ${url}`).then(() => chatNote('Timestamp copied.'), () => {});
    return true;
  }
  return false;
}
const setPop = (open) => { pop.hidden = !open; $('#emojiBtn').classList.toggle('on', open); };
$('#emojiBtn').onclick = () => setPop(pop.hidden);
document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('#emojiPop, #emojiBtn')) setPop(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setPop(false); });

$('#chatForm').onsubmit = (e) => {
  e.preventDefault();
  setPop(false);
  const v = withEmoji($('#chatIn').value.trim());
  if (v && !runCommand(v)) socket.emit('chat', v);
  $('#chatIn').value = '';
  $('#cmdHint')?.remove();
};
socket.on('users', (list) => {
  users = list;
  renderTiles();
  recolorNames();
});
const nameOf = (id) => users.find((u) => u.id === id)?.name || '…';

// ======================================================================
// Layout engine. One layout for windowed and fullscreen:
//   chat docked right (or floating), camera strip docked bottom, video gets the rest.
//   Camera tiles sit in the strip or float anywhere, keeping their aspect ratio.
// Positions are fractions of #main, shared with the whole room (move it here → moves for everyone).
// ======================================================================
const app = $('#app');
const mainEl = $('#main');
const DEFAULT_LAYOUT = () => ({
  chat: { docked: true, dw: 0.2, x: 0.68, y: 0.06, w: 0.28, h: 0.6 }, // chat 20% and camera strip 17%: the video gets about 20% more room than at 24% / 24%
  cams: { dh: 0.22, ch: 0.5 }, // dh: bottom strip height; ch: share of the chat the cameras may use when they sit inside it
  tiles: {}, // userId -> { x, y, w }  (only floating tiles)
  compact: false, // cameras inside the chat
});
let L = DEFAULT_LAYOUT();
// Per viewer, not shared. hidden.cams = Call button: every camera hidden.
// stripMin = "–" on the call strip: strip collapsed, floating cameras stay.
const hidden = { chat: false, cams: false };
let stripMin = false;
const clamp = (v, a, b) => Math.min(Math.max(v, a), Math.max(a, b));
const num = (v, d, a = 0, b = 1) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, a, b) : d);

function cleanLayout(o) {
  const d = DEFAULT_LAYOUT();
  if (!o || typeof o !== 'object') return d;
  const c = o.chat || {};
  d.chat = { docked: c.docked !== false, dw: num(c.dw, d.chat.dw, 0.1, 0.7), x: num(c.x, d.chat.x), y: num(c.y, d.chat.y), w: num(c.w, d.chat.w, 0.1, 1), h: num(c.h, d.chat.h, 0.1, 1) };
  d.cams = { dh: num(o.cams?.dh, d.cams.dh, 0.08, 0.7), ch: num(o.cams?.ch, d.cams.ch, 0.15, 0.75) };
  d.compact = o.compact === true;
  for (const [id, t] of Object.entries(o.tiles || {}).slice(0, 30)) {
    if (t && typeof t === 'object') d.tiles[id] = { x: num(t.x, 0.1), y: num(t.y, 0.1), w: num(t.w, 0.2, 0.04, 1) };
  }
  return d;
}

let dragging = false, sendT = null;
function shareLayout() { clearTimeout(sendT); sendT = setTimeout(() => socket.emit('layout', L), 40); }
socket.on('layout', (o) => { if (dragging) return; L = cleanLayout(o); layout(); });

const GUT = 6, HEAD = 36, PAD = 6;
let camsRect = null, W = 0, H = 0;
function place(el, x, y, w, h) {
  el.style.left = Math.round(x) + 'px'; el.style.top = Math.round(y) + 'px';
  el.style.width = Math.round(w) + 'px'; el.style.height = Math.round(h) + 'px';
}

// Grid for docked cameras inside the chat (compact mode).
// Wide chat: ceil(sqrt(n)) columns side by side, up to half the chat's height.
// Narrow chat (under STACK_W): one under the other, up to 75% of the height; tiles shrink to fit,
// and a 2-column grid is used instead only when that gives bigger cameras (many people).
// Returns null if they don't fit (then they use the bottom strip).
const STACK_W = 340;
function gridCells(docked, cr, cols, maxH) {
  let tw = (cr.w - PAD * (cols + 1)) / cols;
  const rows = Math.ceil(docked.length / cols);
  // tallest tile per row at width tw, then shrink tw so the whole grid fits in maxH
  const rowAr = []; docked.forEach((t, i) => { const r = (i / cols) | 0; rowAr[r] = Math.min(rowAr[r] ?? Infinity, t.ar); });
  const sumInv = rowAr.reduce((s2, ar) => s2 + 1 / ar, 0);
  tw = Math.min(tw, (maxH - PAD * (rows + 1)) / sumInv);
  if (tw < 60) return null;
  const x0 = (cr.w - (cols * tw + (cols - 1) * PAD)) / 2; // centred when shrunk
  const cells = [];
  let y = PAD, rowH = 0;
  docked.forEach((t, i) => {
    const col = i % cols;
    if (col === 0 && i) { y += rowH + PAD; rowH = 0; }
    const h = tw / t.ar;
    cells.push({ t, x: x0 + col * (tw + PAD), y, w: tw, h });
    rowH = Math.max(rowH, h);
  });
  return { cells, height: y + rowH + PAD, tw };
}
function chatCamGrid(docked, cr) {
  const n = docked.length;
  if (!n) return { cells: [], height: 0 };
  const budget = L.cams.ch * (cr.h - HEAD); // the user can drag this with the handle under the cameras (max 75%)
  if (cr.w < STACK_W) {
    // narrow chat: pick the column count that makes the cameras biggest within the budget
    const opts = [];
    for (let cols = 1; cols <= Math.min(n, 3); cols++) { const g = gridCells(docked, cr, cols, budget); if (g) opts.push(g); }
    return opts.sort((p, q) => q.tw - p.tw)[0] || null;
  }
  const g = gridCells(docked, cr, Math.ceil(Math.sqrt(n)), budget);
  return g;
}

function layout() {
  W = mainEl.clientWidth; H = mainEl.clientHeight;
  if (!W || !H) return;
  const gCamsChat = $('#gCamsChat'), chat = $('#chat'), cams = $('#cams'), stage = $('#stage'), gChat = $('#gChat'), gCams = $('#gCams');
  let contentW = W, contentH = H, chatRect = null;
  // Phones: a docked chat goes under the video (full width) instead of beside it. Local only, not shared.
  const phone = W < 640;
  document.body.classList.toggle('phone', phone);

  chat.hidden = hidden.chat;
  chat.classList.toggle('floating', !L.chat.docked);
  gChat.hidden = hidden.chat || !L.chat.docked || phone;
  setIcon($('#chatDock'), L.chat.docked ? 'float' : 'dock');
  $('#chatDock').title = L.chat.docked ? 'Detach chat (float it)' : 'Dock chat to the right';
  $('#compactBtn').classList.toggle('on', L.compact);
  if (!hidden.chat) {
    if (L.chat.docked && phone) {
      const chH = clamp(H * 0.36, 180, H - 280);
      chatRect = { x: 0, y: H - chH, w: W, h: chH };
      contentH = H - chH;
    } else if (L.chat.docked) {
      // short screens (a phone on its side): chat gets at least a third of the width so it stays usable
      const cw = clamp(Math.max(L.chat.dw, H < 460 ? 0.34 : 0) * W, 180, W - 220);
      chatRect = { x: W - cw, y: 0, w: cw, h: H };
      place(gChat, W - cw - GUT, 0, GUT, H);
      contentW = W - cw - GUT;
    } else {
      const w = clamp(L.chat.w * W, 180, W), h = clamp(L.chat.h * H, 140, H);
      chatRect = { x: clamp(L.chat.x * W, 0, W - 80), y: clamp(L.chat.y * H, 0, H - HEAD), w, h };
    }
    place(chat, chatRect.x, chatRect.y, chatRect.w, chatRect.h);
  }

  // Which cameras sit in a dock (not floating, not hidden)?
  const docked = [];
  for (const [id, t] of tiles) {
    const f = L.tiles[id];
    t.tile.hidden = hidden.cams || (!f && stripMin);
    t.tile.classList.toggle('floating', !!f);
    t.tile.classList.remove('inchat');
    if (f) { const w = clamp(f.w * W, 80, W); place(t.tile, clamp(f.x * W, 0, W - 60), clamp(f.y * H, 0, H - 40), w, w / t.ar); }
    else if (!t.tile.hidden) docked.push(t);
  }

  // Compact: cameras at the top of the chat, if they fit in half its height.
  const grid = L.compact && chatRect && !hidden.cams ? chatCamGrid(docked, chatRect) : null;
  $('#msgs').style.marginTop = grid ? grid.height + 'px' : '';
  $('#compactBtn').title = !L.compact ? 'Compact: cameras inside the chat' : grid ? 'Compact on (click to turn off)' : 'Compact on, but cameras need more than half the chat height, so they are in the bottom strip. Make the chat narrower to fit them.';

  const stripOff = hidden.cams || stripMin || !!grid;
  cams.hidden = gCams.hidden = stripOff;
  gCamsChat.hidden = !(grid && grid.cells.length);
  let stageH = contentH;
  camsRect = null;
  if (grid) {
    camsRect = chatRect; // dropping a camera on the chat docks it there
    for (const c of grid.cells) { c.t.tile.classList.add('inchat'); place(c.t.tile, chatRect.x + c.x, chatRect.y + HEAD + c.y, c.w, c.h); }
    if (grid.cells.length) place(gCamsChat, chatRect.x, chatRect.y + HEAD + grid.height - 2, chatRect.w, 8);
  } else if (!stripOff) {
    const ch = phone ? HEAD + 84 : clamp(L.cams.dh * H, HEAD + 50, H - 140);
    const y = contentH - ch;
    camsRect = { x: 0, y, w: contentW, h: ch };
    place(cams, 0, y, contentW, ch);
    place(gCams, 0, y - GUT, contentW, GUT);
    stageH = y - GUT;
    stripTiles(docked);
  }
  place(stage, 0, 0, contentW, stageH);
}

// Docked tiles share the bottom strip in one row: same height, width from each one's aspect ratio.
function stripTiles(docked) {
  if (!docked.length) return;
  const availW = camsRect.w - PAD * (docked.length + 1);
  const availH = camsRect.h - HEAD - PAD * 2;
  const sumAr = docked.reduce((s, t) => s + t.ar, 0);
  const h = Math.max(24, Math.min(availH, availW / sumAr));
  // the row sits centred under the stage, so two or three people don't leave an empty band to their right
  const rowW = docked.reduce((s, t) => s + h * t.ar, 0) + PAD * (docked.length - 1);
  let x = camsRect.x + Math.max(PAD, (camsRect.w - rowW) / 2);
  for (const t of docked) {
    const w = h * t.ar;
    place(t.tile, x, camsRect.y + HEAD + PAD, w, h);
    x += w + PAD;
  }
}
new ResizeObserver(() => layout()).observe(mainEl);

// Generic pointer drag: onMove(dx, dy, ev) mutates L; layout + share happen here.
function drag(el, e, onMove, onEnd) {
  e.preventDefault();
  el.setPointerCapture(e.pointerId);
  dragging = true;
  const sx = e.clientX, sy = e.clientY;
  const mv = (ev) => { onMove(ev.clientX - sx, ev.clientY - sy, ev); layout(); shareLayout(); };
  const up = (ev) => {
    el.removeEventListener('pointermove', mv);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    dragging = false;
    onEnd?.(ev);
    layout();
    shareLayout();
  };
  el.addEventListener('pointermove', mv);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

// Docked panel edges
$('#gChat').addEventListener('pointerdown', (e) => {
  const g = e.currentTarget, start = L.chat.dw;
  g.classList.add('drag');
  drag(g, e, (dx) => { L.chat.dw = clamp(start - dx / W, 0.1, 0.7); }, () => g.classList.remove('drag'));
});
// handle under the cameras inside the chat: how much of the chat they may take (15% to 75%)
$('#gCamsChat').addEventListener('pointerdown', (e) => {
  const g = e.currentTarget, start = L.cams.ch, room = $('#chat').offsetHeight - HEAD;
  g.classList.add('drag');
  drag(g, e, (dx, dy) => { L.cams.ch = clamp(start + dy / room, 0.15, 0.75); }, () => g.classList.remove('drag'));
});
$('#gCams').addEventListener('pointerdown', (e) => {
  const g = e.currentTarget, start = L.cams.dh;
  g.classList.add('drag');
  drag(g, e, (dx, dy) => { L.cams.dh = clamp(start - dy / H, 0.08, 0.7); }, () => g.classList.remove('drag'));
});

// Chat: detach/dock, move by header, resize by corner
$('#compactBtn').onclick = () => { L.compact = !L.compact; layout(); shareLayout(); };
$('#chatDock').onclick = () => {
  L.chat.docked = !L.chat.docked;
  if (!L.chat.docked) { L.chat.w = clamp(L.chat.dw, 0.15, 0.5); L.chat.x = 1 - L.chat.w - 0.02; L.chat.y = 0.04; L.chat.h = 0.6; }
  layout(); shareLayout();
};
$('#chat .winHead').addEventListener('pointerdown', (e) => {
  if (L.chat.docked || e.target.closest('button')) return;
  const x0 = L.chat.x, y0 = L.chat.y;
  drag(e.currentTarget, e, (dx, dy) => { L.chat.x = clamp(x0 + dx / W, 0, 1); L.chat.y = clamp(y0 + dy / H, 0, 1); });
});
$('#chat .rs').addEventListener('pointerdown', (e) => {
  const w0 = L.chat.w, h0 = L.chat.h;
  drag(e.currentTarget, e, (dx, dy) => { L.chat.w = clamp(w0 + dx / W, 0.1, 1); L.chat.h = clamp(h0 + dy / H, 0.1, 1); });
});

// Camera tiles: drag to float / move; drop on the strip to dock; corner to resize (aspect kept).
function hookTile(id, t) {
  const rs = document.createElement('div');
  rs.className = 'rs';
  rs.title = 'Resize';
  t.tile.appendChild(rs);
  const detach = () => {
    if (L.tiles[id]) return;
    const r = t.tile.getBoundingClientRect(), m = mainEl.getBoundingClientRect();
    L.tiles[id] = { x: (r.left - m.left) / W, y: (r.top - m.top) / H, w: Math.max(r.width, 200) / W };
  };
  t.tile.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, input') || e.target === rs) return;
    let moved = false, x0, y0;
    drag(t.tile, e, (dx, dy) => {
      if (!moved) {
        if (Math.hypot(dx, dy) < 5) return; // a click, not a drag
        moved = true;
        detach();
        x0 = L.tiles[id].x; y0 = L.tiles[id].y;
        t.tile.classList.add('dragging');
      }
      L.tiles[id].x = clamp(x0 + dx / W, 0, 1);
      L.tiles[id].y = clamp(y0 + dy / H, 0, 1);
    }, (ev) => {
      t.tile.classList.remove('dragging');
      if (!moved || !camsRect) return;
      const m = mainEl.getBoundingClientRect();
      const px = ev.clientX - m.left, py = ev.clientY - m.top;
      if (px >= camsRect.x && px <= camsRect.x + camsRect.w && py >= camsRect.y && py <= camsRect.y + camsRect.h) delete L.tiles[id];
    });
  });
  rs.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    detach();
    const w0 = L.tiles[id].w;
    drag(rs, e, (dx) => { L.tiles[id].w = clamp(w0 + dx / W, 0.04, 1); });
  });
  // aspect ratio follows the real camera picture
  t.video.addEventListener('resize', () => {
    if (t.video.videoWidth && t.video.videoHeight) { t.vidAr = t.video.videoWidth / t.video.videoHeight; updateAr(t); }
  });
}
function updateAr(t) {
  const ar = t.tile.classList.contains('novid') ? 4 / 3 : t.vidAr || 4 / 3;
  if (ar !== t.ar) { t.ar = ar; layout(); }
}

// ======================================================================
// Fullscreen: same layout, whole screen, top bar hidden
// ======================================================================
function toggleFs() {
  if (document.fullscreenElement) document.exitFullscreen();
  else app.requestFullscreen?.() || app.webkitRequestFullscreen?.();
}
$('#fsBtn').onclick = toggleFs;
$('#playerBox').ondblclick = toggleFs;
document.addEventListener('fullscreenchange', () => {
  document.body.classList.toggle('fs', !!document.fullscreenElement);
  if (!document.fullscreenElement) { stripMin = false; setWinHidden('chat', false); setWinHidden('cams', false); }
  layout();
});

function setWinHidden(id, hide) {
  hidden[id] = hide;
  document.querySelectorAll(`[data-show="${id}"]`).forEach((b) => b.classList.toggle('on', !hide));
  document.body.classList.toggle('somehidden', hidden.chat || hidden.cams);
  layout();
}
document.querySelectorAll('.hideWin').forEach((b) => (b.onclick = () => {
  if (b.dataset.win === 'cams') { stripMin = true; layout(); } // floating cameras stay
  else setWinHidden(b.dataset.win, true);
}));
document.querySelectorAll('[data-show]').forEach((b) => (b.onclick = () => {
  const id = b.dataset.show;
  if (id === 'cams') {
    const anyFloating = [...tiles.keys()].some((k) => L.tiles[k]);
    const visible = !hidden.cams && (!stripMin || anyFloating);
    stripMin = false; // showing again brings the strip back too
    setWinHidden('cams', visible);
  } else setWinHidden(id, !hidden[id]);
}));

// auto-hide controls in fullscreen
let idleT;
document.addEventListener('pointermove', () => {
  document.body.classList.remove('idle');
  clearTimeout(idleT);
  idleT = setTimeout(() => document.body.classList.add('idle'), 2500);
});

// ======================================================================
// Video call (WebRTC mesh; server only relays signaling)
// ======================================================================
// ---------------- avatars ("lil guys") shown when a camera is off ----------------
const AV = {
  // backgrounds: deep lane-night tones, plus one light maple
  bg: ['#1c2340', '#2a1838', '#123236', '#3a1a20', '#2b2a1a', '#202227', '#163024', '#e9d6b0'],
  // person colours (bowling balls); also the name colour in chat, the tile outline and the name plate
  body: ['#ff4d5e', '#ff8a2b', '#ffc53d', '#9be35a', '#3fe0b0', '#35c8ff', '#4f7bff', '#a07bff', '#ff5cc8', '#ff8f7a'],
  acc: ['none', 'headphones', 'crown', 'bowler hat', 'antenna'],
  eyes: ['dots', 'happy', 'sleepy', 'wink', 'shades', 'wide'],
  mouth: ['smile', 'grin', 'flat', 'oh', 'tongue', 'none'],
};
const AV_KEYS = Object.keys(AV);
const randomAvatar = () => Object.fromEntries(AV_KEYS.map((k) => [k, (Math.random() * AV[k].length) | 0]));
// Only integers ever reach the SVG, so nothing a peer sends can inject markup.
function cleanAvatar(a) {
  const o = {};
  for (const k of AV_KEYS) { const n = Number.isInteger(a?.[k]) ? a[k] : 0; o[k] = ((n % AV[k].length) + AV[k].length) % AV[k].length; }
  return o;
}
// The lil guy: a bowling pin in the person's colour, with pin stripes on the neck.
// view 'full' = the whole figure standing on the bottom edge (call tiles, preview);
// view 'head' = a close crop of the head (option thumbnails in settings).
const PIN = 'M50 18C61 18 68 26 68 37C68 45 63 50 60.5 55C59.5 58 59.6 61 61.5 64C70 72 78 82 78 104L22 104C22 82 30 72 38.5 64C40.4 61 40.5 58 39.5 55C37 50 32 45 32 37C32 26 39 18 50 18Z';
function avatarSvg(a, view = 'full') {
  a = cleanAvatar(a);
  const body = AV.body[a.body], ink = '#16121f', paper = '#f7f3ea';
  const eyes = {
    dots: `<circle cx="43.5" cy="36" r="2.8" fill="${ink}"/><circle cx="56.5" cy="36" r="2.8" fill="${ink}"/>`,
    happy: `<path d="M40.5 37.5q3-4.5 6 0M53.5 37.5q3-4.5 6 0" stroke="${ink}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`,
    sleepy: `<path d="M40.5 36.5q3 2 6 0M53.5 36.5q3 2 6 0" stroke="${ink}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`,
    wink: `<circle cx="43.5" cy="36" r="2.8" fill="${ink}"/><path d="M53.5 37.5q3-4.5 6 0" stroke="${ink}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`,
    shades: `<path d="M36.5 32.5h27v3.5q0 5-5 5h-3q-3.5 0-4.5-4h-2q-1 4-4.5 4h-3q-5 0-5-5z" fill="${ink}"/><path d="M39.5 34.5l3 0" stroke="#fff6" stroke-width="1.4" stroke-linecap="round"/>`,
    wide: `<circle cx="43.5" cy="35.5" r="4.6" fill="${paper}"/><circle cx="56.5" cy="35.5" r="4.6" fill="${paper}"/><circle cx="44.5" cy="36.3" r="2.3" fill="${ink}"/><circle cx="57.5" cy="36.3" r="2.3" fill="${ink}"/>`,
  }[AV.eyes[a.eyes]];
  const mouth = {
    smile: `<path d="M45.5 44q4.5 3.8 9 0" stroke="${ink}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`,
    grin: `<path d="M44.5 43h11q0 6-5.5 6t-5.5-6z" fill="${ink}"/>`,
    flat: `<path d="M46.5 45h7" stroke="${ink}" stroke-width="2.2" stroke-linecap="round"/>`,
    oh: `<ellipse cx="50" cy="45.5" rx="2.4" ry="2.8" fill="${ink}"/>`,
    tongue: `<path d="M45 43h10q0 5.5-5 5.5t-5-5.5z" fill="${ink}"/><path d="M47.6 46.6q2.4 3.6 4.8 0z" fill="#ff7a93"/>`,
    none: '',
  }[AV.mouth[a.mouth]];
  const top = {
    none: '',
    headphones: `<path d="M30.5 38Q30.5 14.5 50 14.5T69.5 38" stroke="${ink}" stroke-width="4" fill="none"/><rect x="26" y="31" width="8.5" height="14" rx="3.5" fill="${ink}"/><rect x="65.5" y="31" width="8.5" height="14" rx="3.5" fill="${ink}"/>`,
    crown: `<path d="M36.5 22.5l1.5-13 6.5 6 5.5-9 5.5 9 6.5-6 1.5 13z" fill="#ffc53d" stroke="${ink}" stroke-width="1.8" stroke-linejoin="round"/>`,
    'bowler hat': `<path d="M38 22Q38 7 50 7T62 22z" fill="${ink}"/><ellipse cx="50" cy="22" rx="18" ry="3.6" fill="${ink}"/><path d="M38.5 18.5h23" stroke="${paper}" stroke-width="2"/>`,
    antenna: `<path d="M50 19V7" stroke="${ink}" stroke-width="2.4"/><circle cx="50" cy="5.5" r="4" fill="${paper}" stroke="${ink}" stroke-width="2"/>`,
  }[AV.acc[a.acc]];
  // pin stripes, clipped to the neck (in Gala Night: a tuxedo and a bow tie in the person's colour); a soft highlight on the head
  const cid = 'tux' + Math.random().toString(36).slice(2, 8);
  const neck = isGala()
    ? `<clipPath id="${cid}"><path d="${PIN}"/></clipPath><g clip-path="url(#${cid})"><path d="M0 61H100V110H0z" fill="#0d0d10"/>` +
      `<path d="M42.5 61h15L50 96z" fill="${paper}"/><path d="M38.6 63.5 50 96 43 70.5 41.5 62zM61.4 63.5 50 96 57 70.5 58.5 62z" fill="#26262c"/>` +
      `<circle cx="50" cy="75" r=".9" fill="${ink}"/><circle cx="50" cy="81" r=".9" fill="${ink}"/></g>` +
      `<path d="M50 64.6 42 60.6v8zM50 64.6l8-4v8z" fill="${body}" stroke="${ink}" stroke-width="1" stroke-linejoin="round"/><rect x="48" y="62.6" width="4" height="4" rx="1" fill="${body}" stroke="${ink}"/>`
    : `<path d="M39.6 56.2h20.8l-.4 3H40zM40.2 61.6h19.6l.8 3H39.4z" fill="${paper}" opacity=".92"/>`;
  // in a tux the body stops at the collar, so no colour fringe shows around the jacket
  const pin = (isGala() ? `<clipPath id="${cid}h"><path d="M0 0H100V61.5H0z"/></clipPath><path d="${PIN}" fill="${body}" clip-path="url(#${cid}h)"/>` : `<path d="${PIN}" fill="${body}"/>`) + neck +
    `<ellipse cx="41.5" cy="28" rx="3.2" ry="5.5" transform="rotate(28 41.5 28)" fill="#fff" opacity=".22"/>`;
  if (view === 'peek') return `<svg viewBox="22 0 56 72" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${pin}<g class="eyes">${eyes}</g>${mouth}${top}</svg>`; // no background, head and shoulders; eyes blink (CSS)
  const box = view === 'head' ? '23 0 54 54' : '-6 -4 112 104';
  // The background rect is huge and overflow is visible, so it fills any tile shape around the figure.
  return `<svg viewBox="${box}" preserveAspectRatio="${view === 'head' ? 'xMidYMid' : 'xMidYMax'} meet" style="overflow:visible" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
    `<rect x="-2000" y="-2000" width="4100" height="4100" fill="${AV.bg[a.bg]}"/>${pin}${eyes}${mouth}${top}</svg>`;
}
let myAvatar;
// A new random lil guy every time you enter (server makes the color unique in the room),
// unless you saved one in settings: that one is remembered and always used.
let avatarCustom = false;
try {
  const c = localStorage.getItem('teAvatarCustom');
  if (c) {
    const a = JSON.parse(c);
    // saved before the hat list shrank (8 -> 5): keep the same hat where it still exists
    if (!a.v && Number.isInteger(a.acc)) a.acc = [0, 0, 0, 1, 2, 0, 3, 4][a.acc] ?? 0;
    myAvatar = cleanAvatar(a); avatarCustom = true;
  }
} catch {}
if (!myAvatar) myAvatar = randomAvatar();
localStorage.removeItem('teAvatar'); // old auto-saved random one

// A person's color = their lil guy's body color. Used for call outline + name in chat.
function colorOf(id) {
  if (id === myId) return AV.body[myAvatar.body];
  const u = users.find((x) => x.id === id);
  return u ? AV.body[cleanAvatar(u.avatar).body] : null;
}
function recolorNames() {
  document.querySelectorAll('#msgs b[data-uid]').forEach((b) => { const c = colorOf(b.dataset.uid); if (c) b.style.setProperty('--uc', c); });
}

// ---------------- call (WebRTC mesh; server only relays signaling) ----------------
// STUN by default; the server adds a TURN relay when one is configured (needed across some networks, e.g. mobile data).
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
fetch('/ice').then((r) => r.json()).then((j) => { if (Array.isArray(j.iceServers) && j.iceServers.length) ICE.iceServers = j.iceServers; }).catch(() => {});
const MIC_CONSTRAINTS = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const peers = new Map(); // userId -> { pc, senders: {audio, video}, stream }
const tiles = new Map(); // userId -> { tile, video, avatar, avKey, label, micOff }
let inCall = false;
// Real device tracks only exist while switched on. Off = track stopped (camera light / mic indicator go off).
const local = { audio: null, video: null };
const localStream = new MediaStream();

// ---------------- volumes (all saved on this device only) ----------------
// Mic volume: my mic goes through a gain node before it's sent (0–200%).
// Call volume + each person's volume: how loud others play here. Nobody else is affected.
const store = (k, d) => { const v = parseFloat(localStorage.getItem(k)); return Number.isFinite(v) ? v : d; };
let micGain = store('gwMicVol', 1), callVol = store('gwCallVol', 1);
let peerVols = {}; try { peerVols = JSON.parse(localStorage.getItem('gwPeerVols')) || {}; } catch {}
let audioCtx = null, micChain = null;
const volKey = (id) => users.find((u) => u.id === id)?.name || id; // by name, so it survives reconnects
function setPeerVol(id, v) { peerVols[volKey(id)] = v; localStorage.setItem('gwPeerVols', JSON.stringify(peerVols)); applyVolumes(); }
function applyVolumes() {
  for (const [id, t] of tiles) {
    if (id === myId) continue;
    const pv = peerVols[volKey(id)] ?? 1;
    if (document.activeElement !== t.vol) { t.vol.value = pv; fillRange(t.vol); }
    t.video.volume = Math.max(0, Math.min(1, callVol * pv));
  }
}
// ---------------- who's talking: their name plate lights up ----------------
// Each person's audio feeds an analyser (nothing is played through it); a loop checks the level ~8x a second.
const levels = new Map(); // userId -> { src, an, buf, until }
function watchLevel(id, src) {
  unwatchLevel(id);
  const an = audioCtx.createAnalyser(); an.fftSize = 512;
  src.connect(an);
  levels.set(id, { src, an, buf: new Float32Array(an.fftSize), until: 0 });
}
function unwatchLevel(id) {
  const l = levels.get(id); if (!l) return;
  try { l.src.disconnect(l.an); } catch {}
  levels.delete(id);
  tiles.get(id)?.tile.classList.remove('talking');
}
setInterval(() => {
  const now = performance.now();
  for (const [id, l] of levels) {
    l.an.getFloatTimeDomainData(l.buf);
    let sum = 0; for (const v of l.buf) sum += v * v;
    const muted = id === myId ? !local.audio : !users.find((u) => u.id === id)?.mic;
    if (!muted && Math.sqrt(sum / l.buf.length) > 0.02) l.until = now + 350; // short hold so the light doesn't flicker
    tiles.get(id)?.tile.classList.toggle('talking', now < l.until);
  }
}, 120);
// Audio contexts start suspended until the page gets a click.
addEventListener('pointerdown', () => audioCtx?.state === 'suspended' && audioCtx.resume().catch(() => {}));

// Wrap a raw mic track: raw -> gain -> new track (the one that gets sent).
function gainTrack(raw) {
  try {
    audioCtx ||= new AudioContext();
    audioCtx.resume().catch(() => {});
    const src = audioCtx.createMediaStreamSource(new MediaStream([raw]));
    const gain = audioCtx.createGain(); gain.gain.value = micGain;
    const dest = audioCtx.createMediaStreamDestination();
    src.connect(gain).connect(dest);
    micChain = { src, gain };
    watchLevel(myId, src);
    return dest.stream.getAudioTracks()[0];
  } catch { micChain = null; return raw; }
}

const ICON = {
  mic: '<svg viewBox="0 0 24 24"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11z"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11z"/></svg>',
};

function ensureTile(id) {
  if (tiles.has(id)) return tiles.get(id);
  const tile = document.createElement('div');
  tile.className = 'tile novid';
  const v = document.createElement('video');
  v.autoplay = true; v.playsInline = true;
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  const label = document.createElement('div');
  label.className = 'lbl';
  label.innerHTML = '<span class="nm"></span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>';
  const micOff = document.createElement('div');
  micOff.className = 'micOff';
  micOff.innerHTML = ICON.mic;
  micOff.title = 'Mic off';
  // their volume, only on this device (hidden on my own tile)
  const volBox = document.createElement('label');
  volBox.className = 'tileVol';
  volBox.innerHTML = '<svg class="i"><use href="#i-volume"/></svg>';
  const vol = document.createElement('input');
  vol.type = 'range'; vol.min = 0; vol.max = 1; vol.step = 0.05;
  vol.title = 'Their volume (only for you)';
  vol.oninput = () => { setPeerVol(id, +vol.value); fillRange(vol); };
  const mute = document.createElement('button');
  mute.type = 'button'; mute.className = 'muteBtn'; mute.textContent = 'Mute'; mute.hidden = true;
  mute.title = 'Mute them for everyone. Only they can turn their mic back on.';
  mute.onclick = (e) => { e.stopPropagation(); socket.emit('mute-user', id); };
  volBox.append(vol, mute);
  tile.append(v, avatar, label, micOff, volBox);
  mainEl.appendChild(tile);
  const t = { tile, video: v, avatar, avKey: '', label, micOff, vol, mute, ar: 4 / 3, vidAr: 0 };
  tiles.set(id, t);
  hookTile(id, t);
  return t;
}

// My own tile gets small mic/cam buttons that show on hover.
function addTileControls(t) {
  if (t.ctl) return;
  const ctl = document.createElement('div');
  ctl.className = 'tileCtl';
  const mk = (kind) => {
    const b = document.createElement('button');
    b.className = 'ic ' + kind;
    b.innerHTML = ICON[kind];
    b.setAttribute('aria-label', kind === 'cam' ? 'Camera' : 'Mic');
    b.onclick = (e) => { e.stopPropagation(); toggleDevice(kind === 'cam' ? 'video' : 'audio'); };
    ctl.appendChild(b);
    return b;
  };
  t.micBtn = mk('mic');
  t.camBtn = mk('cam');
  t.tile.appendChild(ctl);
  t.ctl = ctl;
}

function renderTiles() {
  for (const [id, t] of tiles) if (!users.some((u) => u.id === id)) { t.tile.remove(); tiles.delete(id); delete L.tiles[id]; }
  for (const u of users) {
    const t = ensureTile(u.id);
    const me = u.id === myId;
    const camOn = u.inCall && (me ? !!local.video : u.cam);
    t.tile.classList.toggle('me', me);
    t.tile.classList.toggle('incall', !!u.inCall);
    t.tile.classList.toggle('novid', !camOn);
    updateAr(t);
    t.micOff.hidden = !u.inCall || (me ? !!local.audio : u.mic);
    if (!me) t.mute.hidden = !(inCall && u.inCall && u.mic);
    t.label.firstChild.textContent = (me ? 'You' : u.name) + (u.inCall ? '' : ' · not in call');
    const av = JSON.stringify(me ? myAvatar : cleanAvatar(u.avatar));
    if (t.avKey !== av + isGala()) { t.avKey = av + isGala(); t.avatar.innerHTML = avatarSvg(JSON.parse(av)); }
    t.tile.style.setProperty('--uc', AV.body[JSON.parse(av).body]);
    if (me) {
      // Never play my own audio back to me (feedback).
      t.video.muted = true; t.video.volume = 0;
      const want = inCall ? localStream : null;
      if (t.video.srcObject !== want) t.video.srcObject = want;
      addTileControls(t);
      t.micBtn.classList.toggle('off', !local.audio);
      t.camBtn.classList.toggle('off', !local.video);
      t.micBtn.title = local.audio ? 'Turn mic off' : 'Turn mic on';
      t.camBtn.title = local.video ? 'Turn camera off' : 'Turn camera on';
      t.micBtn.setAttribute('aria-pressed', !!local.audio); t.camBtn.setAttribute('aria-pressed', !!local.video);
      t.ctl.hidden = !inCall;
    }
  }
  $('#callVolBox').hidden = $('#micVolBox').hidden = !inCall;
  applyVolumes();
  // Mic / Camera toggles in the call header (always visible while in the call)
  for (const [id, kind, name] of [['#micBtn', 'audio', 'Mic'], ['#camBtn', 'video', 'Camera']]) {
    const b = $(id), on = !!local[kind];
    b.hidden = !inCall;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
    b.title = (on ? 'Turn ' : 'Turn ') + name.toLowerCase() + (on ? ' off' : ' on');
  }
  layout();
}
$('#micBtn').onclick = () => toggleDevice('audio');
$('#micVol').value = micGain; fillRange($('#micVol'));
$('#micVol').oninput = (e) => {
  micGain = +e.target.value; fillRange(e.target);
  if (micChain) micChain.gain.gain.value = micGain;
  $('#micVolPct').textContent = Math.round(micGain * 100) + '%';
  localStorage.setItem('gwMicVol', micGain);
};
$('#micVolPct').textContent = Math.round(micGain * 100) + '%';
$('#callVol').value = callVol; fillRange($('#callVol'));
$('#callVol').oninput = (e) => { callVol = +e.target.value; fillRange(e.target); localStorage.setItem('gwCallVol', callVol); applyVolumes(); };
$('#camBtn').onclick = () => toggleDevice('video');

const avState = () => ({ cam: !!local.video, mic: !!local.audio });

// kind: 'audio' | 'video'. On: open the device. Off: stop the track so the hardware is released.
// Every device track this page ever opened, so "off" can't miss one.
const opened = { audio: new Set(), video: new Set() };
const pending = { audio: false, video: false };

function stopDevice(kind) {
  for (const tr of opened[kind]) { tr.onended = null; tr.stop(); localStream.removeTrack(tr); }
  opened[kind].clear();
  if (kind === 'audio' && micChain) { micChain.src.disconnect(); micChain.gain.disconnect(); micChain = null; unwatchLevel(myId); }
  local[kind] = null;
}

async function toggleDevice(kind) {
  if (!inCall || pending[kind]) return; // ignore clicks while the device is still opening
  if (local[kind]) {
    stopDevice(kind);
  } else {
    pending[kind] = true;
    try {
      const s = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: MIC_CONSTRAINTS } : { video: true });
      s.getTracks().forEach((t) => opened[t.kind].add(t));
      const tr = s.getTracks().find((t) => t.kind === kind);
      if (!inCall || !tr) { s.getTracks().forEach((t) => { t.stop(); opened[t.kind].delete(t); }); return; }
      const out = kind === 'audio' ? gainTrack(tr) : tr;
      if (out !== tr) opened.audio.add(out);
      local[kind] = out;
      localStream.addTrack(out);
      tr.onended = () => { if (local[kind] === out) { stopDevice(kind); pushTracks(); } };
    } catch (e) {
      addMsg({ system: true, text: `Couldn't turn on the ${kind === 'audio' ? 'mic' : 'camera'}: ${e.name}` + (location.protocol === 'http:' && location.hostname !== 'localhost' ? ' (needs the https link)' : '') });
    } finally {
      pending[kind] = false;
    }
  }
  pushTracks();
}
// Closing / leaving the page always releases camera + mic.
addEventListener('pagehide', () => { stopDevice('audio'); stopDevice('video'); });

// Send current tracks (or nothing) to every peer, then tell the room.
function pushTracks() {
  for (const p of peers.values()) {
    p.senders.audio?.replaceTrack(local.audio).catch(() => {});
    p.senders.video?.replaceTrack(local.video).catch(() => {});
  }
  socket.emit('av-state', avState());
  renderTiles();
}

function createPeer(id, initiator) {
  const pc = new RTCPeerConnection(ICE);
  const t = ensureTile(id);
  const peer = { pc, senders: {}, stream: new MediaStream() };
  peers.set(id, peer);
  t.video.muted = false;
  t.video.srcObject = peer.stream;

  if (initiator) {
    // Fixed audio + video slots for the whole call; turning devices on/off only swaps the track.
    peer.senders.audio = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
    peer.senders.video = pc.addTransceiver('video', { direction: 'sendrecv' }).sender;
    peer.senders.audio.replaceTrack(local.audio);
    peer.senders.video.replaceTrack(local.video);
  }

  pc.onicecandidate = (e) => e.candidate && socket.emit('rtc-signal', { to: id, data: { candidate: e.candidate } });
  pc.ontrack = (e) => {
    if (!peer.stream.getTracks().includes(e.track)) peer.stream.addTrack(e.track);
    if (e.track.kind === 'audio') {
      try { audioCtx ||= new AudioContext(); watchLevel(id, audioCtx.createMediaStreamSource(new MediaStream([e.track]))); } catch {}
    }
    t.video.play?.().catch(() => {});
  };
  pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) dropPeer(id); };

  if (initiator) {
    pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => socket.emit('rtc-signal', { to: id, data: { sdp: pc.localDescription } }));
  }
  return peer;
}

function dropPeer(id) {
  const p = peers.get(id);
  if (!p) return;
  p.pc.close();
  peers.delete(id);
  unwatchLevel(id);
  const t = tiles.get(id);
  if (t) t.video.srcObject = null;
}

socket.on('rtc-peers', (ids) => ids.forEach((id) => createPeer(id, true)));
socket.on('rtc-left', dropPeer);
socket.on('rtc-signal', async ({ from, data }) => {
  if (!inCall) return;
  const peer = peers.get(from) || createPeer(from, false);
  const pc = peer.pc;
  try {
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      if (data.sdp.type === 'offer') {
        // Answerer: reuse the offer's audio/video slots for sending too.
        for (const tr of pc.getTransceivers()) {
          const kind = tr.receiver.track.kind;
          tr.direction = 'sendrecv';
          peer.senders[kind] = tr.sender;
          await tr.sender.replaceTrack(local[kind]);
        }
        await pc.setLocalDescription(await pc.createAnswer());
        socket.emit('rtc-signal', { to: from, data: { sdp: pc.localDescription } });
      }
    } else if (data.candidate) {
      await pc.addIceCandidate(data.candidate);
    }
  } catch (e) { console.warn('rtc', e); }
});

// Everyone in the room is in the call (no leave button), with camera and mic OFF: no device is opened until the user turns one on.
// leaveCall only runs to reset before re-joining after a reconnect.
function joinCall() {
  inCall = true;
  socket.emit('rtc-join', avState());
  renderTiles();
}
function leaveCall() {
  inCall = false;
  socket.emit('rtc-leave');
  for (const id of [...peers.keys()]) dropPeer(id);
  stopDevice('audio');
  stopDevice('video');
  renderTiles();
}

// ---------------- settings: edit my lil guy ----------------
let draftAvatar = null;
// One row per part next to the lil guy: ‹ value › for the shapes, swatches for the colours.
const PARTS = [['acc', 'Hat'], ['eyes', 'Eyes'], ['mouth', 'Mouth'], ['body', 'Colour'], ['bg', 'Background']];
const SWATCHES = new Set(['body', 'bg']);
const partValue = (k, i) => AV[k][i][0].toUpperCase() + AV[k][i].slice(1);
{
  const rig = $('#guyRig');
  PARTS.forEach(([k, label]) => {
    const row = document.createElement('div'); row.className = 'rigRow';
    const lab = document.createElement('span'); lab.className = 'rigLabel'; lab.textContent = label; row.append(lab);
    if (SWATCHES.has(k)) {
      const sw = document.createElement('div'); sw.className = 'rigSwatches'; sw.setAttribute('role', 'radiogroup'); sw.setAttribute('aria-label', label);
      AV[k].forEach((c, i) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'rigSw' + (k === 'bg' ? ' sq' : '');
        b.dataset.k = k; b.dataset.i = i; b.style.setProperty('--chip', c);
        b.setAttribute('role', 'radio'); b.setAttribute('aria-label', `${label} ${i + 1} of ${AV[k].length}`);
        sw.append(b);
      });
      row.append(sw);
    } else {
      const step = document.createElement('div'); step.className = 'rigStep';
      for (const side of ['L', 'R']) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'icon rigArrow'; btn.dataset.k = k; btn.dataset.step = side === 'L' ? -1 : 1;
        btn.setAttribute('aria-label', `${side === 'L' ? 'Previous' : 'Next'} ${label.toLowerCase()}`);
        btn.innerHTML = `<svg class="i"><use href="#i-${side === 'L' ? 'left' : 'right'}"/></svg>`;
        if (side === 'R') { const v = document.createElement('span'); v.className = 'rigValue'; v.id = 'rigV_' + k; step.append(v); }
        step.append(btn);
      }
      row.append(step);
    }
    rig.appendChild(row);
  });
}
function renderSettings() {
  $('#avPreview').innerHTML = avatarSvg(draftAvatar);
  $('.guyCard').style.setProperty('--uc', AV.body[draftAvatar.body]);
  $('#avPlate').textContent = $('#nameIn').value.trim() || 'You';
  for (const [k] of PARTS) {
    if (SWATCHES.has(k)) $('#guyRig').querySelectorAll(`.rigSw[data-k="${k}"]`).forEach((b) => { const on = +b.dataset.i === draftAvatar[k]; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on); });
    else $('#rigV_' + k).textContent = partValue(k, draftAvatar[k]);
  }
}
function setTab(which) {
  const guy = which === 'guy';
  $('#tabGuy').setAttribute('aria-selected', guy); $('#tabRoom').setAttribute('aria-selected', !guy);
  $('#paneGuy').hidden = $('#footGuy').hidden = !guy;
  $('#paneRoom').hidden = $('#footRoom').hidden = guy;
}
$('#tabGuy').onclick = () => setTab('guy');
$('#tabRoom').onclick = () => setTab('room');
$('.setTabs').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const r = $('#tabGuy').getAttribute('aria-selected') === 'true'; setTab(r ? 'room' : 'guy'); $(r ? '#tabRoom' : '#tabGuy').focus(); }
});
$('#setClose').onclick = () => $('#settings').close();
$('#settingsBtn').onclick = () => { draftAvatar = { ...myAvatar }; renderSettings(); setTab('guy'); $('#settings').showModal(); };
$('#settings').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-k]'); if (!btn) return;
  const k = btn.dataset.k, n = AV[k].length;
  draftAvatar[k] = btn.dataset.i != null ? +btn.dataset.i : (draftAvatar[k] + +btn.dataset.step + n) % n; renderSettings();
});
// lil guys peeking over the join card: the friends already in the room (or three stand-ins),
// and yours joins them once you type your name. Only re-drawn when the line-up changes, so they don't re-pop on every key.
const STAND_INS = [{ body: 2, acc: 2, eyes: 1, mouth: 1 }, { body: 0, acc: 0, eyes: 0, mouth: 0 }, { body: 5, acc: 0, eyes: 3, mouth: 4 }];
let joinCrowd = STAND_INS, joinGuysKey = '', crowdKey = '';
function renderJoinGuys() {
  const me = $('#nameIn').value.trim() ? [myAvatar] : [];
  const list = [...joinCrowd, ...me].map((a) => ({ bg: 0, ...a }));
  const key = JSON.stringify(list) + isGala(), ck = JSON.stringify(joinCrowd);
  if (key === joinGuysKey) return;
  const box = $('#joinGuys'), sameCrowd = ck === crowdKey && box.children.length;
  joinGuysKey = key; crowdKey = ck;
  box.innerHTML = list.map((a, i) => avatarSvg(a, 'peek').replace('<svg ', `<svg class="${me.length && i === list.length - 1 ? 'me' : ''}" `)).join('');
  // only the newcomer pops in when the crowd itself didn't change
  if (sameCrowd) box.classList.add('settled'); else box.classList.remove('settled');
}
renderJoinGuys();
$('#nameIn').addEventListener('input', renderJoinGuys);
$('#avRandom').onclick = () => { draftAvatar = randomAvatar(); renderSettings(); };
$('#avSave').onclick = () => {
  myAvatar = cleanAvatar(draftAvatar);
  avatarCustom = true;
  localStorage.setItem('teAvatarCustom', JSON.stringify({ ...myAvatar, v: 2 }));
  socket.emit('avatar', myAvatar);
  $('#settings').close();
  renderTiles();
};
$('#avCancel').onclick = () => $('#settings').close();
$('#roomCancel').onclick = () => $('#settings').close();

// ======================================================================
// Join
// ======================================================================
// ---------------- room name + theme ----------------
const THEMES = [
  { id: 'strike', name: 'Strike' },
  { id: 'cosmic', name: 'Cosmic' },
  { id: 'arcade', name: 'Arcade' },
  { id: 'diner', name: 'Diner' },
  { id: 'maple', name: 'Maple' },
  { id: 'gala', name: 'Gala Night', secret: true }, // only for rooms named "…oscar…", unlocked by tapping the title
];
function isGala() { return document.documentElement.dataset.theme === 'gala'; } // hoisted: lil guys are drawn before this point
const galaName = (...names) => names.some((n) => /oscar/i.test(String(n || '')));
const galaKey = 'gwGalaRooms';
const galaUnlocked = (slug) => { try { return JSON.parse(localStorage.getItem(galaKey) || '[]').includes(slug); } catch { return false; } };
function galaUnlock(slug) {
  try { const l = JSON.parse(localStorage.getItem(galaKey) || '[]'); if (!l.includes(slug)) localStorage.setItem(galaKey, JSON.stringify([...l, slug].slice(-50))); } catch {}
}
// Words that change in Gala Night: [element, property, normal, gala]
const COPY = [
  ['#loadBtn', 'textContent', 'Load', 'Roll film'],
  ['#urlIn', 'placeholder', 'Paste a YouTube, Netflix, Disney+ or video link', 'Paste tonight’s feature'],
  ['#copyLink .lblTxt', 'textContent', 'Invite', 'Invitations'],
  ['.emptyHead > b', 'textContent', 'Ready when you are', 'The stage is set'],
  ['.emptyLine', 'firstChild', 'Load a link above, or ', 'Roll tonight’s feature above, or '],
  ['#playGameBtn', 'textContent', 'Play a game', 'Intermission games'],
  ['#gamePickTitle', 'textContent', 'Pick a game', 'Intermission'],
  ['#chat .wt', 'textContent', 'Chat', 'The lobby'],
  ['#cams .wt', 'textContent', 'Call', 'Guests'],
  ['#chatIn', 'placeholder', 'Message…', 'Say a few words…'],
  ['#nowShowing .nsLabel', 'textContent', 'Now showing', 'Tonight’s feature'],
];
const inviteWord = () => (isGala() ? 'Invitations' : 'Invite');
function applyCopy() {
  const g = isGala();
  for (const [sel, prop, normal, gala] of COPY) {
    const el = $(sel); if (!el) continue;
    if (prop === 'firstChild') { if (el.firstChild?.nodeType === 3) el.firstChild.textContent = g ? gala : normal; }
    else if (!(sel === '#copyLink .lblTxt' && $('#copyLink').classList.contains('done'))) el[prop] = g ? gala : normal;
  }
}
// System lines read differently in Gala Night (decided when shown, so switching theme keeps old lines as they were)
function galaLine(t) {
  if (!isGala()) return t;
  return t.replace(/^(.+) joined$/, '$1 arrived on the red carpet').replace(/^(.+) left$/, '$1 left the theatre');
}
const applyTheme = (id) => {
  const prev = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = THEMES.some((t) => t.id === id) ? id : 'strike';
  if (prev !== document.documentElement.dataset.theme) { applyCopy(); if (myId) renderTiles(); else renderJoinGuys(); }
};
const slugify = (t) => String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

// Theme picker: swatch buttons; onPick(id) when one is clicked.
function themePicker(box, selected, onPick, slug) {
  box.textContent = '';
  for (const t of THEMES) {
    if (t.secret && selected !== t.id && !(galaName(slug) && galaUnlocked(slug))) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.theme = t.id;
    b.className = t.id === selected ? 'sel' : '';
    const sw = document.createElement('span');
    sw.className = 'sw';
    b.append(sw, document.createTextNode(t.name));
    b.onclick = () => { box.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b)); onPick(t.id); };
    box.appendChild(b);
  }
}

let roomSlug = null, roomMeta = { title: 'groupwatching', theme: 'strike' };
function applyMeta(m) {
  if (!m) return;
  const reveal = roomMeta.theme !== 'gala' && m.theme === 'gala' && myId; // the room turns gala behind the envelope
  if (reveal) galaReveal(() => applyTheme(roomMeta.theme));
  roomMeta = m;
  $('#siteTitle').classList.toggle('galaTap', m.theme !== 'gala' && galaName(roomSlug, m.title));
  $('#siteTitle').textContent = m.title;
  document.body.classList.toggle('noBrand', !!m.hideBrand);
  document.title = m.title + (m.hideBrand ? '' : ' · groupwatching');
  if (!reveal) applyTheme(m.theme);
}
socket.on('meta', applyMeta);

// "And the theme goes to…": a gold envelope opens, the card rises, gold confetti; click or wait to close.
function galaReveal(done) {
  if ($('#galaReveal')) return;
  const box = document.createElement('div');
  box.id = 'galaReveal';
  box.setAttribute('role', 'status');
  const r = Math.random;
  const fetti = Array.from({ length: 70 }, () => {
    const a = r() * Math.PI * 2, d = 180 + r() * 420;
    return `<i class="grFetti" style="--x:${(Math.cos(a) * d).toFixed(0)}px;--y:${(Math.sin(a) * d * 0.7 + 260).toFixed(0)}px;--r:${(r() * 900 - 450).toFixed(0)}deg;--dl:${(900 + r() * 300).toFixed(0)}ms;width:${(4 + r() * 5).toFixed(1)}px;height:${(7 + r() * 8).toFixed(1)}px;background:${r() < 0.8 ? '#d4b26a' : '#f3ead6'}"></i>`;
  }).join('');
  box.innerHTML = `<div class="grEnv"><div class="grBack"></div><div class="grCard"><small>And the theme goes to…</small><b>Gala Night</b><span>Unlocked for this room</span></div><div class="grFront"></div><div class="grSeal"></div></div>${fetti}`;
  document.body.appendChild(box);
  let closed = false, did = false;
  const apply = () => { if (!did) { did = true; done?.(); } }; // the page turns gala behind the card, so closing reveals it
  setTimeout(apply, 1400);
  const close = () => {
    if (closed) return; closed = true;
    apply();
    box.classList.add('out');
    setTimeout(() => box.remove(), 460);
  };
  box.addEventListener('click', close);
  setTimeout(close, 3600);
}
$('#siteTitle').addEventListener('click', () => {
  if (!$('#siteTitle').classList.contains('galaTap')) return;
  galaUnlock(roomSlug);
  socket.emit('meta', { theme: 'gala' }); // the envelope opens for everyone when the room's theme changes
});

// Join screen: new room → pick a theme; existing room → show its name + theme.
let joinTheme = 'strike', infoT = null, infoReq = 0;
const JOIN_SUB = $('#joinSub').textContent;
const pickJoinTheme = () => themePicker($('#joinThemes'), joinTheme, (id) => { joinTheme = id; applyTheme(id); joinWords(); }, slugify($('#roomIn').value));
pickJoinTheme();
let joinIsNew = false;
function joinWords() { if (joinIsNew) $('#joinBtn').textContent = joinTheme === 'gala' ? 'Start the ceremony' : 'Start the room'; }
$('#joinTitle').addEventListener('click', () => {
  if (!$('#joinTitle').classList.contains('galaTap')) return;
  $('#joinTitle').classList.remove('galaTap');
  galaUnlock(slugify($('#roomIn').value));
  galaReveal(() => { joinTheme = 'gala'; applyTheme('gala'); pickJoinTheme(); joinWords(); });
});
async function checkRoom() {
  const raw = $('#roomIn').value.trim(), slug = slugify(raw), req = ++infoReq;
  $('#joinTitle').classList.remove('galaTap'); joinIsNew = false;
  if (joinTheme === 'gala' && !galaName(raw)) { joinTheme = 'strike'; pickJoinTheme(); }
  if (!slug) { $('#roomInfo').textContent = ''; $('#joinThemes').hidden = true; $('#joinTitle').textContent = 'groupwatching'; $('#joinBtn').textContent = 'Join room'; joinCrowd = STAND_INS; renderJoinGuys(); return; }
  const info = await fetch('/room-info?room=' + encodeURIComponent(slug)).then((r) => r.json()).catch(() => null);
  if (!info || req !== infoReq) return;
  const info2 = $('#roomInfo');
  info2.textContent = '';
  if (info.exists) {
    // the people already inside, each name in their own colour (the guys peeking over the card)
    if (info.names?.length) {
      info.names.forEach((n, i) => {
        if (i) info2.append(i === info.names.length - 1 && info.people === info.names.length ? ' and ' : ', ');
        const b = document.createElement('b'); b.textContent = n;
        const body = info.guys?.[i]?.body; if (Number.isInteger(body) && AV.body[body]) b.style.setProperty('--uc', AV.body[body]);
        info2.append(b);
      });
      info2.append((info.people > info.names.length ? ` and ${info.people - info.names.length} more` : '') + (info.people === 1 ? ' is' : ' are') + ' here.');
    } else info2.append('Nobody is here yet.');
    if (invited) { $('#roomLbl').hidden = true; $('#joinSub').textContent = "You're invited. Pick a name and step in."; }
    joinCrowd = info.guys?.length ? info.guys : STAND_INS; renderJoinGuys();
    $('#joinBtn').textContent = info.people ? 'Join room' : 'Start the room';
    $('#joinThemes').hidden = true;
    $('#joinTitle').textContent = info.title;
    applyTheme(info.theme);
  } else {
    if (invited) { $('#roomLbl').hidden = false; $('#joinSub').textContent = JOIN_SUB; }
    joinCrowd = STAND_INS; renderJoinGuys();
    joinIsNew = true; joinWords();
    info2.append('New room. Pick its look. You can change it later in Settings.');
    pickJoinTheme();
    $('#joinThemes').hidden = false;
    $('#joinTitle').textContent = raw;
    $('#joinTitle').classList.toggle('galaTap', galaName(raw) && joinTheme !== 'gala');
    applyTheme(joinTheme);
  }
}
$('#roomIn').addEventListener('input', () => { clearTimeout(infoT); infoT = setTimeout(checkRoom, 250); });

// Settings → Room
let setTheme = null;
$('#settingsBtn').addEventListener('click', () => {
  $('#roomTitleIn').value = roomMeta.title;
  setTheme = roomMeta.theme;
  themePicker($('#setThemes'), setTheme, (id) => { setTheme = id; }, roomSlug);
  $('#hideBrandChk').checked = !!roomMeta.hideBrand;
});
$('#roomSave').onclick = () => {
  socket.emit('meta', { title: $('#roomTitleIn').value.trim(), theme: setTheme, hideBrand: $('#hideBrandChk').checked });
  $('#settings').close();
};

const params = new URLSearchParams(location.search);
const invited = !!params.get('room');
$('#nameIn').value = localStorage.getItem('28name') || '';
renderJoinGuys();
if (params.get('room')) {
  // invite link: show the room's real name if it exists
  $('#roomIn').value = params.get('room');
  fetch('/room-info?room=' + encodeURIComponent(params.get('room'))).then((r) => r.json()).then((i) => { if (i.title) $('#roomIn').value = i.title; checkRoom(); }).catch(() => {});
}

// Ask for camera + mic permission up front (on the Join click), then release the devices at once:
// you join with both OFF, and turning them on later needs no extra prompt.
async function askAvPermission() {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) return 'unavailable';
  try {
    const states = await Promise.all(['camera', 'microphone'].map((n) => navigator.permissions.query({ name: n }).then((r) => r.state)));
    if (states.every((x) => x === 'granted')) return 'granted';
  } catch { /* permissions API not supported for these names (e.g. Safari): just ask */ }
  const grab = async (c) => { const st = await md.getUserMedia(c); st.getTracks().forEach((t) => t.stop()); };
  try { await grab({ audio: true, video: true }); return 'granted'; }
  catch (e) {
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') {
      try { await grab({ audio: true }); return 'mic-only'; } catch {}
    }
    return e.name;
  }
}

$('#joinForm').onsubmit = async (e) => {
  e.preventDefault();
  const btn = e.submitter || $('#joinForm button[type=submit]');
  btn.disabled = true; btn.textContent = 'Joining…';
  const perm = await askAvPermission();
  const name = $('#nameIn').value.trim(), title = $('#roomIn').value.trim();
  const room = roomSlug = slugify(title) || Math.random().toString(36).slice(2, 8);
  localStorage.setItem('28name', name);
  history.replaceState(null, '', '?room=' + encodeURIComponent(room));
  $('#join').hidden = true;
  $('#app').hidden = false;
  socket.connect();
  socket.once('connect', async () => {
    await syncClock();
    socket.emit('join', { room, name, avatar: myAvatar, custom: avatarCustom, title, theme: joinTheme }, ({ id, state, layout: lay, avatar: given, meta, error, subSearch }) => {
      $('#osOpen').hidden = !subSearch; if (!subSearch) setOsOpen(false);
      if (error === 'closed') { alert('This room was closed for breaking the groupwatching terms.'); location.href = '/'; return; }
      if (given) myAvatar = cleanAvatar(given);
      applyMeta(meta);
      myId = id; if (lay) L = cleanLayout(lay); applyState(state, true); layout();
      joinCall(); // always in the call, camera + mic off
      gamesFetch();
      if (perm === 'unavailable') addMsg({ system: true, text: 'Camera/mic need the https link on this device. You can still watch and chat.' });
      else if (perm !== 'granted' && perm !== 'mic-only') addMsg({ system: true, text: 'Camera/mic access was blocked. Allow it in the browser’s site settings to use them.' });
      else if (perm === 'mic-only') addMsg({ system: true, text: 'No camera found; mic only.' });
    });
  });
};
// Re-join after a dropped connection.
let serverBuild = null;
socket.on('build', (b) => {
  if (serverBuild && b !== serverBuild) { stopDevice('audio'); stopDevice('video'); location.reload(); }
  serverBuild = b;
});
socket.on('connect', () => {
  if (myId) socket.emit('join', { room: roomSlug, name: $('#nameIn').value.trim(), avatar: myAvatar, custom: avatarCustom }, ({ id, state, layout: lay, avatar: given, error, subSearch }) => {
    if (error) return;
    $('#osOpen').hidden = !subSearch; if (!subSearch) setOsOpen(false);
      if (given) myAvatar = cleanAvatar(given);
    myId = id; if (lay) L = cleanLayout(lay); applyState(state, true); layout();
    if (inCall) leaveCall();
    joinCall(); // back in the call after a reconnect (devices off)
    gamesFetch();
  });
});

let invT = null;
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#invitePop, #copyLink')) $('#invitePop').hidden = true; });
$('#copyLink').onclick = async () => {
  let link = `${location.origin}/?room=${encodeURIComponent(roomSlug)}`;
  if (['localhost', '127.0.0.1'].includes(location.hostname)) {
    const lan = await fetch('/lan').then((r) => r.json()).catch(() => ({}));
    if (lan.ip) link = `https://${lan.ip}:${lan.httpsPort}/${location.search}`;
  }
  const text = `${roomMeta.hideBrand ? 'Come watch with us' : 'Come watch with us on groupwatching'}: “${roomMeta.title}”\n${link}`;
  const ok = await navigator.clipboard?.writeText(text).then(() => true, () => false);
  // show what was copied and how the link will look in a chat app
  $('#invImg').src = `/og/${encodeURIComponent(roomSlug)}.png?v=${encodeURIComponent(roomMeta.theme + (roomMeta.hideBrand ? 'h' : '') + roomMeta.title)}`;
  $('#invText').textContent = text;
  $('#invitePop .invNote').textContent = ok ? 'Copied. Paste it in your group chat.' : 'Copy this and send it to your friends.';
  $('#invitePop').hidden = false;
  clearTimeout(invT); invT = setTimeout(() => { $('#invitePop').hidden = true; }, 6000);
  const lbl = $('#copyLink .lblTxt');
  lbl.textContent = ok ? 'Copied' : inviteWord();
  $('#copyLink').classList.toggle('done', !!ok);
  clearTimeout(lbl._t); lbl._t = setTimeout(() => { lbl.textContent = inviteWord(); $('#copyLink').classList.remove('done'); }, 1800);
};

// ======================================================================
// Subtitles: one .srt / .vtt per room, shown to everyone over the video.
// Load from a file (button or drag-and-drop anywhere).
// Timing offset, size and "show for me" are per viewer.
// ======================================================================
let subCues = [], subMeta = null, subOffset = 0, subShown = '';
const subPrefs = JSON.parse(localStorage.getItem('teSubs') || '{}');
let subSize = subPrefs.size || 1, subShow = subPrefs.show !== false;
const saveSubPrefs = () => localStorage.setItem('teSubs', JSON.stringify({ size: subSize, show: subShow }));

function parseTime(t) {
  const m = t.trim().match(/(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/);
  if (!m) return null;
  return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4].padEnd(3, '0')) / 1000;
}
function parseSubs(text) {
  const cues = [];
  const blocks = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const s = parseTime(a), e = parseTime(z);
    if (s == null || e == null) continue;
    const body = lines.slice(i + 1).join('\n').replace(/<[^>]*>/g, '').replace(/\{\\[^}]*\}/g, '').trim();
    if (body) cues.push({ s, e, text: body });
  }
  return cues.sort((x, y) => x.s - y.s);
}
function cueAt(t) {
  let lo = 0, hi = subCues.length - 1, found = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (subCues[mid].s <= t) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  // overlapping cues: show every cue that covers t, a few back from the last one that started
  const out = [];
  for (let k = Math.max(0, found - 4); k <= found; k++) if (subCues[k].s <= t && t < subCues[k].e) out.push(subCues[k].text);
  return out.join('\n');
}
function renderSubs() {
  const el = $('#subs');
  const text = subShow && subCues.length && player && player !== extPlayer && roomState?.media ? cueAt(player.time() - subOffset) : '';
  if (text === subShown) return;
  subShown = text;
  el.textContent = '';
  for (const [i, line] of text.split('\n').entries()) { if (i) el.append('\n'); const s = document.createElement('span'); s.textContent = line; el.append(s); }
}
setInterval(renderSubs, 100);

function updateSubUi() {
  $('#subNow').hidden = !subMeta;
  if (subMeta) {
    $('#subName').textContent = subMeta.label || subMeta.name;
    $('#subName').title = subMeta.name;
    $('#subBy').textContent = [subMeta.detail, subMeta.by && 'added by ' + subMeta.by].filter(Boolean).join(' · ');
  }
  $('#ccBtn').classList.toggle('on', !!subMeta && subShow);
  const offTxt = (subOffset > 0 ? '+' : '') + subOffset.toFixed(Math.round(subOffset * 100) % 10 ? 2 : 1) + 's';
  $('#subOffLbl').textContent = offTxt;
  $('#syOffLbl').textContent = (subOffset > 0 ? '+' : '') + subOffset.toFixed(2) + 's';
  $('#syOffLbl').classList.toggle('moved', !!subOffset);
  $('#syOpen').disabled = !subCues.length;
  if (!subCues.length && !$('#subSync').hidden) setSync(false);
  syTimes();
  $('#subShow').checked = subShow;
  document.querySelectorAll('#subPanel [data-size]').forEach((b) => { const on = +b.dataset.size === subSize; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  $('#subs').style.setProperty('--subSize', subSize);
  osMark();
}
socket.on('subs', (s) => {
  subMeta = s; subCues = s ? parseSubs(s.text) : []; subOffset = 0; subShown = null;
  updateSubUi(); renderSubs();
});

// Bytes -> text: UTF-8, or Windows-1252 for older subtitle files.
function decodeSub(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}
function shareSubs(name, text) {
  const n = parseSubs(text).length;
  if (!n) { setStatus(`No subtitle lines found in ${name}`); return false; }
  if (text.length > 2.5e6) { setStatus('Subtitle file is too big'); return false; }
  socket.emit('subs', { name, text });
  return true;
}
async function loadSubFile(file) {
  if (!file) return;
  if (!/\.(srt|vtt|txt)$/i.test(file.name)) { setStatus(`${file.name}: use an .srt or .vtt file`); return; }
  if (file.size > 2.5e6) { setStatus('Subtitle file is too big'); return; }
  shareSubs(file.name, decodeSub(await file.arrayBuffer()));
}

// panel
function setSubPanel(open) {
  $('#subPanel').hidden = !open;
  if (open) { $('#ratePanel').hidden = true; updateSubUi(); } else { setOsOpen(false); setSync(false); }
}

// ---- Sync by ear: the whole subtitle file as a list. Play, listen, click the line you just heard,
// and the timing (only for you) moves so that line starts now. The current line is lit and kept in view.
const SY_REACT = 0.3; // seconds between hearing a line and clicking it
let syNow = -1, syFollow = true, syTimer = null, syBuilt = null;
const fmtT = (t) => { const neg = t < 0; t = Math.abs(t); return (neg ? '−' : '') + fmt(t) + '.' + Math.floor((t % 1) * 10); };
function syBuild() {
  if (syBuilt === subCues) return;
  syBuilt = subCues;
  const list = $('#syList'); list.textContent = '';
  const frag = document.createDocumentFragment();
  subCues.forEach((c, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button'); b.type = 'button'; b.dataset.i = i;
    const tm = document.createElement('time'), tx = document.createElement('span'), hint = document.createElement('em');
    tx.textContent = c.text; hint.textContent = 'Sync to this line';
    b.append(tm, tx, hint); li.append(b); frag.append(li);
  });
  list.append(frag);
  syNow = -1; syTimes(); syFilter();
}
// list times are when each line shows in the video, the timing included
function syTimes() {
  if ($('#subSync').hidden || syBuilt !== subCues) return;
  $('#syList').querySelectorAll('time').forEach((t, i) => (t.textContent = fmtT(subCues[i].s + subOffset)));
}
function syFilter() {
  const q = $('#syQ').value.trim().toLowerCase();
  $('#syList').querySelectorAll('li').forEach((li, i) => (li.hidden = !!q && !subCues[i].text.toLowerCase().includes(q)));
}
function syScrollTo(i, smooth) {
  const li = $('#syList').children[i], list = $('#syList');
  if (!li || li.hidden) return;
  list.scrollTo({ top: li.offsetTop - list.clientHeight / 2 + li.offsetHeight / 2, behavior: smooth ? 'smooth' : 'auto' });
}
function setSyFollow(on) {
  syFollow = on; const b = $('#syFollow');
  b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
  if (on) syScrollTo(syNow, true);
}
function syTick() {
  if (!player) return;
  const t = player.time();
  const d = player.duration();
  $('#syTime').textContent = fmtT(t) + (d > 0 && isFinite(d) ? ' / ' + fmt(d) : '');
  setIcon($('#syPlayBtn'), roomState?.playing ? 'pause' : 'play');
  // the last line that has started by now (in the file's own time)
  let lo = 0, hi = subCues.length - 1, at = -1; const ft = t - subOffset;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (subCues[m].s <= ft) { at = m; lo = m + 1; } else hi = m - 1; }
  if (at === syNow) return;
  const list = $('#syList');
  list.children[syNow]?.classList.remove('now');
  syNow = at;
  list.children[at]?.classList.add('now');
  if (syFollow) syScrollTo(at, true);
}
function setSync(on) {
  const view = $('#subSync');
  if (on === !view.hidden) return;
  view.hidden = !on;
  $('#subPanel').classList.toggle('syncing', on);
  clearInterval(syTimer);
  if (!on) return;
  syBuild(); syTimes(); syNow = -1; syTick(); syScrollTo(syNow, false);
  syTimer = setInterval(syTick, 150);
}
$('#syOpen').onclick = () => setSync(true);
$('#syBack').onclick = () => setSync(false);
$('#syPlayBtn').onclick = () => togglePlay();
$('#syRew').onclick = () => player && socket.emit('seek', Math.max(0, player.time() - 5));
$('#syFwd').onclick = () => player && socket.emit('seek', player.time() + 5);
$('#syReset').onclick = () => { subOffset = 0; subShown = null; updateSubUi(); renderSubs(); };
$('#syFollow').onclick = () => setSyFollow(!syFollow);
$('#syQ').oninput = () => { syFilter(); if ($('#syQ').value) setSyFollow(false); };
// scrolling the list by hand stops following, until Follow is pressed again
$('#syList').addEventListener('wheel', () => syFollow && setSyFollow(false), { passive: true });
$('#syList').onclick = (e) => {
  const b = e.target.closest('button[data-i]');
  if (!b || !player) return;
  const c = subCues[+b.dataset.i];
  subOffset = Math.round((player.time() - SY_REACT - c.s) * 100) / 100;
  subShown = null; updateSubUi(); renderSubs();
  b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash');
  syNow = -2; syTick();
};

// ---- Playback speed, the same for everyone. Steps of 0.1 from 0.5× to 2×; YouTube steps through its own speeds.
function rateSteps() { return player === ytPlayer ? ytPlayer.rates().filter((r) => r >= 0.5 && r <= 2) : null; }
function updateRateUi() {
  const r = roomState?.rate || 1;
  const txt = (Number.isInteger(r) ? r : r.toFixed(1)) + '×';
  $('#rateBtn').textContent = txt;
  $('#rateBtn').classList.toggle('moved', r !== 1);
  $('#rateLbl').textContent = r.toFixed(1) + '×';
  const ext = player === extPlayer;
  $('#rateBtn').disabled = !player || ext;
  $('#rateBtn').title = ext ? 'Speed is set in the video’s own tab' : 'Playback speed (for everyone)';
  $('#ratePanel [data-rate="-1"]').disabled = r <= 0.5;
  $('#ratePanel [data-rate="1"]').disabled = r >= 2;
  $('#rateNote').textContent = player === ytPlayer ? 'YouTube plays a few set speeds.' : '';
}
function stepRate(dir) {
  const r = roomState?.rate || 1, steps = rateSteps();
  let next;
  if (steps?.length) next = dir > 0 ? steps.find((x) => x > r + 1e-6) : [...steps].reverse().find((x) => x < r - 1e-6);
  else next = Math.round((r + dir * 0.1) * 10) / 10;
  if (next != null) socket.emit('rate', next);
}
function setRatePanel(open) {
  $('#ratePanel').hidden = !open;
  if (open) { setSubPanel(false); updateRateUi(); }
}
$('#rateBtn').onclick = (e) => { e.stopPropagation(); setRatePanel($('#ratePanel').hidden); };
$('#ratePanel').querySelectorAll('[data-rate]').forEach((b) => (b.onclick = () => stepRate(+b.dataset.rate)));
$('#rateReset').onclick = () => socket.emit('rate', 1);
document.addEventListener('pointerdown', (e) => { if (!$('#ratePanel').hidden && !e.target.closest('#ratePanel, #rateBtn')) setRatePanel(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setRatePanel(false); });
// The search stays folded behind "Search online" until asked for, and folds away again once a track is picked.
function setOsOpen(open) {
  $('#osBox').hidden = !open;
  $('#osOpen').setAttribute('aria-expanded', String(open));
  $('#osOpen').classList.toggle('on', open);
  if (open) { osPrefill(); osQ.focus(); osQ.select(); }
}

// OpenSubtitles search (shown only when the server has an API key). A picked result loads for the whole room.
const OS_LANGS = [['en', 'English'], ['it', 'Italiano'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['pt-br', 'Português (BR)'],
  ['pt-pt', 'Português (PT)'], ['nl', 'Nederlands'], ['pl', 'Polski'], ['sv', 'Svenska'], ['tr', 'Türkçe'], ['ru', 'Русский'], ['ar', 'العربية'],
  ['ja', '日本語'], ['ko', '한국어'], ['zh-cn', '中文 (简体)']];
const osLang = $('#osLang'), osQ = $('#osQ'), osBox = $('#osResults');
for (const [v, l] of OS_LANGS) osLang.append(new Option(l, v));
{
  const nav = (navigator.language || 'en').toLowerCase(), has = (v) => OS_LANGS.some(([x]) => x === v);
  const saved = localStorage.getItem('gwSubLang');
  osLang.value = has(saved) ? saved : has(nav) ? nav : has(nav.slice(0, 2)) ? nav.slice(0, 2) : 'en';
}
osLang.onchange = () => { localStorage.setItem('gwSubLang', osLang.value); if (osQ.value.trim()) osSearch(); };
const osLangName = (code) => OS_LANGS.find(([v]) => v === String(code).toLowerCase())?.[1] || code;
const osCount = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n));
// A starting search from what's playing: the YouTube title, or the file name of a direct link (dots and underscores become spaces).
let osGuess = '';
function osGuessQuery() {
  const m = roomState?.media;
  if (!m) return '';
  if (m.type === 'youtube') return yt?.getVideoData?.().title || '';
  try {
    if (m.type === 'screen') return '';
    const last = m.type === 'local' ? m.name : decodeURIComponent(new URL(m.url).pathname.split('/').pop() || '');
    const stem = last.replace(/\.(mp4|mkv|webm|m4v|mov|m3u8)$/i, '');
    if (stem === last || /^(index|master|playlist|video|stream|output|prog_index)$/i.test(stem)) return '';
    // keep the title (and an SxxEyy), drop the year, resolution and release tags that follow it
    const words = stem.replace(/[._]+/g, ' ').replace(/[\[\(].*?[\]\)]/g, ' ').trim().split(/\s+/);
    const out = [];
    for (const w of words) {
      if (/^s\d{1,2}e\d{1,3}$/i.test(w)) { out.push(w); break; }
      if (out.length && /^((19|20)\d{2}|\d{3,4}p|bluray|brrip|webrip|web(-dl)?|hdtv|dvdrip|x26[45]|h26[45]|hevc|remux|uhd|4k)$/i.test(w)) break;
      out.push(w);
    }
    return out.join(' ');
  } catch { return ''; }
}
// The film the Now showing card recognised (TMDB) beats the file-name guess: search by that film exactly,
// and for an own-copy file also by its OpenSubtitles hash, so subtitles timed for this very file come first.
// Opening the search runs it once per video; nothing downloads until someone picks a result (downloads are limited).
function osExactTitle() {
  const a = nowShowing.art();
  return a?.id && roomState?.media && ['file', 'hls', 'local'].includes(roomState.media.type) ? [a.title, a.year].filter(Boolean).join(' ') : '';
}
const osHashes = new WeakMap();
async function osHash(file) {
  // OpenSubtitles hash: file size + the first and last 64 KB read as 64-bit little-endian numbers, summed (mod 2^64)
  const n = 65536;
  if (!file || file.size < n) return null;
  if (!osHashes.has(file)) osHashes.set(file, (async () => {
    let h = BigInt(file.size);
    for (const part of [file.slice(0, n), file.slice(file.size - n)]) {
      const dv = new DataView(await part.arrayBuffer());
      for (let i = 0; i < n; i += 8) h = (h + dv.getBigUint64(i, true)) & 0xffffffffffffffffn;
    }
    return h.toString(16).padStart(16, '0');
  })().catch(() => null));
  return osHashes.get(file);
}
let osAutoFor = null;
function osPrefill() {
  if ($('#osOpen').hidden) return;
  const g = osExactTitle() || osGuessQuery();
  if (g && (!osQ.value.trim() || osQ.value === osGuess)) osQ.value = g;
  osGuess = g;
  const url = roomState?.media?.url;
  if (g && osQ.value === g && url && osAutoFor !== url) { osAutoFor = url; osSearch(); }
}
function osMsg(text) { osBox.textContent = ''; const p = document.createElement('p'); p.className = 'osMsg'; p.textContent = text; osBox.append(p); }
function osQuota(q) {
  const el = $('#osNote');
  el.querySelector('.osLeft')?.remove();
  if (q?.remaining == null) return;
  const s = document.createElement('span'); s.className = 'osLeft';
  s.textContent = `${q.remaining} download${q.remaining === 1 ? '' : 's'} left today`;
  el.append(s);
}
// the row of the subtitles that are on now gets a tick
function osMark() {
  for (const b of osBox.querySelectorAll('.osItem')) {
    const on = subMeta?.osId != null && +b.dataset.id === subMeta.osId;
    b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on);
  }
}
let osReq = 0, osLast = 0, osWait = null;
async function osSearch() {
  const q = osQ.value.trim();
  if (!q) { osQ.focus(); return; }
  // the server takes one search a second; wait out the rest instead of failing
  clearTimeout(osWait);
  const gap = 1050 - (Date.now() - osLast);
  if (gap > 0) { osWait = setTimeout(osSearch, gap); return; }
  osLast = Date.now();
  const req = ++osReq;
  osBox.classList.add('loading'); $('#osGo').disabled = true;
  if (!osBox.querySelector('.osItem')) osMsg('Searching…');
  // the prefilled film, untouched: search it exactly
  const exact = q === osGuess && osExactTitle() ? { tmdbId: nowShowing.art().id } : {};
  if (q === osGuess && roomState?.media?.type === 'local' && own.file) exact.moviehash = await osHash(own.file);
  if (req !== osReq) return;
  socket.emit('os-search', { q, lang: osLang.value, ...exact }, (r) => {
    if (req !== osReq) return;
    osBox.classList.remove('loading'); $('#osGo').disabled = false;
    if (r.error) return osMsg(r.error);
    osQuota(r.quota);
    if (!r.results.length) return osMsg(`No ${osLangName(osLang.value)} subtitles for “${q}”. Try the original title, or another language.`);
    osBox.textContent = '';
    let head = null;
    for (const it of r.results) {
      const label = [it.film, it.ep].filter(Boolean).join(' ') + (it.year ? ` (${it.year})` : '');
      if (label !== head) {
        head = label;
        const h = document.createElement('div'); h.className = 'osFilm';
        const t = document.createElement('b'); t.textContent = [it.film, it.ep].filter(Boolean).join(' ') || 'Untitled';
        h.append(t);
        if (it.year) { const y = document.createElement('span'); y.textContent = it.year; h.append(y); }
        osBox.append(h);
      }
      const detail = [it.release, it.lang !== osLang.value ? osLangName(it.lang) : ''].filter(Boolean).join(' · ');
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'osItem'; b.dataset.id = it.fileId;
      const tick = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); tick.setAttribute('class', 'i tick'); tick.setAttribute('viewBox', '0 0 24 24');
      tick.innerHTML = '<path d="m5 12.5 4.5 4.5L19 7.5"/>';
      const n = document.createElement('span'); n.className = 'osRel';
      n.textContent = detail || 'No release name'; if (!detail) n.classList.add('none');
      n.title = detail;
      const tags = document.createElement('span'); tags.className = 'osTags';
      if (it.hi) { const t = document.createElement('i'); t.textContent = 'SDH'; t.title = 'Includes sound descriptions for deaf and hard of hearing viewers'; tags.append(t); }
      if (it.ai) { const t = document.createElement('i'); t.textContent = 'Machine'; t.title = 'Machine-translated'; tags.append(t); }
      if (it.fits) { const t = document.createElement('i'); t.textContent = 'Fits your file'; t.title = 'Made for this exact video file, so the timing should match'; tags.append(t); }
      const dl = document.createElement('span'); dl.className = 'osDl'; dl.textContent = osCount(it.downloads); dl.title = `${it.downloads.toLocaleString()} downloads`;
      b.append(tick, n, tags, dl);
      b.onclick = () => osGet(it, b, label);
      osBox.append(b);
    }
    osMark();
  });
}
function osGet(it, b, label) {
  if (b.classList.contains('sel')) return; // already on
  const items = osBox.querySelectorAll('.osItem');
  items.forEach((x) => { x.disabled = true; x.classList.remove('bad'); });
  b.classList.add('busy');
  const dl = b.querySelector('.osDl'), was = dl.textContent;
  dl.textContent = 'Loading…';
  socket.emit('os-get', { fileId: it.fileId, name: it.release || label, label, detail: it.release || '' }, (r) => {
    items.forEach((x) => (x.disabled = false));
    b.classList.remove('busy'); dl.textContent = was;
    osQuota(r.quota);
    if (r.error) { b.classList.add('bad'); osBox.querySelector('.osErr')?.remove(); const p = document.createElement('p'); p.className = 'osMsg osErr'; p.textContent = r.error; b.after(p); return; }
    setOsOpen(false); // picked: fold the search away, the "now on" card shows it
  });
}
$('#osForm').onsubmit = (e) => { e.preventDefault(); osSearch(); };
$('#osOpen').onclick = () => setOsOpen($('#osBox').hidden);

$('#ccBtn').onclick = (e) => { e.stopPropagation(); setSubPanel($('#subPanel').hidden); };
$('#subFileBtn').onclick = () => $('#subFile').click();
$('#subFile').onchange = (e) => { loadSubFile(e.target.files[0]); e.target.value = ''; };
$('#subRemove').onclick = () => socket.emit('subs', null);
$('#subShow').onchange = (e) => { subShow = e.target.checked; saveSubPrefs(); subShown = null; updateSubUi(); renderSubs(); };
document.querySelectorAll('#subPanel [data-off]').forEach((b) => (b.onclick = () => { subOffset = Math.round((subOffset + +b.dataset.off) * 100) / 100; subShown = null; updateSubUi(); renderSubs(); }));
document.querySelectorAll('#subPanel [data-size]').forEach((b) => (b.onclick = () => { subSize = +b.dataset.size; saveSubPrefs(); updateSubUi(); }));
document.addEventListener('pointerdown', (e) => { if (!$('#subPanel').hidden && !e.target.closest('#subPanel, #ccBtn')) setSubPanel(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setSubPanel(false); });
updateSubUi();
updateRateUi();

// drag and drop a subtitle file anywhere in the room
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (!hasFiles(e) || $('#app').hidden) return; dragDepth++; $('#dropZone').hidden = false; });
window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('#dropZone').hidden = true; } });
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; $('#dropZone').hidden = true;
  if ($('#app').hidden) return;
  const f = e.dataTransfer.files[0];
  if (!LOCAL.isVideo(f)) return loadSubFile(f);
  // a video: my copy of the room's file if I haven't opened it yet, otherwise a new video for the room
  const item = [...e.dataTransfer.items].find((i) => i.kind === 'file');
  const mine = player === localPlayer && !own.file;
  (item ? LOCAL.fromDrop(item) : Promise.resolve(f)).then((file) => (mine ? ownOpen(file) : loadLocalFile(file)));
});


// ======================================================================
// Settings extras: click outside closes a dialog (nothing is saved); mirror my camera (this device only)
// ======================================================================
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('pointerdown', (e) => {
    if (e.target !== d) return; // only the backdrop (the dialog element itself, outside its box)
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
}
const setMirror = (on) => { document.body.classList.toggle('mirror', on); $('#mirrorChk').checked = on; };
setMirror(localStorage.getItem('gwMirror') !== '0');
$('#mirrorChk').onchange = (e) => { localStorage.setItem('gwMirror', e.target.checked ? '1' : '0'); setMirror(e.target.checked); };

// Someone muted me: mic goes off. Only I can turn it back on.
socket.on('force-mute', () => { if (local.audio) { stopDevice('audio'); pushTracks(); } });

// ======================================================================
// Sudoku on the empty screen: one shared grid per room (the server keeps it and checks the answer)
// ======================================================================
const SDK = { givens: '', cells: {}, solved: false, over: false, lives: 3, difficulty: 'medium', sel: -1, others: new Map() };
const sdkGrid = $('#sdkGrid');
for (let i = 0; i < 81; i++) {
  const c = document.createElement('div');
  c.className = 'c'; c.dataset.i = i; c.setAttribute('role', 'gridcell');
  sdkGrid.appendChild(c);
}
const pad = $('#sdkPad');
for (let n = 1; n <= 9; n++) { const b = document.createElement('button'); b.type = 'button'; b.textContent = n; b.dataset.n = n; pad.appendChild(b); }
const PIN_ICON = '<svg viewBox="22 14 56 92" aria-hidden="true"><path d="M50 18C61 18 68 26 68 37C68 45 63 50 60.5 55C59.5 58 59.6 61 61.5 64C70 72 78 82 78 104L22 104C22 82 30 72 38.5 64C40.4 61 40.5 58 39.5 55C37 50 32 45 32 37C32 26 39 18 50 18Z" fill="currentColor"/></svg>';
let sdkPick = 'medium'; // difficulty chosen for the next puzzle

function sdkFetch() { socket.emit('sdk-get', (st) => { if (st) { Object.assign(SDK, st); sdkPick = SDK.difficulty; sdkRender(); } }); }
const valAt = (i) => (SDK.givens[i] !== '0' ? +SDK.givens[i] : SDK.cells[i]?.v || 0);
const peers3 = (i, j) => { const r = (x) => (x / 9) | 0, c = (x) => x % 9, b = (x) => 3 * ((r(x) / 3) | 0) + ((c(x) / 3) | 0); return r(i) === r(j) || c(i) === c(j) || b(i) === b(j); };
function sdkRender() {
  const box = $('#sudoku');
  if (!SDK.givens) return;
  const vals = [...Array(81).keys()].map(valAt);
  const selV = SDK.sel >= 0 ? vals[SDK.sel] : 0;
  const themAt = new Map(); for (const [uid, i] of SDK.others) if (i >= 0 && users.some((u) => u.id === uid)) themAt.set(i, colorOf(uid));
  sdkGrid.classList.toggle('solved', SDK.solved);
  sdkGrid.classList.toggle('over', SDK.over);
  sdkGrid.querySelectorAll('.c').forEach((c, i) => {
    const v = vals[i], given = SDK.givens[i] !== '0';
    if (!c.classList.contains('flash')) c.textContent = v || '';
    c.classList.toggle('given', given);
    const own = SDK.cells[i];
    if (own && !given) c.style.setProperty('--uc', colorOf(own.uid) || 'var(--text)'); else c.style.removeProperty('--uc');
    c.classList.toggle('sel', i === SDK.sel);
    c.classList.toggle('zone', SDK.sel >= 0 && i !== SDK.sel && peers3(i, SDK.sel));
    c.classList.toggle('same', !!selV && v === selV && i !== SDK.sel);
    const them = themAt.get(i);
    c.classList.toggle('them', !!them); if (them) c.style.setProperty('--them', them);
    c.setAttribute('aria-label', `Row ${((i / 9) | 0) + 1}, column ${(i % 9) + 1}: ${v || 'empty'}${given ? ' (given)' : ''}`);
  });
  const lv = $('#sdkLives');
  lv.classList.toggle('over', SDK.over);
  lv.innerHTML = [0, 1, 2].map((k) => PIN_ICON.replace('<svg ', `<svg class="${k < SDK.lives ? '' : 'lost'}" `)).join('');
  lv.setAttribute('aria-label', `${SDK.lives} lives left`);
  $('#sdkLevel').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.l === sdkPick));
  const filled = vals.filter(Boolean).length;
  $('#sdkInfo').classList.toggle('result', !!(SDK.solved || SDK.over));
  $('#sdkInfo').textContent = SDK.solved ? 'Solved together! Start another one?' : SDK.over ? 'No lives left. Start a new one.' : `${SDK.difficulty} · ${81 - filled} left · a wrong number costs everyone a life`;
}
function sdkSelect(i) { SDK.sel = i; socket.emit('sdk-sel', i); sdkRender(); }
function sdkPut(n) {
  const i = SDK.sel;
  if (i < 0 || SDK.solved || SDK.over || SDK.givens[i] !== '0' || SDK.cells[i] || !n) return;
  socket.emit('sdk-set', { i, v: n }); // the server decides: right stays, wrong costs a life
}
sdkGrid.addEventListener('pointerdown', (e) => { const c = e.target.closest('.c'); if (!c) return; sdkSelect(+c.dataset.i); sdkGrid.focus(); });
pad.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { sdkPut(+b.dataset.n); sdkGrid.focus(); } });
sdkGrid.addEventListener('keydown', (e) => {
  if (/^[1-9]$/.test(e.key)) { sdkPut(+e.key); e.preventDefault(); return; }
  const mv = { ArrowUp: -9, ArrowDown: 9, ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (mv) { e.preventDefault(); const i = SDK.sel < 0 ? 40 : SDK.sel; const n = i + mv; if (n >= 0 && n < 81 && !(Math.abs(mv) === 1 && ((n / 9) | 0) !== ((i / 9) | 0))) sdkSelect(n); }
});
sdkGrid.addEventListener('blur', () => { socket.emit('sdk-sel', -1); });
$('#sdkLevel').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { sdkPick = b.dataset.l; sdkRender(); } });
$('#sdkNew').onclick = () => {
  const progress = Object.keys(SDK.cells).length;
  if (progress && !SDK.solved && !SDK.over && !confirm('Start a new puzzle for everyone? This one is lost.')) return;
  socket.emit('sdk-new', sdkPick);
};
socket.on('sdk', (st) => { Object.assign(SDK, st, { sel: -1 }); sdkPick = SDK.difficulty; sdkRender(); });
socket.on('sdk-cell', ({ i, v, uid }) => { SDK.cells[i] = { v, uid }; sdkRender(); });
socket.on('sdk-wrong', ({ i, v, lives, over }) => {
  SDK.lives = lives; SDK.over = over;
  const c = sdkGrid.children[i];
  c.textContent = v; c.style.setProperty('--uc', '#ff6b6b'); c.classList.add('flash');
  setTimeout(() => { c.classList.remove('flash'); sdkRender(); }, 700);
  sdkRender();
});
socket.on('sdk-sel', ({ uid, i }) => { SDK.others.set(uid, i); sdkRender(); });
socket.on('sdk-solved', () => { SDK.solved = true; sdkRender(); });

// ======================================================================
// Checkers: two seats, the server checks every move
// ======================================================================
const CKR = window.GW_CHECKERS;
const CK = { board: [], turn: 'b', chain: null, seats: { b: null, r: null }, winner: null, last: null, sel: -1 };
const ckBoard = $('#ckBoard');
const mySide = () => (CK.seats.b === myId ? 'b' : CK.seats.r === myId ? 'r' : null);
function ckFetch() { socket.emit('ck-get', (st) => { if (st) { Object.assign(CK, st); ckRender(); } }); }
function ckRender() {
  if (!CK.board.length) return;
  const me = mySide(), flip = me === 'b'; // my pieces always at the bottom
  const moves = me && CK.turn === me && !CK.winner ? CKR.legalMoves(CK.board, me, CK.chain) : [];
  if (CK.chain != null) CK.sel = CK.chain;
  ckBoard.innerHTML = '';
  for (let k = 0; k < 64; k++) {
    const i = flip ? 63 - k : k, r = (i / 8) | 0, c = i % 8, dark = (r + c) % 2 === 1;
    const q = document.createElement('div');
    q.className = 'q' + (dark ? ' d' : ''); q.dataset.i = i;
    const p = CK.board[i];
    if (p) {
      const d = document.createElement('div');
      d.className = 'p ' + CKR.owner(p); d.textContent = CKR.isKing(p) ? '♛' : '';
      q.appendChild(d);
      if (moves.some((m) => m.from === i)) q.classList.add('mine');
    }
    if (CK.last && (CK.last.to === i || CK.last.from === i)) q.classList.add('last');
    if (i === CK.sel) q.classList.add('sel');
    if (CK.sel >= 0 && moves.some((m) => m.from === CK.sel && m.to === i)) q.classList.add('hint');
    ckBoard.appendChild(q);
  }
  for (const [side, el] of [['r', $('#ckSeatR')], ['b', $('#ckSeatB')]]) {
    const uid = CK.seats[side], u = users.find((x) => x.id === uid);
    el.classList.toggle('turn', CK.turn === side && !CK.winner); el.classList.toggle('empty', !uid);
    el.innerHTML = `<div><span class="dot" style="background:${side === 'r' ? '#c42a3c' : '#f1ead8'}"></span>${side === 'r' ? 'Red' : 'White'}: <b></b></div>`;
    el.querySelector('b').textContent = uid ? (u?.name || 'Someone') : 'empty';
    const btn = document.createElement('button'); btn.type = 'button';
    if (!uid && !me) { btn.textContent = 'Sit here'; btn.onclick = () => socket.emit('ck-sit', side); el.appendChild(btn); }
    else if (uid === myId) { btn.textContent = 'Stand up'; btn.onclick = () => socket.emit('ck-leave'); el.appendChild(btn); }
  }
  const seated = CK.seats.b && CK.seats.r;
  $('#ckInfo').classList.toggle('result', !!CK.winner);
  $('#ckInfo').textContent = CK.winner ? `${CK.winner === 'r' ? 'Red' : 'White'} wins!` : !seated ? 'Two players needed. Everyone else watches.' : `${CK.turn === 'r' ? 'Red' : 'White'} to move${CK.chain != null ? ' (keep jumping)' : ''}`;
}
ckBoard.addEventListener('click', (e) => {
  const q = e.target.closest('.q'); if (!q) return;
  const i = +q.dataset.i, me = mySide();
  if (!me || CK.turn !== me || CK.winner) return;
  const moves = CKR.legalMoves(CK.board, me, CK.chain);
  if (CK.sel >= 0 && moves.some((m) => m.from === CK.sel && m.to === i)) { socket.emit('ck-move', { from: CK.sel, to: i }); CK.sel = -1; return; }
  CK.sel = moves.some((m) => m.from === i) ? i : -1; ckRender();
});
$('#ckNew').onclick = () => { if (!CK.winner && CK.seats.b && CK.seats.r && !confirm('Start over? This game is lost.')) return; socket.emit('ck-new'); };
socket.on('ck', (st) => { Object.assign(CK, st); if (st.turn !== mySide() || st.winner) CK.sel = -1; ckRender(); });

// ======================================================================
// Tetris: everyone plays their own board, the room shares a scoreboard
// ======================================================================
const TT_SHAPES = { I: [[0,1],[1,1],[2,1],[3,1]], O: [[1,0],[2,0],[1,1],[2,1]], T: [[1,0],[0,1],[1,1],[2,1]], S: [[1,0],[2,0],[0,1],[1,1]], Z: [[0,0],[1,0],[1,1],[2,1]], J: [[0,0],[0,1],[1,1],[2,1]], L: [[2,0],[0,1],[1,1],[2,1]] };
const TT_COLORS = { I: '#35c8ff', O: '#ffc53d', T: '#b06bff', S: '#4ade80', Z: '#ff4d5e', J: '#4d7cff', L: '#ff8a3d' };
const ttCv = $('#ttCanvas'), ttX = ttCv.getContext('2d'), ttNx = $('#ttNext'), ttNxX = ttNx.getContext('2d');
const ttDims = () => { const h = ttCv.clientHeight || 400; if (ttCv.height !== 440) { ttCv.width = 220; ttCv.height = 440; } return h; };
const TT = { grid: [], cur: null, next: null, bag: [], score: 0, lines: 0, level: 1, playing: false, over: false, drop: 0, last: 0, sent: 0, board: {} };
const ttBag = () => { if (!TT.bag.length) { TT.bag = Object.keys(TT_SHAPES); for (let i = 6; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [TT.bag[i], TT.bag[j]] = [TT.bag[j], TT.bag[i]]; } } return TT.bag.pop(); };
const ttCells = (p) => p.cells.map(([x, y]) => [x + p.x, y + p.y]);
const ttFits = (p) => ttCells(p).every(([x, y]) => x >= 0 && x < 10 && y < 20 && (y < 0 || !TT.grid[y][x]));
function ttSpawn() {
  const t = TT.next || ttBag(); TT.next = ttBag();
  TT.cur = { t, cells: TT_SHAPES[t].map((c) => c.slice()), x: 3, y: -1 };
  if (!ttFits(TT.cur)) { TT.over = true; TT.playing = false; ttSend(); ttUi(); }
}
function ttStart() {
  TT.grid = Array.from({ length: 20 }, () => Array(10).fill('')); TT.bag = []; TT.next = null;
  Object.assign(TT, { score: 0, lines: 0, level: 1, playing: true, over: false, drop: 0, last: performance.now() });
  ttSpawn(); ttUi(); ttDraw(); ttSend(true); ttCv.focus();
}
function ttSend(force) { const now = performance.now(); if (!force && now - TT.sent < 800 && !TT.over) return; TT.sent = now; socket.emit('tt-score', { score: TT.score, lines: TT.lines, playing: TT.playing }); }
function ttMove(dx, dy) { const p = { ...TT.cur, x: TT.cur.x + dx, y: TT.cur.y + dy }; if (ttFits(p)) { TT.cur = p; return true; } return false; }
function ttRot() {
  if (TT.cur.t === 'O') return;
  const n = TT.cur.t === 'I' ? 3 : 2; // rotate inside the piece's own box
  const cells = TT.cur.cells.map(([x, y]) => [n - y, x]);
  for (const k of [0, -1, 1, -2, 2]) { const p = { ...TT.cur, cells, x: TT.cur.x + k }; if (ttFits(p)) { TT.cur = p; return; } }
}
function ttLock() {
  for (const [x, y] of ttCells(TT.cur)) { if (y < 0) { TT.over = true; TT.playing = false; } else TT.grid[y][x] = TT.cur.t; }
  const keep = TT.grid.filter((r) => r.some((c) => !c)), n = 20 - keep.length;
  if (n) { TT.grid = [...Array.from({ length: n }, () => Array(10).fill('')), ...keep]; TT.lines += n; TT.score += [0, 100, 300, 500, 800][n] * TT.level; TT.level = 1 + ((TT.lines / 10) | 0); }
  if (TT.over) { ttSend(true); ttUi(); return; }
  ttSpawn(); ttSend();
}
function ttSlam() { let d = 0; while (ttMove(0, 1)) d++; TT.score += d * 2; ttLock(); }
function ttTick(now) {
  requestAnimationFrame(ttTick);
  if (!TT.playing) return;
  if (!$('#tetris').offsetParent || document.activeElement !== ttCv) { TT.last = now; return; } // frozen while hidden or not focused
  const speed = Math.max(90, 800 - (TT.level - 1) * 70);
  if (now - TT.last > speed) { TT.last = now; if (!ttMove(0, 1)) ttLock(); else TT.score += 0; }
  ttDraw(); ttUi();
}
function ttBlock(g, x, y, s, col, ghost) { g.fillStyle = col; g.globalAlpha = ghost ? .2 : 1; g.fillRect(x * s + 1, y * s + 1, s - 2, s - 2); g.globalAlpha = 1; }
function ttDraw() {
  ttDims(); const s = 22;
  ttX.clearRect(0, 0, 220, 440);
  for (let y = 0; y < 20; y++) for (let x = 0; x < 10; x++) { if (TT.grid[y]?.[x]) ttBlock(ttX, x, y, s, TT_COLORS[TT.grid[y][x]]); }
  if (TT.cur && TT.playing) {
    let g = TT.cur; while (ttFits({ ...g, y: g.y + 1 })) g = { ...g, y: g.y + 1 };
    for (const [x, y] of ttCells(g)) ttBlock(ttX, x, y, s, TT_COLORS[TT.cur.t], true);
    for (const [x, y] of ttCells(TT.cur)) ttBlock(ttX, x, y, s, TT_COLORS[TT.cur.t]);
  }
  ttNxX.clearRect(0, 0, 96, 64);
  if (TT.next) for (const [x, y] of TT_SHAPES[TT.next]) ttBlock(ttNxX, x + (TT.next === 'I' ? 0 : .5), y + .5, 20, TT_COLORS[TT.next]);
}
function ttUi() {
  $('#ttOver').hidden = TT.playing && document.activeElement === ttCv;
  if (!$('#ttOver').hidden) {
    const paused = TT.playing;
    $('#ttPlay').textContent = paused ? 'Resume' : TT.over ? 'Play again' : 'Play';
  }
  $('#ttScore').textContent = TT.score.toLocaleString(); $('#ttLines').textContent = TT.lines; $('#ttLevel').textContent = TT.level;
}
ttCv.addEventListener('keydown', (e) => {
  if (!TT.playing) return;
  const k = e.key;
  if (k === 'ArrowLeft') ttMove(-1, 0); else if (k === 'ArrowRight') ttMove(1, 0);
  else if (k === 'ArrowDown') { if (ttMove(0, 1)) TT.score += 1; else ttLock(); TT.last = performance.now(); }
  else if (k === 'ArrowUp') ttRot(); else if (k === ' ') ttSlam(); else return;
  e.preventDefault(); ttDraw(); ttUi();
});
$('#ttPlay').onclick = () => { if (TT.playing) { ttCv.focus(); } else ttStart(); };
ttCv.addEventListener('blur', () => setTimeout(ttUi, 0));
setInterval(() => { if (!$('#checkers').hidden) ckRender(); }, 3000);
ttCv.addEventListener('focus', ttUi);
function ttScores() {
  const rows = Object.entries(TT.board).map(([id, v]) => [id, v]).filter(([id]) => users.some((u) => u.id === id)).sort((a, b) => b[1].best - a[1].best);
  const box = $('#ttBoard'); box.innerHTML = '';
  if (!rows.length) { const p = document.createElement('p'); p.className = 'ttNone'; p.textContent = 'No scores yet. Play a round!'; box.append(p); }
  for (const [id, v] of rows.slice(0, 6)) {
    const d = document.createElement('div'), i = document.createElement('i'), n = document.createElement('em'), sc = document.createElement('span');
    i.style.background = colorOf(id) || '#888'; n.style.fontStyle = 'normal'; n.textContent = users.find((u) => u.id === id)?.name || '?'; sc.textContent = v.best > v.score ? `${v.score} (best ${v.best})` : `${v.score}`;
    d.append(i, n, sc); box.appendChild(d);
  }
}
socket.on('tt', (b) => { TT.board = b; ttScores(); });
function ttFetch() { socket.emit('tt-get', (b) => { if (b) { TT.board = b; ttScores(); } }); }
setInterval(() => { if (TT.score !== TT.sentScore) { TT.sentScore = TT.score; socket.emit('tt-score', { score: TT.score, lines: TT.lines, playing: TT.playing }); } }, 1500); // scoreboard catch-up
requestAnimationFrame(ttTick);
TT.grid = Array.from({ length: 20 }, () => Array(10).fill(''));

// ======================================================================
// Background of the empty stage ("Ready when you are"): a projector in the corner throws a soft beam across the stage, dust drifting in it.
// ======================================================================
function stageBg() {
  const r = Math.random;
  const dust = Array.from({ length: 70 }, () =>
    `<i style="left:${(r() * 100).toFixed(1)}%;top:${(r() * 100).toFixed(1)}%;--d:${(14 + r() * 16).toFixed(1)}s;--dl:-${(r() * 20).toFixed(1)}s;--dx:${(r() * 60 - 30).toFixed(0)}px;--dy:${(r() * 40 - 20).toFixed(0)}px;--s:${(1 + r() * 2).toFixed(1)}px"></i>`).join('');
  $('#emptyBg').innerHTML = `<div class="beamGlow"><div class="beam"></div></div><div class="beamDust">${dust}</div><div class="projector"><span></span></div><div class="galaCorners"><i></i><i></i><i></i><i></i></div>`;
}
stageBg();

// ======================================================================
// Connect Four: two seats (red drops first), the server checks every move
// ======================================================================
const C4 = { board: [], turn: 'r', seats: { r: null, w: null }, winner: null, line: null, last: -1, hov: -1, seen: -1 };
const c4Board = $('#c4Board');
const c4Side = () => (C4.seats.r === myId ? 'r' : C4.seats.w === myId ? 'w' : null);
const C4_NAME = { r: 'Red', w: 'White' };
function c4Fetch() { socket.emit('c4-get', (st) => { if (st) { Object.assign(C4, st); C4.seen = C4.last; c4Render(); } }); }
const c4Landing = (col) => { for (let r = 5; r >= 0; r--) if (!C4.board[r * 7 + col]) return r * 7 + col; return -1; };
function c4Render() {
  if (!C4.board.length) return;
  const me = c4Side(), myTurn = me && C4.turn === me && !C4.winner;
  const ghost = myTurn && C4.hov >= 0 ? c4Landing(C4.hov) : -1;
  c4Board.classList.toggle('canDrop', !!myTurn);
  c4Board.innerHTML = '';
  for (let i = 0; i < 42; i++) {
    const c = document.createElement('div');
    c.className = 'c'; c.dataset.col = i % 7;
    if (C4.hov === i % 7 && myTurn) c.classList.add('hov');
    const p = C4.board[i] || (i === ghost ? me : '');
    if (p) {
      const d = document.createElement('i');
      d.className = 'disc ' + p + (i === ghost ? ' ghost' : '') + (C4.line?.includes(i) ? ' win' : '');
      if (i === C4.last && C4.last !== C4.seen) { d.classList.add('drop'); d.style.setProperty('--row', ((i / 7) | 0) + 1); }
      c.appendChild(d);
    }
    c4Board.appendChild(c);
  }
  C4.seen = C4.last;
  for (const [side, el] of [['r', $('#c4SeatR')], ['w', $('#c4SeatW')]]) {
    const uid = C4.seats[side], u = users.find((x) => x.id === uid);
    el.classList.toggle('turn', C4.turn === side && !C4.winner); el.classList.toggle('empty', !uid);
    el.innerHTML = `<div><span class="dot ${side}"></span>${C4_NAME[side]}: <b></b></div>`;
    el.querySelector('b').textContent = uid ? (u?.name || 'Someone') : 'empty';
    const btn = document.createElement('button'); btn.type = 'button';
    if (!uid && !me) { btn.textContent = 'Sit here'; btn.onclick = () => socket.emit('c4-sit', side); el.appendChild(btn); }
    else if (uid === myId) { btn.textContent = 'Stand up'; btn.onclick = () => socket.emit('c4-leave'); el.appendChild(btn); }
  }
  const seated = C4.seats.r && C4.seats.w;
  $('#c4Info').classList.toggle('result', !!C4.winner);
  $('#c4Info').textContent = C4.winner === 'draw' ? 'A draw. The board is full.' : C4.winner ? `${C4_NAME[C4.winner]} wins!`
    : !seated ? 'Two players needed. Everyone else watches.' : myTurn ? 'Your turn: click a column.' : `${C4_NAME[C4.turn]} to drop`;
}
c4Board.addEventListener('pointermove', (e) => { const c = e.target.closest('.c'); const col = c ? +c.dataset.col : -1; if (col !== C4.hov) { C4.hov = col; c4Render(); } });
c4Board.addEventListener('pointerleave', () => { C4.hov = -1; c4Render(); });
c4Board.addEventListener('click', (e) => {
  const c = e.target.closest('.c'); if (!c) return;
  const me = c4Side(); if (!me || C4.turn !== me || C4.winner) return;
  socket.emit('c4-drop', +c.dataset.col);
});
$('#c4New').onclick = () => { if (!C4.winner && C4.board.some(Boolean) && C4.seats.r && C4.seats.w && !confirm('Start over? This game is lost.')) return; socket.emit('c4-new'); };
socket.on('c4', (st) => { Object.assign(C4, st); c4Render(); });

// ======================================================================
// Minesweeper: one board for the room. Click opens, right-click flags (in your colour).
// ======================================================================
const MS = { level: 'easy', w: 9, h: 9, mines: 10, open: {}, flags: {}, over: null, won: false, shown: null, pick: 'easy' };
const msBoard = $('#msBoard');
const MINE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2 19 19M5 19l2.8-2.8M16.2 7.8 19 5" stroke-width="2.2" stroke-linecap="round"/></svg>';
const flagSvg = (col) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21V4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M7.5 4.5 18 8.5 7.5 12.5z" fill="${col}"/></svg>`;
function msFetch() { socket.emit('ms-get', (st) => { if (st) { Object.assign(MS, st); MS.pick = st.level; msRender(); } }); }
function msRender() {
  msBoard.style.setProperty('--w', MS.w); msBoard.style.setProperty('--h', MS.h);
  const mines = new Set(MS.shown || []), done = !!(MS.over || MS.won);
  msBoard.classList.toggle('done', done);
  const frag = document.createDocumentFragment();
  for (let i = 0; i < MS.w * MS.h; i++) {
    const c = document.createElement('div'); c.className = 'm'; c.dataset.i = i;
    const n = MS.open[i], f = MS.flags[i];
    if (n != null) { c.classList.add('o'); if (n) { c.textContent = n; c.classList.add('n' + n); } }
    else if (done && mines.has(i) && !f) { c.classList.add('mine'); if (MS.over?.i === i) c.classList.add('boom'); c.innerHTML = MINE_SVG; }
    else if (f) { c.classList.add('f'); if (done && MS.shown && !mines.has(i)) c.classList.add('wrong'); c.innerHTML = flagSvg(colorOf(f) || 'var(--accent)'); }
    frag.appendChild(c);
  }
  msBoard.replaceChildren(frag);
  const flags = Object.keys(MS.flags).length;
  $('#msCount').innerHTML = `<span>Mines left</span><b>${Math.max(0, MS.mines - flags)}</b>`;
  $('#msLevel').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.l === MS.pick));
  const by = MS.over && (users.find((u) => u.id === MS.over.uid)?.name || 'Someone');
  $('#msInfo').classList.toggle('result', !!(MS.over || MS.won));
  $('#msInfo').textContent = MS.over ? `${by} hit a mine. Start a new board to try again.` : MS.won ? 'Cleared together!' : !Object.keys(MS.open).length ? 'The first click is always safe.' : '';
}
msBoard.addEventListener('click', (e) => { const c = e.target.closest('.m'); if (c && !MS.over && !MS.won) socket.emit(e.shiftKey ? 'ms-flag' : 'ms-open', +c.dataset.i); });
msBoard.addEventListener('contextmenu', (e) => { const c = e.target.closest('.m'); e.preventDefault(); if (c && !MS.over && !MS.won) socket.emit('ms-flag', +c.dataset.i); });
$('#msLevel').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { MS.pick = b.dataset.l; msRender(); } });
$('#msNew').onclick = () => {
  if (!MS.over && !MS.won && Object.keys(MS.open).length && !confirm('Start a new board? This one is lost for everyone.')) return;
  socket.emit('ms-new', MS.pick);
};
socket.on('ms', (st) => { Object.assign(MS, st); msRender(); });

// ======================================================================
// Games on the empty screen: "Play a game" opens the picker (its own screen); a picked game shows with tabs above it.
// ======================================================================
let gameTab = null, pickFrom = null;
const GAMES = ['sudoku', 'minesweeper', 'checkers', 'connect4', 'tetris'];
// small previews on the picker cards (theme colours via CSS classes)
const THUMBS = {
  sudoku: '<rect class="tb" x="20" y="4" width="56" height="56" rx="3"/><path class="tl" d="M38.7 4v56M57.3 4v56M20 22.7h56M20 41.3h56"/><rect class="ta" x="39.7" y="23.7" width="16.6" height="16.6" rx="2"/><text x="29.3" y="17" class="tt">5</text><text x="48" y="36" class="tt on">7</text><text x="66.6" y="54.6" class="tt">3</text><text x="29.3" y="54.6" class="tt">9</text>',
  minesweeper: [0, 1, 2, 3].flatMap((c) => [0, 1, 2].map((r) => {
    const x = 10 + c * 20, y = 4 + r * 20, open = (c + r) % 3 !== 0 && !(c === 3 && r === 0);
    const num = { '1,1': '1', '2,1': '2', '1,2': '1' }[`${c},${r}`];
    return `<rect class="${open ? 'to' : 'tc'}" x="${x}" y="${y}" width="18" height="18" rx="3"/>` + (num ? `<text x="${x + 9}" y="${y + 13.5}" class="tt n${num}">${num}</text>` : '');
  })).join('') + '<path class="tl2" d="M76 8v11"/><path class="ta" d="M76.5 8.5 84 11.5 76.5 14.5z"/>',
  checkers: [0, 1, 2, 3, 4].flatMap((c) => [0, 1, 2].map((r) => `<rect class="${(c + r) % 2 ? 'tdk' : 'tlt'}" x="${8 + c * 16}" y="${8 + r * 16}" width="16" height="16"/>`)).join('') +
    '<circle class="tr" cx="32" cy="16" r="5.5"/><circle class="tw" cx="48" cy="48" r="5.5"/><circle class="tw" cx="64" cy="16" r="5.5"/><circle class="tr" cx="16" cy="48" r="5.5"/>',
  connect4: '<rect class="tb2" x="14" y="6" width="68" height="54" rx="6"/>' + [0, 1, 2, 3, 4].flatMap((c) => [0, 1, 2, 3].map((r) => {
    const p = { '1,3': 'tr', '2,3': 'tw', '2,2': 'tr', '3,3': 'tr', '3,2': 'tw', '3,1': 'tr', '4,3': 'tw' }[`${c},${r}`] || 'th';
    return `<circle class="${p}" cx="${23 + c * 12.5}" cy="${15.5 + r * 12.5}" r="5"/>`;
  })).join(''),
  tetris: '<g class="tp1"><rect x="22" y="22" width="12" height="12" rx="2"/><rect x="34" y="22" width="12" height="12" rx="2"/><rect x="46" y="22" width="12" height="12" rx="2"/><rect x="34" y="10" width="12" height="12" rx="2"/></g>' +
    '<g class="tp2"><rect x="22" y="46" width="12" height="12" rx="2"/><rect x="34" y="46" width="12" height="12" rx="2"/><rect x="46" y="46" width="12" height="12" rx="2"/><rect x="58" y="34" width="12" height="12" rx="2"/><rect x="58" y="46" width="12" height="12" rx="2"/></g>' +
    '<g class="tp3"><rect x="62" y="6" width="12" height="12" rx="2"/><rect x="62" y="18" width="12" height="12" rx="2"/></g>',
};
for (const t of document.querySelectorAll('[data-thumb]')) t.innerHTML = `<svg viewBox="0 0 96 64" aria-hidden="true">${THUMBS[t.dataset.thumb]}</svg>`;
function setGame(g) {
  gameTab = GAMES.includes(g) ? g : null;
  if (gameTab) setPicker(false);
  $('#empty').classList.toggle('playing', !!gameTab);
  $('#gameTabs').hidden = !gameTab;
  for (const b of $('#gameTabs').querySelectorAll('[role=tab]')) b.setAttribute('aria-selected', String(b.dataset.g === gameTab));
  for (const id of GAMES) $('#' + id).hidden = id !== gameTab;
  ({ sudoku: sdkRender, minesweeper: msRender, checkers: ckRender, connect4: c4Render, tetris: ttUi })[gameTab]?.();
}
function setPicker(open, focusCard = true) {
  $('#gamePick').hidden = !open;
  $('#empty').classList.toggle('picking', open);
  if (open) { pickFrom = gameTab; if (gameTab) setGame(null); if (focusCard) $('#pickGrid .pickCard').focus(); }
}
$('#playGameBtn').onclick = () => setPicker(true);
$('#pickBack').onclick = () => { setPicker(false); if (pickFrom) setGame(pickFrom); else $('#playGameBtn').focus(); };
$('#pickGrid').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b) setGame(b.dataset.g); });
$('#gamePick').addEventListener('keydown', (e) => {
  const cards = [...$('#pickGrid').querySelectorAll('.pickCard')], i = cards.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); $('#pickBack').click(); }
  else if (i >= 0 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); cards[(i + (e.key === 'ArrowRight' ? 1 : -1) + cards.length) % cards.length].focus(); }
});
$('#gameTabs').addEventListener('click', (e) => { const b = e.target.closest('[role=tab]'); if (b) setGame(b.dataset.g); });
$('#gameAll').onclick = () => setPicker(true);
$('#gameClose').onclick = () => { setGame(null); $('#playGameBtn').focus(); };
function gamesFetch() { sdkFetch(); ckFetch(); ttFetch(); c4Fetch(); msFetch(); setGame(gameTab); }
