// Moderation: blocklist, reports, closed rooms, and a small admin page.
//
// Data lives in DATA_DIR (default ./data, not in git):
//   blocklist.json  { domains: [], urls: [], rooms: [] }   blocked sites / links, closed rooms
//   reports.jsonl   one report per line
// On hosts without a persistent disk (Render free) these reset on every deploy.
// Admin page: /admin, only when ADMIN_TOKEN is set (long random string).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const SOURCES = require('./public/sources.js');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const BL_FILE = path.join(DATA_DIR, 'blocklist.json');
const REPORTS_FILE = path.join(DATA_DIR, 'reports.jsonl');
const CONTACT = process.env.CONTACT_EMAIL || 'hello@groupwatching.xyz';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';

fs.mkdirSync(DATA_DIR, { recursive: true });
let BL = { domains: [], urls: [], rooms: [] };
try { BL = { ...BL, ...JSON.parse(fs.readFileSync(BL_FILE, 'utf8')) }; } catch {}
// extra blocked domains from the environment (comma-separated), so they survive redeploys
for (const d of String(process.env.BLOCKED_DOMAINS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) if (!BL.domains.includes(d)) BL.domains.push(d);
const saveBL = () => fs.writeFile(BL_FILE, JSON.stringify(BL, null, 2), () => {});

const normUrl = (u) => String(u || '').trim().replace(/#.*$/, '');
function isBlocked(url) {
  const host = SOURCES.hostOf(url);
  if (!host) return true;
  if (BL.urls.includes(normUrl(url))) return true;
  return BL.domains.some((d) => host === d || host.endsWith('.' + d));
}
const isRoomClosed = (slug) => BL.rooms.includes(slug);

/**
 * Check a "load" request. Returns { media } (cleaned) or { error }.
 * Trusted platforms always pass; anything else needs the viewer's agreement and must not be blocked.
 */
function checkLoad(media) {
  if (!media || typeof media !== 'object') return { error: 'Bad link' };
  // Own copy: everyone plays the same file from their own computer. Only its name, size and length travel.
  if (media.type === 'local') {
    const name = String(media.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200);
    const size = Number(media.size), duration = Number(media.duration) || 0;
    if (!name || !Number.isSafeInteger(size) || size <= 0) return { error: 'Bad file' };
    return { media: { type: 'local', name, size, duration: duration > 0 && duration < 1e6 ? duration : 0, url: `local:${size}:${encodeURIComponent(name)}` } };
  }
  const url = String(media.url || '').trim().slice(0, 2000);
  if (!SOURCES.hostOf(url)) return { error: 'Only http(s) links can be loaded' };
  const type = ['youtube', 'hls', 'file', 'ext'].includes(media.type) ? media.type : 'file';
  if (isBlocked(url)) return { error: 'This link or site is blocked on groupwatching' };
  if (!SOURCES.isTrusted(url) && media.agreed !== true) return { error: 'agree-first' };
  const clean = { type, url };
  if (type === 'youtube') { if (!/^[\w-]{11}$/.test(media.id || '')) return { error: 'Bad YouTube link' }; clean.id = media.id; }
  return { media: clean };
}

// ---- reports ----
const reportHits = new Map(); // ip -> [timestamps] (max 5 reports an hour per IP)
function addReport({ room, url, reason, ip }) {
  const now = Date.now();
  const hits = (reportHits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (hits.length >= 5) return false;
  hits.push(now); reportHits.set(ip, hits);
  const r = { at: new Date(now).toISOString(), room: String(room || '').slice(0, 60), url: String(url || '').slice(0, 2000), reason: String(reason || '').slice(0, 1000), ip };
  fs.appendFile(REPORTS_FILE, JSON.stringify(r) + '\n', () => {});
  console.log('REPORT', r.room, r.url, '-', r.reason.replace(/\s+/g, ' ').slice(0, 120));
  return true;
}
function readReports() {
  try { return fs.readFileSync(REPORTS_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).reverse().slice(0, 200); } catch { return []; }
}

/**
 * Routes: /config, /report, /admin (+ its API). getRooms() lists live rooms; closeRoom(slug) kicks everyone out.
 */
function mount(app, { getRooms, closeRoom }) {
  app.get('/config', (req, res) => res.json({ contact: CONTACT }));

  app.post('/report', express.json({ limit: '8kb' }), (req, res) => {
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3) return res.status(400).json({ error: 'Say what is wrong' });
    if (!addReport({ room: req.body.room, url: req.body.url, reason, ip: req.ip })) return res.status(429).json({ error: 'Too many reports. Email us instead: ' + CONTACT });
    res.json({ ok: true });
  });

  const tokenOk = (t) => ADMIN_TOKEN.length >= 12 && typeof t === 'string' && t.length === ADMIN_TOKEN.length
    && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(ADMIN_TOKEN));
  const admin = express.Router();
  admin.use(express.json({ limit: '8kb' }));
  admin.use((req, res, next) => (tokenOk(req.get('x-admin-token')) ? next() : res.status(401).json({ error: 'Wrong token' })));
  admin.get('/state', (req, res) => res.json({ rooms: getRooms(), reports: readReports(), blocklist: BL }));
  admin.post('/block', (req, res) => {
    const { domain, url } = req.body || {};
    if (domain) { const d = String(domain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); if (d && !BL.domains.includes(d)) BL.domains.push(d); }
    if (url) { const u = normUrl(url); if (u && !BL.urls.includes(u)) BL.urls.push(u); }
    saveBL(); res.json({ ok: true, blocklist: BL });
  });
  admin.post('/unblock', (req, res) => {
    const { domain, url, room } = req.body || {};
    BL.domains = BL.domains.filter((x) => x !== domain);
    BL.urls = BL.urls.filter((x) => x !== url);
    BL.rooms = BL.rooms.filter((x) => x !== room);
    saveBL(); res.json({ ok: true, blocklist: BL });
  });
  admin.post('/close', (req, res) => {
    const slug = String(req.body?.room || '');
    if (!slug) return res.status(400).json({ error: 'No room' });
    if (!BL.rooms.includes(slug)) BL.rooms.push(slug);
    saveBL(); closeRoom(slug); res.json({ ok: true, blocklist: BL });
  });

  if (ADMIN_TOKEN.length >= 12) {
    app.use('/admin/api', admin);
    app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
  } else {
    if (ADMIN_TOKEN) console.warn('ADMIN_TOKEN is too short (min 12 characters): admin page disabled');
    app.all(['/admin', '/admin/*rest'], (req, res) => res.status(404).send('Not found'));
  }
}

module.exports = { checkLoad, isRoomClosed, mount, CONTACT };
