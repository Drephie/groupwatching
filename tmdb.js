// Film artwork from TMDB (themoviedb.org) for the room's "Now showing" card: poster, backdrop and the
// film's transparent title logo, looked up from a video file's name ("Inception.2010.1080p.BluRay.mkv").
// Settings come from the environment (Render env, or a local .env that git ignores):
//   TMDB_API_KEY     required: a TMDB API key (v3 "API Key", or the long v4 "API Read Access Token")
//   TMDB_API_URL     optional: another API address (tests)
//   TMDB_IMAGE_URL   optional: another image address (tests)
// The key never reaches the browser: the page asks /artwork?name=… and gets back image addresses only.
// TMDB's terms ask apps to credit them: "This product uses the TMDB API but is not endorsed or certified by TMDB."
const KEY = process.env.TMDB_API_KEY || '';
const API = process.env.TMDB_API_URL || 'https://api.themoviedb.org/3';
const IMG = process.env.TMDB_IMAGE_URL || 'https://image.tmdb.org/t/p';

const enabled = () => !!KEY;
const DAY = 24 * 3600e3;
const cache = new Map(); // "title|year" -> { at, art } (art null = no match), newest last

// Release tags that end a title in a ripped file's name. Everything from the first one on is dropped.
const TAGS = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10?|dv|bluray|blu-ray|brrip|bdrip|webrip|web-?dl|web|hdtv|dvdrip|dvdscr|hdrip|remux|x264|x265|h\.?264|h\.?265|hevc|avc|xvid|divx|aac|ac3|dts|ddp?5\.1|atmos|10bit|proper|repack|extended|unrated|remastered|imax|multi|subbed|dubbed)\b/i;
const VIDEO_EXT = /\.(mkv|mp4|m4v|mov|avi|webm|wmv|flv|ts|m2ts|mpg|mpeg|ogv|m3u8)$/i;
// Path parts that say nothing about the film (an HLS playlist's "index.m3u8", "video.mp4", a hash…).
const GENERIC = /^(index|master|playlist|manifest|video|movie|stream|media|file|output|download|hls|dash|\d+|[0-9a-f-]{16,})([ ._-]?(\d{3,4}p|4k|uhd|hd|sd|hq|low|high|source))?$/i;
// Some hosts put TMDB's own film id in the path ("tmdb-414906-The_Batman-2022"): then no guessing is needed.
const tmdbIdFromUrl = (url) => { try { return +(new URL(url).pathname.match(/(?:^|[/_-])tmdb[-_](\d{1,9})(?=[-_/.]|$)/i) || [])[1] || null; } catch { return null; } };

// Words a host puts in paths that say nothing about the film. A name made only of these is no name.
const TECH = new Set('m3u8 mp4 proxy hls dash cdn stream streams vod video videos movie movies film films media player embed play playlist master index file files download dl source cache static content'.split(' '));
const isTech = (t) => !t || t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).every((w) => TECH.has(w) || /^\d+p?$/.test(w));
const norm = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
// A search hit counts only when its title is really the typed one: TMDB always answers, even to nonsense.
const sameFilm = (query, title) => { const a = norm(query), b = norm(title); if (!a || !b) return false; if (a === b) return true; const [lo, hi] = a.length < b.length ? [a, b] : [b, a]; return lo.length >= 4 && hi.includes(lo) && lo.length / hi.length >= 0.6; };

// "The.Matrix.1999.1080p.BluRay.x264-GROUP.mkv" -> { title: "The Matrix", year: 1999 }
function parseFilename(raw) {
  let s = String(raw || '').trim();
  try { s = decodeURIComponent(s); } catch {}
  s = s.replace(/^.*[\\/]/, '').replace(VIDEO_EXT, '');
  s = s.replace(/[._]+/g, ' ').replace(/[[\](){}]/g, ' ');
  s = s.replace(/\btmdb[-\s]?\d+[-\s]?/i, ''); // "tmdb-414906-The Batman" -> "The Batman"
  let year = null;
  // the last plausible year that is not the very start ("2001 A Space Odyssey 1968" -> 1968; "1917" alone stays a title)
  const years = [...s.matchAll(/\b(19[2-9]\d|20[0-4]\d)\b/g)].filter((m) => m.index > 0);
  const y = years[years.length - 1];
  if (y) { year = +y[1]; s = s.slice(0, y.index); }
  const t = s.search(TAGS);
  if (t > 0) s = s.slice(0, t);
  s = s.replace(/\s-\s.*$/, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  return { title: s, year };
}

// The useful name in a video link: the file's own name, or the folder above a generic one.
function nameFromUrl(url) {
  try {
    const parts = new URL(url).pathname.split('/').map((p) => { try { return decodeURIComponent(p); } catch { return p; } }).filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
      const bare = parts[i].replace(VIDEO_EXT, '');
      if (!bare || GENERIC.test(bare)) continue;
      // a folder only counts when it looks like a film's name ("Inception (2010)", "The.Matrix"), not "v" or "abc"
      if (i === parts.length - 1 || /[\s._-]|\b(19|20)\d{2}\b/.test(bare)) return parts[i];
    }
  } catch {}
  return '';
}

// all-lower-case names get capitals: "big buck bunny" -> "Big Buck Bunny"
const tidy = (t) => (t === t.toLowerCase() ? t.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : t);

async function call(path, params = {}) {
  const v4 = KEY.length > 60; // the read access token is a long JWT; the v3 key is 32 characters
  const qs = new URLSearchParams(v4 ? params : { ...params, api_key: KEY });
  const headers = { Accept: 'application/json' };
  if (v4) headers.Authorization = 'Bearer ' + KEY;
  const res = await fetch(`${API}${path}?${qs}`, { headers, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('TMDB ' + res.status);
  return res.json();
}

// Prefer English artwork, then artwork with no language (logos and backdrops without text), then the most voted.
function pick(list, lang = ['en', null]) {
  const rank = (x) => { const i = lang.indexOf(x.iso_639_1 ?? null); return i < 0 ? 9 : i; };
  return [...(list || [])].sort((a, b) => rank(a) - rank(b) || (b.vote_average || 0) - (a.vote_average || 0))[0] || null;
}

async function fetchMovieArtwork(name, id = null) {
  const { title, year } = parseFilename(name);
  if (!enabled() || (!id && (title.length < 2 || isTech(title)))) return null;
  const key = id ? `id:${id}` : `${title.toLowerCase()}|${year || ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.art;
  let art = null;
  try {
    let m;
    if (id) { try { m = await call(`/movie/${id}`); } catch {} } // an unknown id falls back to the name
    if (!m) {
      let found = await call('/search/movie', { query: title, include_adult: 'false', ...(year ? { year } : {}) });
      if (!found.results?.length && year) found = await call('/search/movie', { query: title, include_adult: 'false' });
      m = (found.results || []).slice(0, 5).find((r) => sameFilm(title, r.title) || sameFilm(title, r.original_title));
    }
    if (m) {
      const imgs = await call(`/movie/${m.id}/images`, { include_image_language: 'en,null' });
      const logo = pick(imgs.logos), backdrop = pick(imgs.backdrops, [null, 'en']);
      const poster = m.poster_path || pick(imgs.posters)?.file_path;
      art = {
        id: m.id,
        title: m.title,
        year: (m.release_date || '').slice(0, 4) || (year ? String(year) : ''),
        poster: poster ? `${IMG}/w500${poster}` : null,
        backdrop: (backdrop?.file_path || m.backdrop_path) ? `${IMG}/w1280${backdrop?.file_path || m.backdrop_path}` : null,
        logo: logo ? `${IMG}/w500${logo.file_path}` : null,
        logoRatio: logo?.aspect_ratio || null,
      };
    }
  } catch (e) {
    console.warn('tmdb', e.message);
    return null; // not cached: a network hiccup can try again
  }
  cache.delete(key); cache.set(key, { at: Date.now(), art });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return art;
}

// GET /artwork?url=<video link>  or  ?name=<file name>  ->  { title, year, poster, backdrop, logo } | { art: null }
const hits = new Map(); // ip -> [count, windowStart]: a light limit, the cache does the rest
function mount(app) {
  app.get('/artwork', async (req, res) => {
    const name = String(req.query.name || nameFromUrl(String(req.query.url || ''))).slice(0, 300);
    // without a key, or with no match, the page still gets a tidy title to show ("Big Buck Bunny")
    const g = parseFilename(name);
    const guess = g.title.length >= 2 && !isTech(g.title) ? { title: tidy(g.title), year: g.year } : null;
    if (!enabled()) return res.json({ art: null, off: true, guess });
    const ip = req.ip || '';
    const h = hits.get(ip) || [0, Date.now()];
    if (Date.now() - h[1] > 60e3) { h[0] = 0; h[1] = Date.now(); }
    if (++h[0] > 30) return res.status(429).json({ art: null });
    hits.set(ip, h);
    if (hits.size > 5000) hits.clear();
    const art = await fetchMovieArtwork(name, tmdbIdFromUrl(String(req.query.url || '')));
    res.set('Cache-Control', 'public, max-age=3600').json({ art, guess });
  });
}

module.exports = { mount, enabled, parseFilename, nameFromUrl, tmdbIdFromUrl, fetchMovieArtwork };
