// groupwatching Sync background: connects the groupwatching room tab with the tab that plays the video.
//
//   room page --postMessage--> content.js (bridge) --runtime--> background
//   background --tabs.sendMessage--> content.js (video tab) --postMessage--> agent.js
//   agent.js status / user actions travel the same way back to the room page.

const DEFAULT_TRUST = ['http://localhost:2828', 'http://127.0.0.1:2828', 'https://groupwatching.xyz', 'https://www.groupwatching.xyz'];

// Small persisted state (the service worker can be stopped at any time).
let S = { roomTabId: null, videoTabId: null, videoFrameId: null, url: null };
const ready = chrome.storage.session.get('S').then((r) => { if (r.S) S = r.S; });
const save = () => chrome.storage.session.set({ S });

let frames = {}; // frameId -> { area, at } for frames in the video tab that have a <video>
const streams = new Map(); // tabId -> [{ url, type }] media URLs seen in that tab

async function trustList() {
  const { trust } = await chrome.storage.local.get('trust');
  return trust || DEFAULT_TRUST;
}

function toRoom(msg) {
  if (S.roomTabId == null) return;
  chrome.tabs.sendMessage(S.roomTabId, { kind: 'to-room', msg }, { frameId: 0 }).catch(() => {});
}

function toVideo(cmd, frameId = S.videoFrameId) {
  if (S.videoTabId == null) return;
  const opts = frameId != null ? { frameId } : undefined; // undefined => all frames
  chrome.tabs.sendMessage(S.videoTabId, { kind: 'cmd', cmd }, opts).catch(() => {});
}

async function attach(url) {
  let target;
  try { target = new URL(url); } catch { return toRoom({ type: 'error', msg: 'Bad URL: ' + url }); }
  const old = S.videoTabId;
  const all = await chrome.tabs.query({});
  let tab = all.find((t) => {
    if (t.id === S.roomTabId || !t.url) return false;
    try { const u = new URL(t.url); return u.origin === target.origin && u.pathname === target.pathname; } catch { return false; }
  });
  if (tab) await chrome.tabs.update(tab.id, { active: true });
  else tab = await chrome.tabs.create({ url, active: true });
  if (tab.windowId != null) chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});

  if (old != null && old !== tab.id) chrome.tabs.sendMessage(old, { kind: 'cmd', cmd: { action: 'disarm' } }).catch(() => {});
  S.videoTabId = tab.id;
  S.videoFrameId = null;
  S.url = url;
  frames = {};
  await save();
  toVideo({ action: 'arm' }, null); // already-loaded tab; a new tab arms itself via hello-frame
  toRoom({ type: 'attached', url, tabId: tab.id });
}

async function detach() {
  if (S.videoTabId != null) toVideo({ action: 'disarm' }, null);
  S.videoTabId = null; S.videoFrameId = null; S.url = null;
  frames = {};
  await save();
}

// Pick the frame with the biggest video (players often live in iframes).
function chooseFrame(frameId, status) {
  const now = Date.now();
  frames[frameId] = { area: status.area, at: now };
  let best = null, bestArea = -1;
  for (const [id, f] of Object.entries(frames)) {
    if (now - f.at > 3000) { delete frames[id]; continue; }
    if (f.area > bestArea) { best = +id; bestArea = f.area; }
  }
  if (best !== S.videoFrameId) { S.videoFrameId = best; save(); }
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    await ready;
    const tabId = sender.tab?.id;

    if (m.kind === 'room') {
      // Only trusted groupwatching servers may drive the extension.
      if (sender.frameId !== 0 || !(await trustList()).includes(sender.origin)) return;
      if (S.roomTabId !== tabId) { S.roomTabId = tabId; save(); }
      const msg = m.msg || {};
      if (msg.type === 'hello') toRoom({ type: 'ready', version: chrome.runtime.getManifest().version, attachedUrl: S.url });
      else if (msg.type === 'attach') attach(msg.url);
      else if (msg.type === 'detach') detach();
      else if (msg.type === 'cmd') toVideo(msg.cmd);
      else if (msg.type === 'focus' && S.videoTabId != null) {
        const t = await chrome.tabs.update(S.videoTabId, { active: true }).catch(() => null);
        if (t) chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
      }
      return;
    }

    if (m.kind === 'agent') {
      if (tabId !== S.videoTabId) return;
      if (m.type === 'status') {
        const st = m.data.status;
        if (!st?.hasVideo) return;
        chooseFrame(sender.frameId, st);
        if (sender.frameId === S.videoFrameId) toRoom({ type: 'status', status: st });
      } else if (sender.frameId === S.videoFrameId && (m.type === 'user' || m.type === 'error')) {
        toRoom({ type: m.type, action: m.data.action, t: m.data.t, msg: m.data.msg });
      }
      return;
    }

    if (m.kind === 'hello-frame') return reply({ armed: tabId != null && tabId === S.videoTabId });

    // ---- popup ----
    if (m.kind === 'popup-info') {
      const trust = await trustList();
      return reply({ hasRoom: S.roomTabId != null, attachedUrl: S.url, streams: streams.get(m.tabId) || [], trust });
    }
    if (m.kind === 'popup-watch-tab') { toRoom({ type: 'load-ext', url: m.url }); return reply({ ok: S.roomTabId != null }); }
    if (m.kind === 'popup-send-stream') { toRoom({ type: 'load-url', url: m.url }); return reply({ ok: S.roomTabId != null }); }
    if (m.kind === 'popup-trust') {
      const trust = await trustList();
      if (!trust.includes(m.origin)) trust.push(m.origin);
      await chrome.storage.local.set({ trust });
      return reply({ ok: true });
    }
  })();
  return true; // keep reply() valid for the async handler
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ready;
  streams.delete(tabId);
  if (tabId === S.videoTabId) { toRoom({ type: 'detached', reason: 'Video tab was closed' }); S.videoTabId = null; S.videoFrameId = null; S.url = null; save(); }
  if (tabId === S.roomTabId) { await detach(); S.roomTabId = null; save(); }
});

// ---- stream sniffing (for the popup's "send stream to groupwatching") ----
const MEDIA_RE = /\.(m3u8|mpd|mp4|webm|m4v|mov)$/i;
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId < 0) return;
    let path;
    try { path = new URL(d.url).pathname; } catch { return; }
    const m = path.match(MEDIA_RE);
    if (!m) return;
    const list = streams.get(d.tabId) || [];
    if (list.some((s) => s.url === d.url)) return;
    list.unshift({ url: d.url, type: m[1].toLowerCase() });
    streams.set(d.tabId, list.slice(0, 30));
  },
  { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other'] }
);
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.url) streams.delete(tabId); });
