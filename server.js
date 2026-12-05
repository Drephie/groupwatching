// groupwatching — watch-party server: rooms, synced playback, buffer-hold, chat, WebRTC signaling.
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const moderation = require('./moderation');
const { newPuzzle, LEVELS } = require('./sudoku');
const CK = require('./public/checkers.js');
const { ogImage } = require('./og');
// Local settings from .env (git ignores it); on Render they come from the dashboard's environment.
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch {}
const OS = require('./opensubtitles');
const TMDB = require('./tmdb');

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
// The page, with link-preview tags for invites: /?room=x shows that room's name and a picture of its theme.
const INDEX = path.join(__dirname, 'public', 'index.html');
const escHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
app.get(['/', '/index.html'], (req, res, next) => {
  fs.readFile(INDEX, 'utf8', (err, html) => {
    if (err) return next();
    const slug = slugify(req.query.room);
    const meta = slug && roomMeta.get(slug);
    const base = `${req.protocol}://${req.get('host')}`;
    const site = meta?.hideBrand ? '' : ' · groupwatching';
    const title = meta ? meta.title + site : 'groupwatching';
    const desc = meta ? 'Come watch together. Open the link to join the room.' : 'Watch together: synced playback, chat and video call in one room.';
    const img = meta ? `${base}/og/${slug}.png?v=${encodeURIComponent(meta.theme + (meta.hideBrand ? 'h' : '') + meta.title.length)}` : `${base}/og/_.png`;
    const tags = `<meta property="og:type" content="website" />\n  <meta property="og:title" content="${escHtml(title)}" />\n  <meta property="og:description" content="${escHtml(desc)}" />\n  ` +
      `<meta property="og:image" content="${escHtml(img)}" />\n  <meta property="og:image:width" content="1200" />\n  <meta property="og:image:height" content="630" />\n  <meta name="twitter:card" content="summary_large_image" />\n  `;
    res.type('html').send(html.replace('<meta name="groupwatching"', tags + '<meta name="groupwatching"'));
  });
});
app.get('/og/:file', (req, res) => {
  const slug = slugify(String(req.params.file).replace(/\.png$/, ''));
  const meta = roomMeta.get(slug) || { title: 'Watch together', theme: 'strike' };
  try { res.type('png').set('Cache-Control', 'public, max-age=300').send(ogImage(meta)); } catch (e) { console.warn('og', e.message); res.status(500).end(); }
});
app.use(express.static(path.join(__dirname, 'public')));
TMDB.mount(app); // /artwork: film poster + title logo for the "Now showing" card
// LAN address, so "Invite" on localhost can hand out a link other devices can open.
// Join screen asks: does this room exist yet, and what's it called / themed?
app.get('/room-info', (req, res) => {
  const slug = slugify(req.query.room);
  const meta = roomMeta.get(slug);
  const people = rooms.get(slug)?.users.size || 0;
  // a room only "exists" while someone is in it; an empty one starts fresh (new look), keeping its old name as a suggestion
  res.json({ slug, exists: people > 0, title: meta?.title || null, theme: people ? meta?.theme || null : null, people,
    names: [...(rooms.get(slug)?.users.values() || [])].slice(0, 4).map((u) => u.name),
    guys: [...(rooms.get(slug)?.users.values() || [])].slice(0, 4).map((u) => u.avatar) }); // lil guys peek over the join card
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

/**
 * Room state. Playback is server-authoritative:
 *   media     – { type: 'youtube'|'hls'|'file'|'ext', url, id? } | { type: 'local', name, size, duration, url } or null
 *   playing   – what the room WANTS (true = play). Actual playback is paused while held.
 *   position  – seconds, valid at `updatedAt`
 *   rate      – playback speed for everyone (0.5–2, steps of 0.1)
 *   buffering – Set of socket ids currently buffering. Non-empty => room is "held".
 *   picking   – the subset of `buffering` still opening their own copy of a local file.
 */
const rooms = new Map();

// Room name + theme. Kept after everyone leaves (until the server restarts), so a room keeps its look.
const THEMES = ['strike', 'cosmic', 'arcade', 'diner', 'maple', 'gala'];
const THEME_NAMES = { strike: 'Strike', cosmic: 'Cosmic', arcade: 'Arcade', diner: 'Diner', maple: 'Maple', gala: 'Gala Night' };
// Gala Night is a secret theme: only a room whose name holds "oscar" may wear it.
const galaOk = (...names) => names.some((n) => /oscar/i.test(String(n || '')));
// In Gala Night, play from pause runs a film-leader countdown first, the same for everyone.
const COUNTDOWN_MS = 3000;
const roomMeta = new Map(); // slug -> { title, theme }
const cleanTitle = (t) => String(t || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 48);
const cleanTheme = (t, ...names) => (THEMES.includes(t) && (t !== 'gala' || galaOk(...names)) ? t : null);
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
      rate: 1,
      updatedAt: Date.now(),
      buffering: new Set(),
      picking: new Set(),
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
  for (const k of ['bg', 'body', 'acc', 'eyes', 'mouth']) { const n = a?.[k]; o[k] = Number.isInteger(n) && n >= 0 && n < 50 ? n : 0; }
  return o;
}

const isHeld = (r) => r.buffering.size > 0;

// Current position, accounting for time elapsed while actually playing.
function currentPos(r) {
  if (r.playing && !isHeld(r)) return r.position + ((Date.now() - r.updatedAt) / 1000) * (r.rate || 1);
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
    rate: r.rate || 1,
    serverTime: Date.now(),
    countdown: r.countdownUntil > Date.now() ? r.countdownUntil : 0, // Gala Night: playback starts when the leader ends
    bufferingNames: [...r.buffering].filter((id) => !r.picking.has(id)).map((id) => r.users.get(id)?.name || '?'),
    pickingNames: [...r.picking].map((id) => r.users.get(id)?.name || '?'),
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
    // first one into an empty room names it and picks its theme (a reconnect sends no title, so it keeps the room as it was)
    if (!roomMeta.has(roomName) || (room.users.size === 0 && title)) roomMeta.set(roomName, { title: cleanTitle(title) || roomName, theme: cleanTheme(theme, roomName, title) || 'strike' });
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
    cb?.({ id: socket.id, state: publicState(room), layout: room.layout, avatar, meta: roomMeta.get(roomName), subSearch: OS.enabled() });
    broadcastUsers(roomName, room);
    io.to(roomName).emit('chat', { system: true, text: `${me()} joined`, ts: Date.now() });
    if (room.subs) socket.emit('subs', room.subs);
  });

  // Subtitles for the whole room (text of an .srt / .vtt). null removes them.
  const oneLine = (t, n) => String(t || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
  // label/detail: a readable title and release line for subtitles found by search (a file upload has neither)
  const setSubs = (name, text, from = '', label = '', detail = '', osId = null) => {
    room.subs = { name: oneLine(name, 120) || 'subtitles', text, by: me(), label: oneLine(label, 120), detail: oneLine(detail, 160), osId };
    io.to(roomName).emit('subs', room.subs);
    io.to(roomName).emit('chat', { system: true, text: `${me()} added subtitles${from}: ${room.subs.label || room.subs.name}`, ts: Date.now() });
  };
  socket.on('subs', (sub) => {
    if (!room) return;
    if (sub && typeof sub.text === 'string' && sub.text.length <= 2.5e6) {
      setSubs(sub.name, sub.text);
    } else if (sub === null && room.subs) {
      room.subs = null;
      io.to(roomName).emit('subs', null);
      io.to(roomName).emit('chat', { system: true, text: `${me()} removed the subtitles`, ts: Date.now() });
    }
  });

  // OpenSubtitles: search is free, each download counts against the server's daily limit (cached files don't).
  let osSearchAt = 0, osGetAt = 0;
  socket.on('os-search', async ({ q, lang, tmdbId, moviehash } = {}, cb) => {
    if (!room || typeof cb !== 'function') return;
    if (Date.now() - osSearchAt < 1000) return cb({ error: 'One search a second, please' });
    osSearchAt = Date.now();
    cb(await OS.search(q, lang, { tmdbId: Number(tmdbId), moviehash: typeof moviehash === 'string' ? moviehash : null }));
  });
  socket.on('os-get', async ({ fileId, name, label, detail } = {}, cb) => {
    if (!room || typeof cb !== 'function') return;
    if (Date.now() - osGetAt < 4000) return cb({ error: 'Wait a few seconds between downloads' });
    osGetAt = Date.now();
    const r = await OS.download(fileId, name);
    if (r.error) return cb(r);
    if (!room) return;
    setSubs(r.name, r.text, ' from OpenSubtitles', label, detail, Number(fileId));
    cb({ ok: true, quota: r.quota });
  });

  socket.on('load', (raw) => {
    if (!room) return;
    const { media, error } = moderation.checkLoad(raw);
    if (error) return socket.emit('load-error', error);
    room.media = media;
    stopCountdown(room, roomName);
    if (room.subs) { room.subs = null; io.to(roomName).emit('subs', null); } // new video, old subtitles don't fit
    room.playing = false;
    room.position = 0;
    room.rate = 1; // a new video starts at normal speed
    room.updatedAt = Date.now();
    room.buffering.clear(); room.picking.clear(); // everyone reloads; each client re-reports buffering
    broadcastState(roomName, room, me(), 'load');
  });

  // Stop a running Gala Night countdown (pause, a new video, the theme changing).
  const stopCountdown = (r, rn) => {
    if (!r?.countdown) return;
    clearTimeout(r.countdown); r.countdown = null; r.countdownUntil = 0;
    io.to(rn).emit('countdown', null);
  };
  socket.on('play', (pos) => {
    if (!room || room.countdown) return; // a countdown is already running: it will start playback
    freeze(room);
    if (typeof pos === 'number') room.position = pos;
    if (!room.playing && room.media && roomMeta.get(roomName)?.theme === 'gala') {
      const r = room, rn = roomName, by = me();
      r.countdownUntil = Date.now() + COUNTDOWN_MS;
      r.countdown = setTimeout(() => {
        r.countdown = null; r.countdownUntil = 0;
        r.updatedAt = Date.now(); r.playing = true;
        broadcastState(rn, r, by, 'play');
      }, COUNTDOWN_MS);
      io.to(rn).emit('countdown', { until: r.countdownUntil, by });
      return;
    }
    room.playing = true;
    broadcastState(roomName, room, me(), 'play');
  });

  socket.on('pause', (pos) => {
    if (!room) return;
    stopCountdown(room, roomName);
    freeze(room);
    if (typeof pos === 'number') room.position = pos;
    room.playing = false;
    broadcastState(roomName, room, me(), 'pause');
  });

  // Playback speed, the same for everyone so the room stays in sync.
  socket.on('rate', (v) => {
    if (!room || typeof v !== 'number' || !isFinite(v)) return;
    const rate = Math.min(2, Math.max(0.5, Math.round(v * 10) / 10));
    if (rate === room.rate) return;
    freeze(room);
    room.rate = rate;
    broadcastState(roomName, room, me(), 'rate');
  });

  socket.on('seek', (pos) => {
    if (!room || typeof pos !== 'number') return;
    room.position = Math.max(0, pos);
    room.updatedAt = Date.now();
    broadcastState(roomName, room, me(), 'seek');
  });

  // A client reports it started/stopped buffering. Any buffering client holds the whole room.
  // 'pick' = still opening their own copy of the room's local file (also holds the room).
  socket.on('buffering', (state) => {
    if (!room) return;
    const was = isHeld(room);
    freeze(room);
    if (state) room.buffering.add(socket.id);
    else room.buffering.delete(socket.id);
    if (state === 'pick') room.picking.add(socket.id);
    else room.picking.delete(socket.id);
    const now = isHeld(room);
    if (was !== now || state) broadcastState(roomName, room, me(), now ? 'hold' : 'release');
  });

  socket.on('chat', (text) => {
    if (!room || !text) return;
    io.to(roomName).emit('chat', { from: me(), fromId: socket.id, text: String(text).slice(0, 2000), ts: Date.now() });
  });

  // /whisper: only the sender and the chosen person see it
  socket.on('whisper', ({ to, text } = {}) => {
    if (!room || !text || typeof to !== 'string' || to === socket.id || !room.users.has(to)) return;
    const m = { from: me(), fromId: socket.id, to, toName: room.users.get(to).name, whisper: true, text: String(text).slice(0, 2000), ts: Date.now() };
    io.to(to).emit('chat', m); socket.emit('chat', m);
  });
  // /timestamp: a chat message with the video time and a link to the stream
  socket.on('stamp', ({ t, url, note } = {}) => {
    if (!room || !Number.isFinite(t) || t < 0 || t > 1e6 || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
    io.to(roomName).emit('chat', { from: me(), fromId: socket.id, stamp: { t, url: url.slice(0, 2000) }, text: String(note || '').slice(0, 300), ts: Date.now() });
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

  // Anyone in the call can mute someone else. Only that person can turn their mic back on; cameras are never controlled by others.
  socket.on('mute-user', (id) => {
    if (!room || typeof id !== 'string' || id === socket.id) return;
    const u = room.users.get(id);
    if (!u || !u.mic) return;
    io.to(id).emit('force-mute', { by: me() });
    io.to(roomName).emit('chat', { system: true, text: `${me()} muted ${u.name}`, ts: Date.now() });
  });

  // ---------------- games on the empty screen ----------------
  // Sudoku: one shared puzzle per room. A right number stays; a wrong one costs the room one of its 3 lives.
  const SDK_LIVES = 3;
  const freshSdk = (difficulty = 'medium') => ({ ...newPuzzle(difficulty), difficulty, cells: {}, lives: SDK_LIVES, solved: false, over: false });
  const sdkState = () => {
    room.sdk ||= freshSdk();
    const { givens, cells, solved, over, lives, difficulty } = room.sdk;
    return { givens, cells, solved, over, lives, difficulty };
  };
  socket.on('sdk-get', (cb) => { if (room) cb?.(sdkState()); });
  socket.on('sdk-set', ({ i, v } = {}) => {
    if (!room || !Number.isInteger(i) || i < 0 || i > 80 || !Number.isInteger(v) || v < 1 || v > 9) return;
    const s = room.sdk; if (!s || s.solved || s.over || s.givens[i] !== '0' || s.cells[i]) return;
    if (+s.solution[i] !== v) {
      s.lives--;
      if (s.lives <= 0) s.over = true;
      io.to(roomName).emit('sdk-wrong', { i, v, uid: socket.id, lives: s.lives, over: s.over });
      io.to(roomName).emit('chat', { system: true, text: s.over ? `${me()} used the last life. Sudoku over.` : `${me()} lost a life (${s.lives} left)`, ts: Date.now() });
      return;
    }
    s.cells[i] = { v, uid: socket.id };
    io.to(roomName).emit('sdk-cell', { i, v, uid: socket.id });
    if ([...s.givens].every((g, k) => g !== '0' || s.cells[k])) {
      s.solved = true;
      io.to(roomName).emit('sdk-solved');
      io.to(roomName).emit('chat', { system: true, text: `Sudoku solved together (${s.difficulty})!`, ts: Date.now() });
    }
  });
  socket.on('sdk-sel', (i) => { if (room && Number.isInteger(i) && i >= -1 && i <= 80) socket.to(roomName).emit('sdk-sel', { uid: socket.id, i }); });
  socket.on('sdk-new', (difficulty) => {
    if (!room) return;
    room.sdk = freshSdk(LEVELS.includes(difficulty) ? difficulty : 'medium');
    io.to(roomName).emit('sdk', sdkState());
    io.to(roomName).emit('chat', { system: true, text: `${me()} started a new ${room.sdk.difficulty} sudoku`, ts: Date.now() });
  });

  // Checkers: two seats (dark moves first), everyone else watches. The server checks every move.
  const ckState = () => (room.ck ||= { board: CK.initial(), turn: 'b', chain: null, seats: { b: null, r: null }, winner: null, last: null });
  const ckSend = () => io.to(roomName).emit('ck', ckState());
  socket.on('ck-get', (cb) => { if (room) cb?.(ckState()); });
  socket.on('ck-sit', (side) => {
    if (!room || !['b', 'r'].includes(side)) return;
    const s = ckState();
    if (s.seats[side]) return;
    for (const k of ['b', 'r']) if (s.seats[k] === socket.id) s.seats[k] = null; // one seat each
    s.seats[side] = socket.id;
    ckSend();
  });
  socket.on('ck-leave', () => {
    if (!room?.ck) return;
    for (const k of ['b', 'r']) if (room.ck.seats[k] === socket.id) room.ck.seats[k] = null;
    ckSend();
  });
  socket.on('ck-move', ({ from, to } = {}) => {
    const s = room?.ck; if (!s || s.winner || s.seats[s.turn] !== socket.id) return;
    const mv = CK.legalMoves(s.board, s.turn, s.chain).find((m) => m.from === from && m.to === to);
    if (!mv) return;
    const res = CK.apply(s.board, mv);
    s.board = res.board; s.last = { from, to };
    if (res.again) s.chain = to;
    else {
      s.chain = null;
      const next = s.turn === 'b' ? 'r' : 'b';
      if (!CK.legalMoves(s.board, next).length) s.winner = s.turn; else s.turn = next;
    }
    ckSend();
    if (s.winner) io.to(roomName).emit('chat', { system: true, text: `${me()} won at checkers!`, ts: Date.now() });
  });
  socket.on('ck-new', () => {
    if (!room) return;
    const seats = room.ck?.seats || { b: null, r: null };
    room.ck = { board: CK.initial(), turn: 'b', chain: null, seats, winner: null, last: null };
    ckSend();
  });

  // Tetris: everyone plays their own board; the room keeps a scoreboard.
  socket.on('tt-score', ({ score, lines, playing } = {}) => {
    if (!room || !Number.isInteger(score) || score < 0 || score > 1e8) return;
    room.tt ||= {};
    const cur = room.tt[socket.id] || { best: 0 };
    room.tt[socket.id] = { score, lines: Number.isInteger(lines) ? lines : 0, playing: !!playing, best: Math.max(cur.best, score) };
    io.to(roomName).emit('tt', room.tt);
  });
  socket.on('tt-get', (cb) => { if (room) cb?.(room.tt || {}); });

  // Connect Four: two seats (red drops first), everyone else watches. 7 columns x 6 rows, row 0 at the top.
  const C4W = 7, C4H = 6;
  const c4Fresh = (seats = { r: null, w: null }) => ({ board: Array(C4W * C4H).fill(''), turn: 'r', seats, winner: null, line: null, last: -1 });
  const c4State = () => (room.c4 ||= c4Fresh());
  const c4Send = () => io.to(roomName).emit('c4', c4State());
  function c4Line(b, i) {
    const p = b[i], r0 = (i / C4W) | 0, c0 = i % C4W;
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const line = [i];
      for (const sgn of [1, -1]) {
        let r = r0 + dr * sgn, c = c0 + dc * sgn;
        while (r >= 0 && r < C4H && c >= 0 && c < C4W && b[r * C4W + c] === p) { line.push(r * C4W + c); r += dr * sgn; c += dc * sgn; }
      }
      if (line.length >= 4) return line;
    }
    return null;
  }
  socket.on('c4-get', (cb) => { if (room) cb?.(c4State()); });
  socket.on('c4-sit', (side) => {
    if (!room || !['r', 'w'].includes(side)) return;
    const s = c4State();
    if (s.seats[side]) return;
    for (const k of ['r', 'w']) if (s.seats[k] === socket.id) s.seats[k] = null;
    s.seats[side] = socket.id;
    c4Send();
  });
  socket.on('c4-leave', () => {
    if (!room?.c4) return;
    for (const k of ['r', 'w']) if (room.c4.seats[k] === socket.id) room.c4.seats[k] = null;
    c4Send();
  });
  socket.on('c4-drop', (col) => {
    const s = room?.c4;
    if (!s || s.winner || s.seats[s.turn] !== socket.id || !Number.isInteger(col) || col < 0 || col >= C4W) return;
    let i = -1;
    for (let r = C4H - 1; r >= 0; r--) if (!s.board[r * C4W + col]) { i = r * C4W + col; break; }
    if (i < 0) return; // column full
    s.board[i] = s.turn; s.last = i;
    const line = c4Line(s.board, i);
    if (line) { s.winner = s.turn; s.line = line; }
    else if (s.board.every(Boolean)) s.winner = 'draw';
    else s.turn = s.turn === 'r' ? 'w' : 'r';
    c4Send();
    if (s.winner === 'draw') io.to(roomName).emit('chat', { system: true, text: 'Connect Four: a draw!', ts: Date.now() });
    else if (s.winner) io.to(roomName).emit('chat', { system: true, text: `${me()} won at Connect Four!`, ts: Date.now() });
  });
  socket.on('c4-new', () => { if (!room) return; room.c4 = c4Fresh(room.c4?.seats); c4Send(); });

  // Minesweeper: one board for the whole room. Mines are placed on the first click (never under it).
  // A mine ends it for everyone; the room wins when every safe square is open. Mine positions stay on the server until the end.
  const MS_LEVELS = { easy: [9, 9, 10], medium: [16, 16, 40], hard: [30, 16, 99] }; // width, height, mines
  const msFresh = (level = 'easy') => { const [w, h, mines] = MS_LEVELS[level]; return { level, w, h, mines, mine: null, open: {}, flags: {}, over: null, won: false }; };
  const msPublic = () => {
    const m = (room.ms ||= msFresh());
    return { level: m.level, w: m.w, h: m.h, mines: m.mines, open: m.open, flags: m.flags, over: m.over, won: m.won,
      shown: m.over || m.won ? [...m.mine] : null }; // every mine shows once it's over
  };
  const msSend = () => io.to(roomName).emit('ms', msPublic());
  const msAround = (m, i) => {
    const r = (i / m.w) | 0, c = i % m.w, out = [];
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < m.h && cc >= 0 && cc < m.w) out.push(rr * m.w + cc);
    }
    return out;
  };
  function msOpen(m, start) {
    const stack = [start];
    while (stack.length) {
      const i = stack.pop();
      if (m.open[i] != null || m.flags[i]) continue;
      const n = msAround(m, i).filter((k) => m.mine.has(k)).length;
      m.open[i] = n;
      if (n === 0) stack.push(...msAround(m, i));
    }
  }
  function msReveal(i) {
    const m = room.ms;
    if (m.mine.has(i)) { m.over = { i, uid: socket.id }; return; }
    msOpen(m, i);
    if (Object.keys(m.open).length === m.w * m.h - m.mines) m.won = true;
  }
  const msCell = (i) => { const m = room?.ms; return m && !m.over && !m.won && Number.isInteger(i) && i >= 0 && i < m.w * m.h ? m : null; };
  socket.on('ms-get', (cb) => { if (room) cb?.(msPublic()); });
  socket.on('ms-open', (i) => {
    const m = msCell(i); if (!m || m.flags[i]) return;
    if (!m.mine) { // first click: place the mines away from it and its neighbours
      const safe = new Set([i, ...msAround(m, i)]), spots = [];
      for (let k = 0; k < m.w * m.h; k++) if (!safe.has(k)) spots.push(k);
      for (let k = spots.length - 1; k > 0; k--) { const j = (Math.random() * (k + 1)) | 0; [spots[k], spots[j]] = [spots[j], spots[k]]; }
      m.mine = new Set(spots.slice(0, m.mines));
    }
    if (m.open[i] != null) { // an open number whose flags are all placed: open the rest around it
      const near = msAround(m, i);
      if (m.open[i] === 0 || near.filter((k) => m.flags[k]).length !== m.open[i]) return;
      for (const k of near) if (!m.flags[k] && m.open[k] == null && !m.over) msReveal(k);
    } else msReveal(i);
    msSend();
    if (m.over) io.to(roomName).emit('chat', { system: true, text: `💥 ${me()} hit a mine. Minesweeper over.`, ts: Date.now() });
    else if (m.won) io.to(roomName).emit('chat', { system: true, text: `Minesweeper cleared together (${m.level})!`, ts: Date.now() });
  });
  socket.on('ms-flag', (i) => {
    const m = msCell(i); if (!m || m.open[i] != null) return;
    if (m.flags[i]) delete m.flags[i]; else m.flags[i] = socket.id;
    msSend();
  });
  socket.on('ms-new', (level) => {
    if (!room) return;
    room.ms = msFresh(MS_LEVELS[level] ? level : 'easy');
    msSend();
    io.to(roomName).emit('chat', { system: true, text: `${me()} started a new ${room.ms.level} minesweeper`, ts: Date.now() });
  });

  // Rename the room / change its theme: applies to everyone in it.
  socket.on('meta', (m = {}) => {
    if (!room) return;
    const cur = roomMeta.get(roomName);
    const title = cleanTitle(m.title) || cur.title;
    const next = { title, theme: cleanTheme(m.theme, roomName, title) || (cur.theme === 'gala' && !galaOk(roomName, title) ? 'strike' : cur.theme), hideBrand: typeof m.hideBrand === 'boolean' ? m.hideBrand : !!cur.hideBrand };
    const changes = [];
    if (next.hideBrand !== !!cur.hideBrand) changes.push(next.hideBrand ? 'hid the groupwatching name' : 'showed the groupwatching name');
    if (next.title !== cur.title) changes.push(`renamed the room to “${next.title}”`);
    if (next.theme !== cur.theme) changes.push(`changed the theme to ${THEME_NAMES[next.theme]}`);
    if (!changes.length) return;
    roomMeta.set(roomName, next);
    if (next.theme !== 'gala') stopCountdown(room, roomName);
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
    room.picking.delete(socket.id);
    room.users.delete(socket.id);
    if (room.ck) { let freed = false; for (const k of ['b', 'r']) if (room.ck.seats[k] === socket.id) { room.ck.seats[k] = null; freed = true; } if (freed) io.to(roomName).emit('ck', room.ck); }
    if (room.tt?.[socket.id]) { delete room.tt[socket.id]; io.to(roomName).emit('tt', room.tt); }
    if (room.c4) { let freed = false; for (const k of ['r', 'w']) if (room.c4.seats[k] === socket.id) { room.c4.seats[k] = null; freed = true; } if (freed) io.to(roomName).emit('c4', room.c4); }
    socket.to(roomName).emit('rtc-left', socket.id);
    io.to(roomName).emit('chat', { system: true, text: `${name} left`, ts: Date.now() });
    broadcastUsers(roomName, room);
    if (wasHeld && !isHeld(room)) broadcastState(roomName, room, name, 'release');
    if (room.users.size === 0) { stopCountdown(room, roomName); rooms.delete(roomName); }
  });
});

server.listen(PORT, () => console.log(`groupwatching running on http://localhost:${PORT}`));

// HTTPS on a second port so phones / other computers on the Wi-Fi can use camera + mic
// (browsers only allow them on https or localhost). Self-signed cert from ./certs.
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
