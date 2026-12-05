// OpenSubtitles.com search + download (REST API v1), used by the room's subtitle panel.
// Settings come from the environment (Render env, or a local .env that git ignores):
//   OPENSUBTITLES_API_KEY   required: an API consumer key from opensubtitles.com (free)
//   OPENSUBTITLES_USER / OPENSUBTITLES_PASS   optional: a free account raises the daily download limit
//   OPENSUBTITLES_API_URL   optional: another API address (tests)
// The key never reaches the browser. Searches are free; each download counts against the daily limit,
// so a downloaded file is kept in memory and the same file is never fetched twice.
const KEY = process.env.OPENSUBTITLES_API_KEY || '';
const USER = process.env.OPENSUBTITLES_USER || '';
const PASS = process.env.OPENSUBTITLES_PASS || '';
const FIXED_BASE = process.env.OPENSUBTITLES_API_URL || '';
const UA = 'groupwatching v1.0';
const MAX_TEXT = 2.5e6;

let base = FIXED_BASE || 'https://api.opensubtitles.com/api/v1';
let token = null, tokenAt = 0;
let quota = null; // { remaining, resetUtc } from the last download (or login)

const searchCache = new Map(); // "query|lang|season|episode" -> { at, results }
const fileCache = new Map();   // file_id -> { name, text }, newest last

const enabled = () => !!KEY;

async function call(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { 'Api-Key': KEY, 'User-Agent': UA, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (auth && token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(12000) });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// Log in when an account is set (higher limit). The token lasts 24 h; renew it after 20.
async function ensureLogin() {
  if (!USER || !PASS) return;
  if (token && Date.now() - tokenAt < 20 * 3600e3) return;
  const { status, data } = await call('/login', { method: 'POST', body: { username: USER, password: PASS }, auth: false });
  if (status !== 200 || !data.token) { console.warn('OpenSubtitles login failed:', status, data.message || ''); token = null; return; }
  token = data.token; tokenAt = Date.now();
  if (data.base_url && !FIXED_BASE) base = `https://${data.base_url}/api/v1`; // VIP accounts get their own host
  if (data.user?.allowed_downloads != null && !quota) quota = { remaining: data.user.allowed_downloads, resetUtc: null };
}

// Lower-case words only, accents and punctuation gone: "Friend's Wedding" -> "friend s wedding".
const norm = (t) => String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "My.Big.Fat.Greek.Wedding.2002.720p.BluRay.x264-SiNNERS" for the film "My Big Fat Greek Wedding" -> "720p BluRay x264-SiNNERS"
function cleanRelease(release, film, year) {
  let r = String(release || '');
  const words = norm(film).split(' ').filter(Boolean);
  if (words.length) r = r.replace(new RegExp('^[^a-z0-9]*' + words.map(esc).join('[^a-z0-9]*') + '[^a-z0-9]*', 'i'), '');
  if (year) r = r.replace(new RegExp('^[\\s._\\-\\[\\(]*' + year + '[\\s._\\-\\]\\)]*'), '');
  return r.replace(/\.(srt|sub|ass|vtt)$/i, '').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// How well a film's title matches what was typed: 100 exact, 60 a longer title that starts with it (a sequel), less for loose overlap.
function matchScore(qn, film, year, qYear) {
  const t = norm(film);
  let sc = 0;
  if (!t) sc = 0;
  else if (t === qn) sc = 100;
  else if (t.startsWith(qn + ' ') || qn.startsWith(t + ' ')) sc = 60;
  else {
    const tw = new Set(t.split(' ')), qw = qn.split(' ');
    const hit = qw.filter((w) => tw.has(w)).length;
    sc = hit === qw.length ? 40 : Math.round((30 * hit) / Math.max(qw.length, tw.size));
  }
  if (qYear && year === qYear) sc += 20;
  return sc;
}

function mapResult(s) {
  const a = s.attributes || {}, f = a.files?.[0], fd = a.feature_details || {};
  if (!f?.file_id) return null;
  const film = String(fd.parent_title || fd.title || fd.movie_name || '').slice(0, 120);
  const ep = fd.season_number != null && fd.episode_number != null
    ? `S${String(fd.season_number).padStart(2, '0')}E${String(fd.episode_number).padStart(2, '0')}` : '';
  const year = Number(fd.year) || null;
  const raw = String(a.release || f.file_name || '');
  return {
    fileId: f.file_id,
    film, ep, year,
    release: cleanRelease(raw, film, year).slice(0, 140), // '' when the name was only the title
    lang: String(a.language || ''),
    downloads: a.download_count || 0,
    hi: !!a.hearing_impaired,
    ai: !!(a.ai_translated || a.machine_translated),
    fits: !!a.moviehash_match, // made for this exact video file (same size and bytes)
  };
}

/**
 * Search by title (or a release name). "show s01e02" searches that episode.
 * exact: { tmdbId, moviehash } when the film is known (TMDB match) and/or the file's OpenSubtitles hash is known:
 * then the search is by that film, and subtitles made for this exact file come first. Searching is free;
 * only a download counts against the daily limit.
 */
async function search(q, lang, exact = {}) {
  if (!enabled()) return { error: 'Subtitle search is not set up on this server' };
  let query = String(q || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
  const params = {};
  const se = query.match(/\bs(\d{1,2})\s*e(\d{1,3})\b/i);
  if (se) { params.season_number = +se[1]; params.episode_number = +se[2]; query = query.replace(se[0], ' ').trim(); }
  if (!query) return { error: 'Type a movie or show name' };
  const lang2 = /^[a-z]{2}(-[a-z]{2})?$/i.test(lang || '') ? lang.toLowerCase() : 'en';
  const tmdbId = Number.isSafeInteger(exact.tmdbId) && exact.tmdbId > 0 && !se ? exact.tmdbId : null;
  const hash = /^[0-9a-f]{16}$/.test(exact.moviehash || '') ? exact.moviehash : null;
  Object.assign(params, { languages: lang2 }, tmdbId ? { tmdb_id: tmdbId } : { query: query.toLowerCase() }, hash ? { moviehash: hash } : {});
  const cacheKey = JSON.stringify(params);
  const hit = searchCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 10 * 60e3) return { results: hit.results, quota };
  // the API asks for sorted, lower-case parameters (otherwise it redirects)
  const qs = Object.keys(params).sort().map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&');
  try {
    await ensureLogin();
    const { status, data } = await call('/subtitles?' + qs);
    if (status === 429) return { error: 'OpenSubtitles is busy. Try again in a few seconds' };
    if (status !== 200) return { error: `OpenSubtitles search failed (${status})` };
    // Films that match the typed title best come first (then the more popular film); inside a film,
    // people-made subtitles before machine-translated ones, then the most downloaded.
    const qYear = Number((String(q).match(/\b(19|20)\d{2}\b/) || [])[0]) || null;
    const qn = norm(query.replace(/\b(19|20)\d{2}\b/, ' ')) || norm(query);
    const list = (data.data || []).map(mapResult).filter(Boolean);
    const films = new Map();
    for (const r of list) {
      const key = `${norm(r.film)}|${r.year || ''}|${r.ep}`;
      if (!films.has(key)) films.set(key, { score: matchScore(qn, r.film, r.year, qYear), total: 0, subs: [] });
      const g = films.get(key); g.total += r.downloads; g.subs.push(r);
    }
    const results = [...films.values()].sort((x, y) => y.score - x.score || y.total - x.total)
      .flatMap((g) => g.subs.sort((x, y) => y.fits - x.fits || x.ai - y.ai || y.downloads - x.downloads)).slice(0, 40);
    searchCache.set(cacheKey, { at: Date.now(), results });
    if (searchCache.size > 200) searchCache.delete(searchCache.keys().next().value);
    return { results, quota };
  } catch (e) {
    return { error: 'Could not reach OpenSubtitles' };
  }
}

function decode(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

/** Download one file (by file_id). Returns { name, text } or { error }. */
async function download(fileId, name) {
  if (!enabled()) return { error: 'Subtitle search is not set up on this server' };
  const id = Number(fileId);
  if (!Number.isInteger(id) || id <= 0) return { error: 'Bad subtitle id' };
  const cached = fileCache.get(id);
  if (cached) { fileCache.delete(id); fileCache.set(id, cached); return { ...cached, quota }; }
  try {
    await ensureLogin();
    let r = await call('/download', { method: 'POST', body: { file_id: id, sub_format: 'srt' } });
    if (r.status === 401 && token) { token = null; await ensureLogin(); r = await call('/download', { method: 'POST', body: { file_id: id, sub_format: 'srt' } }); }
    const d = r.data;
    if (d.remaining != null) quota = { remaining: d.remaining, resetUtc: d.reset_time_utc || null };
    if (r.status === 406 || (r.status !== 200 && /limit|quota/i.test(d.message || ''))) {
      quota = { remaining: 0, resetUtc: d.reset_time_utc || quota?.resetUtc || null };
      return { error: `Daily download limit reached${d.reset_time ? ` (resets in ${d.reset_time})` : ''}. You can still load a file yourself`, quota };
    }
    if (r.status !== 200 || !d.link) return { error: `OpenSubtitles download failed (${r.status})`, quota };
    const res = await fetch(d.link, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { error: 'Could not fetch the subtitle file', quota };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_TEXT) return { error: 'Subtitle file is too big', quota };
    const file = { name: String(d.file_name || name || 'subtitles.srt').slice(0, 120), text: decode(buf) };
    if (!file.text.includes('-->')) return { error: 'That file has no subtitle lines. Try another one', quota };
    fileCache.set(id, file);
    if (fileCache.size > 60) fileCache.delete(fileCache.keys().next().value);
    return { ...file, quota };
  } catch (e) {
    return { error: 'Could not reach OpenSubtitles', quota };
  }
}

module.exports = { enabled, search, download, quota: () => quota };
