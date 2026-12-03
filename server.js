// groupwatching — watch-party server: rooms, synced playback, buffer-hold, chat, WebRTC signaling.
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const moderation = require('./moderation');

const PORT = process.env.PORT || 2828;
const app = express();
app.set('trust proxy', true); // behind a host's proxy (Render, Fly, ...): real https / client IP
app.get('/healthz', (req, res) => res.send('ok')); // for the host's health check
// log page loads from other devices (phones), so it's easy to see whether they reach the server
app.use((req, res, next) => {
  const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
  if (req.path === '/' && !['127.0.0.1', '::1'].includes(ip)) console.log(new Date().toLocaleTimeString(), 'page opened from', ip, req.secure ? '(https)' : '(http)');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));
// LAN address, so "Invite" on localhost can hand out a link other devices can open.
// Join screen asks: does this room exist yet, and what's it called / themed?
app.get('/room-info', (req, res) => {
  const slug = slugify(req.query.room);
  const meta = roomMeta.get(slug);
  res.json({ slug, exists: !!meta, title: meta?.title || null, theme: meta?.theme || null, people: rooms.get(slug)?.users.size || 0 });
});
// WebRTC servers for the call. STUN finds each device's public address; TURN relays video when a direct path fails.
// TURN from env: TURN_URL (comma-separated, e.g. "turn:host:3478,turns:host:443"), TURN_USER, TURN_PASS.
app.get('/ice', (req, res) => {
  const ice = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  if (process.env.TURN_URL) ice.push({ urls: process.env.TURN_URL.split(',').map((u) => u.trim()), username: process.env.TURN_USER || '', credential: process.env.TURN_PASS || '' });
  res.json({ iceServers: ice });
});
app.get('/lan', (req, res) => {
  const nets = Object.values(require('os').networkInterfaces()).flat();
  const ip = nets.find((n) => n && n.family === 'IPv4' && !n.internal)?.address || null;
  res.json({ ip, httpsPort: +(process.env.HTTPS_PORT || 2843) });
});
moderation.mount(app, {
  getRooms: () => [...rooms.entries()].map(([slug, r]) => ({ slug, title: roomMeta.get(slug)?.title || slug, people: r.users.size, media: r.media?.url || null })),
  closeRoom: (slug) => {
    const r = rooms.get(slug);
    if (!r) return;
    r.media = null; r.subs = null; r.playing = false;
    io.to(slug).emit('room-closed');
    io.in(slug).disconnectSockets(true);
    rooms.delete(slug);
    console.log('room closed by admin:', slug);
  },
});
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 3e6 }); // room-wide subtitle files travel over the socket

// ---- OpenSubtitles (optional): search + download through this server, so the API key stays here ----
// Key: env OPENSUBTITLES_API_KEY, or a file "opensubtitles.key" next to this file (free key: opensubtitles.com > API consumers).
const OS_API = 'https://api.opensubtitles.com/api/v1';
const osKey = () => process.env.OPENSUBTITLES_API_KEY || (() => { try { return require('fs').readFileSync(path.join(__dirname, 'opensubtitles.key'), 'utf8').trim(); } catch { return ''; } })();
const osHeaders = () => ({ 'Api-Key': osKey(), 'User-Agent': 'groupwatching v1.0', Accept: 'application/json', 'Content-Type': 'application/json' });
app.get('/subs/status', (req, res) => res.json({ opensubtitles: !!osKey() }));
app.get('/subs/search', async (req, res) => {
  if (!osKey()) return res.status(503).json({ error: 'no-key' });
  const q = String(req.query.q || '').trim().slice(0, 120), lang = String(req.query.lang || 'en').replace(/[^a-z,-]/gi, '').slice(0, 40);
  if (!q) return res.json({ results: [] });
  const params = new URLSearchParams({ languages: lang, order_by: 'download_count' });
  const imdb = q.match(/^tt(\d{5,9})$/i);
  if (imdb) params.set('imdb_id', imdb[1]); else params.set('query', q);
  try {
    const r = await fetch(`${OS_API}/subtitles?${params}`, { headers: osHeaders() });
    if (!r.ok) return res.status(502).json({ error: `OpenSubtitles said ${r.status}` });
    const j = await r.json();
    const results = (j.data || []).flatMap((d) => (d.attributes?.files || []).slice(0, 1).map((f) => ({
      fileId: f.file_id, name: d.attributes.release || f.file_name || d.attributes.feature_details?.title || 'subtitle',
      title: d.attributes.feature_details?.title || '', year: d.attributes.feature_details?.year || null,
      season: d.attributes.feature_details?.season_number || null, episode: d.attributes.feature_details?.episode_number || null,
      lang: d.attributes.language, downloads: d.attributes.download_count || 0, hi: !!d.attributes.hearing_impaired,
    }))).slice(0, 40);
    res.json({ results });
  } catch (e) { res.status(502).json({ error: 'Could not reach OpenSubtitles' }); }
});
app.get('/subs/download', async (req, res) => {
  if (!osKey()) return res.status(503).json({ error: 'no-key' });
  const fileId = parseInt(req.query.fileId, 10);
  if (!fileId) return res.status(400).json({ error: 'bad file id' });
  try {
    const r = await fetch(`${OS_API}/download`, { method: 'POST', headers: osHeaders(), body: JSON.stringify({ file_id: fileId, sub_format: 'srt' }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.link) return res.status(502).json({ error: j.message || `OpenSubtitles said ${r.status}` });
    const f = await fetch(j.link);
    if (!f.ok) return res.status(502).json({ error: 'Download failed' });
    const buf = Buffer.from(await f.arrayBuffer());
    if (buf.length > 2.5e6) return res.status(413).json({ error: 'File too big' });
    res.json({ name: j.file_name || `subtitle-${fileId}.srt`, text: buf.toString('utf8'), remaining: j.remaining ?? null });
  } catch (e) { res.status(502).json({ error: 'Could not reach OpenSubtitles' }); }
});

/**
 * Room state. Playback is server-authoritative:
 *   media     – { type: 'youtube'|'hls'|'file', url, id? } or null
 *   playing   – what the room WANTS (true = play). Actual playback is paused while held.
 *   position  – seconds, valid at `updatedAt`
 *   buffering – Set of socket ids currently buffering. Non-empty => room is "held".
 */
const rooms = new Map();

// Room name + theme. Kept after everyone leaves (until the server restarts), so a room keeps its look.
const THEMES = ['classic', 'midnight', 'cinema', 'forest', 'synthwave', 'cozy', 'light'];
const roomMeta = new Map(); // slug -> { title, theme }
const cleanTitle = (t) => String(t || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 48);
const cleanTheme = (t) => (THEMES.includes(t) ? t : null);
function slugify(t) {
  return String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}

function getRoom(name) {
  if (!rooms.has(name)) {
    rooms.set(name, {
      media: null,
      playing: false,
      position: 0,
      updatedAt: Date.now(),
      buffering: new Set(),
      users: new Map(), // socketId -> { name, inCall }
      layout: null,     // shared window layout (fractions of the screen), last writer wins
      subs: null,       // { name, text } subtitle file shown to everyone, or null
    });
  }
  return rooms.get(name);
}

// Avatars are small integer indexes into client-side palettes; keep only that.
const BODY_COLORS = 10; // size of the client's body-color palette (a person's color)

function cleanAvatar(a) {
  const o = {};
  for (const k of ['bg', 'body', 'acc', 'eyes']) { const n = a?.[k]; o[k] = Number.isInteger(n) && n >= 0 && n < 50 ? n : 0; }
  return o;
}

const isHeld = (r) => r.buffering.size > 0;

// Current position, accounting for time elapsed while actually playing.
function currentPos(r) {
  if (r.playing && !isHeld(r)) return r.position + (Date.now() - r.updatedAt) / 1000;
  return r.position;
}

// Freeze the clock at the current position (call before any state change).
function freeze(r) {
  r.position = currentPos(r);
  r.updatedAt = Date.now();
}

function publicState(r, by, reason) {
  return {
    media: r.media,
    playing: r.playing,
    held: isHeld(r),
    position: currentPos(r),
    serverTime: Date.now(),
    bufferingNames: [...r.buffering].map((id) => r.users.get(id)?.name || '?'),
    by,
    reason,
  };
}

function broadcastState(roomName, r, by, reason) {
  io.to(roomName).emit('state', publicState(r, by, reason));
}

function broadcastUsers(roomName, r) {
  io.to(roomName).emit('users', [...r.users].map(([id, u]) => ({ id, ...u })));
}

// Changes on every server start; open pages reload when it changes, so nobody runs stale code.
const BUILD = String(Date.now());

io.on('connection', (socket) => {
  socket.emit('build', BUILD);
  let roomName = null;
  let room = null;
  const me = () => room?.users.get(socket.id)?.name || 'someone';

  // Clock sync: client sends its time, we answer with ours.
  socket.on('ping-time', (clientTime, cb) => cb({ clientTime, serverTime: Date.now() }));

  socket.on('join', ({ room: rn, name, avatar, custom, title, theme }, cb) => {
    if (moderation.isRoomClosed(slugify(rn) || 'lobby')) return cb?.({ error: 'closed' });
    roomName = slugify(rn) || 'lobby';
    room = getRoom(roomName);
    // first one in (ever) names the room and picks its theme
    if (!roomMeta.has(roomName)) roomMeta.set(roomName, { title: cleanTitle(title) || roomName, theme: cleanTheme(theme) || 'classic' });
    // Everyone gets their own color, unless they picked their lil guy themselves (then it's kept as is).
    avatar = cleanAvatar(avatar);
    if (!custom) {
      const used = new Set([...room.users.values()].map((u) => u.avatar?.body));
      if (used.has(avatar.body)) {
        const free = [...Array(BODY_COLORS).keys()].filter((i) => !used.has(i));
        if (free.length) avatar.body = free[(Math.random() * free.length) | 0];
      }
    }
    socket.join(roomName);
    room.users.set(socket.id, { name: String(name || 'guest').slice(0, 32), inCall: false, cam: false, mic: false, avatar });
    cb?.({ id: socket.id, state: publicState(room), layout: room.layout, avatar, meta: roomMeta.get(roomName) });
    broadcastUsers(roomName, room);
    io.to(roomName).emit('chat', { system: true, text: `${me()} joined`, ts: Date.now() });
    if (room.subs) socket.emit('subs', room.subs);
  });

  // Subtitles for the whole room (text of an .srt / .vtt). null removes them.
  socket.on('subs', (sub) => {
    if (!room) return;
    if (sub && typeof sub.text === 'string' && sub.text.length <= 2.5e6) {
      room.subs = { name: String(sub.name || 'subtitles').slice(0, 120), text: sub.text, by: me() };
      io.to(roomName).emit('subs', room.subs);
      io.to(roomName).emit('chat', { system: true, text: `${me()} added subtitles: ${room.subs.name}`, ts: Date.now() });
    } else if (sub === null && room.subs) {
      room.subs = null;
      io.to(roomName).emit('subs', null);
      io.to(roomName).emit('chat', { system: true, text: `${me()} removed the subtitles`, ts: Date.now() });
    }
  });

  socket.on('load', (raw) => {
    if (!room) return;
    const { media, error } = moderation.checkLoad(raw);
    if (error) return socket.emit('load-error', error);
    room.media = media;
    if (room.subs) { room.subs = null; io.to(roomName).emit('subs', null); } // new video, old subtitles don't fit
    room.playing = false;
    room.position = 0;
    room.updatedAt = Date.now();
    room.buffering.clear(); // everyone reloads; each client re-reports buffering
    broadcastState(roomName, room, me(), 'load');
  });

  socket.on('play', (pos) => {
    if (!room) return;
    freeze(room);
    if (typeof pos === 'number') room.position = pos;
    room.playing = true;
    broadcastState(roomName, room, me(), 'play');
  });

  socket.on('pause', (pos) => {
    if (!room) return;
    freeze(room);
    if (typeof pos === 'number') room.position = pos;
    room.playing = false;
    broadcastState(roomName, room, me(), 'pause');
  });

  socket.on('seek', (pos) => {
    if (!room || typeof pos !== 'number') return;
    room.position = Math.max(0, pos);
    room.updatedAt = Date.now();
    broadcastState(roomName, room, me(), 'seek');
  });

  // A client reports it started/stopped buffering. Any buffering client holds the whole room.
  socket.on('buffering', (state) => {
    if (!room) return;
    const was = isHeld(room);
    freeze(room);
    if (state) room.buffering.add(socket.id);
    else room.buffering.delete(socket.id);
    const now = isHeld(room);
    if (was !== now || state) broadcastState(roomName, room, me(), now ? 'hold' : 'release');
  });

  socket.on('chat', (text) => {
    if (!room || !text) return;
    io.to(roomName).emit('chat', { from: me(), fromId: socket.id, text: String(text).slice(0, 2000), ts: Date.now() });
  });

  // ---- WebRTC signaling (mesh) ----
  socket.on('rtc-join', (av = {}) => {
    if (!room) return;
    const u = room.users.get(socket.id);
    if (!u) return;
    const peers = [...room.users].filter(([id, x]) => x.inCall && id !== socket.id).map(([id]) => id);
    u.inCall = true;
    u.cam = !!av.cam;
    u.mic = !!av.mic;
    socket.emit('rtc-peers', peers); // the newcomer sends offers to these
    broadcastUsers(roomName, room);
  });

  socket.on('rtc-leave', () => {
    if (!room) return;
    const u = room.users.get(socket.id);
    if (u) { u.inCall = false; u.cam = false; u.mic = false; }
    socket.to(roomName).emit('rtc-left', socket.id);
    broadcastUsers(roomName, room);
  });

  // Window layout is shared: whoever moves/resizes something, everyone sees it.
  socket.on('layout', (l) => {
    if (!room || !l || typeof l !== 'object') return;
    if (JSON.stringify(l).length > 8000) return;
    room.layout = l;
    socket.to(roomName).emit('layout', l);
  });

  // Rename the room / change its theme: applies to everyone in it.
  socket.on('meta', (m = {}) => {
    if (!room) return;
    const cur = roomMeta.get(roomName);
    const next = { title: cleanTitle(m.title) || cur.title, theme: cleanTheme(m.theme) || cur.theme };
    const changes = [];
    if (next.title !== cur.title) changes.push(`renamed the room to “${next.title}”`);
    if (next.theme !== cur.theme) changes.push(`changed the theme to ${next.theme}`);
    if (!changes.length) return;
    roomMeta.set(roomName, next);
    io.to(roomName).emit('meta', next);
    io.to(roomName).emit('chat', { system: true, text: `${me()} ${changes.join(' and ')}`, ts: Date.now() });
  });

  socket.on('avatar', (a) => {
    const u = room?.users.get(socket.id);
    if (!u) return;
    u.avatar = cleanAvatar(a);
    broadcastUsers(roomName, room);
  });

  // camera / mic toggles, so others can show a silhouette instead of a black frame
  socket.on('av-state', (av = {}) => {
    const u = room?.users.get(socket.id);
    if (!u) return;
    u.cam = !!av.cam;
    u.mic = !!av.mic;
    broadcastUsers(roomName, room);
  });

  socket.on('rtc-signal', ({ to, data }) => {
    if (!room || !room.users.has(to)) return;
    io.to(to).emit('rtc-signal', { from: socket.id, data });
  });

  socket.on('disconnect', () => {
    if (!room) return;
    const name = me();
    freeze(room);
    const wasHeld = isHeld(room);
    room.buffering.delete(socket.id);
    room.users.delete(socket.id);
    socket.to(roomName).emit('rtc-left', socket.id);
    io.to(roomName).emit('chat', { system: true, text: `${name} left`, ts: Date.now() });
    broadcastUsers(roomName, room);
    if (wasHeld && !isHeld(room)) broadcastState(roomName, room, name, 'release');
    if (room.users.size === 0) rooms.delete(roomName);
  });
});

server.listen(PORT, () => console.log(`groupwatching running on http://localhost:${PORT}`));

// HTTPS on a second port so phones / other computers on the Wi-Fi can use camera + mic
// (browsers only allow them on https or localhost). Self-signed cert from ./certs.
const fs = require('fs');
const HTTPS_PORT = process.env.HTTPS_PORT || 2843;
const certDir = path.join(__dirname, 'certs');
if (fs.existsSync(path.join(certDir, 'key.pem'))) {
  const https = require('https');
  const secure = https.createServer(
    { key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) },
    app
  );
  io.attach(secure); // same rooms for http and https clients
  // One port, both protocols: a phone that types the address without "https://" gets redirected instead of a broken page.
  const net = require('net');
  const redirect = http.createServer((req, res) => {
    res.writeHead(301, { Location: `https://${(req.headers.host || '').split(':')[0]}:${HTTPS_PORT}${req.url}` });
    res.end();
  });
  net.createServer((sock) => {
    sock.once('data', (buf) => {
      sock.pause();
      sock.unshift(buf);
      (buf[0] === 0x16 ? secure : redirect).emit('connection', sock); // 0x16 = TLS handshake
      process.nextTick(() => sock.resume());
    });
    sock.on('error', () => {});
  }).listen(HTTPS_PORT, () => {
    const ip = Object.values(require('os').networkInterfaces()).flat().find((n) => n && n.family === 'IPv4' && !n.internal)?.address;
    console.log(`groupwatching for phones / other devices: https://${ip || '<this-computer-ip>'}:${HTTPS_PORT}`);
  });
}
