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

function mapResult(s) {
  const a = s.attributes || {}, f = a.files?.[0], fd = a.feature_details || {};
  if (!f?.file_id) return null;
  const ep = fd.season_number != null && fd.episode_number != null
    ? ` S${String(fd.season_number).padStart(2, '0')}E${String(fd.episode_number).padStart(2, '0')}` : '';
  return {
    fileId: f.file_id,
    name: String(a.release || f.file_name || fd.title || 'subtitles').slice(0, 160),
    title: String((fd.parent_title || fd.title || fd.movie_name || '') + ep + (fd.year ? ` (${fd.year})` : '')).trim().slice(0, 160),
    lang: String(a.language || ''),
    downloads: a.download_count || 0,
    hi: !!a.hearing_impaired,
    ai: !!(a.ai_translated || a.machine_translated),
  };
}

/** Search by title (or a release name). "show s01e02" searches that episode. */
async function search(q, lang) {
  if (!enabled()) return { error: 'Subtitle search is not set up on this server' };
  let query = String(q || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120);
  const params = {};
  const se = query.match(/\bs(\d{1,2})\s*e(\d{1,3})\b/i);
  if (se) { params.season_number = +se[1]; params.episode_number = +se[2]; query = query.replace(se[0], ' ').trim(); }
  if (!query) return { error: 'Type a movie or show name' };
  const lang2 = /^[a-z]{2}(-[a-z]{2})?$/i.test(lang || '') ? lang.toLowerCase() : 'en';
  Object.assign(params, { languages: lang2, query: query.toLowerCase() });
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
    // keep OpenSubtitles' own order (best match first); only machine-translated ones move to the end
    const results = (data.data || []).map(mapResult).filter(Boolean).sort((x, y) => x.ai - y.ai).slice(0, 30);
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
