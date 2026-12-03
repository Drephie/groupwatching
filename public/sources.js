// Where videos may come from. Shared by the page (window.GW_SOURCES) and the server (require).
//
//  - trusted: legal platforms. Load without the "I have the right to stream this" agreement.
//    Subscription services play in each viewer's own tab through the extension (everyone uses their own account).
//  - anything else (a direct .mp4 / .m3u8 link, another site) needs that agreement first,
//    and is checked against the server's blocklist.
(function (root) {
  // Played through the extension, in each viewer's own tab (DRM / no direct stream).
  const EXT_SITES = /(^|\.)(netflix\.com|disneyplus\.com|primevideo\.com|amazon\.[a-z.]+|max\.com|hbomax\.com|hulu\.com|crunchyroll\.com|paramountplus\.com|peacocktv\.com|tv\.apple\.com|nowtv\.[a-z.]+|raiplay\.it|mediasetinfinity\.mediaset\.it|dazn\.com|twitch\.tv|vimeo\.com|dailymotion\.com)$/i;
  // Played in the groupwatching player.
  const PLAYER_SITES = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|archive\.org)$/i;

  function hostOf(url) {
    try {
      const u = new URL(String(url));
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase() : null;
    } catch { return null; }
  }
  const isTrusted = (url) => { const h = hostOf(url); return !!h && (EXT_SITES.test(h) || PLAYER_SITES.test(h)); };
  const isExtSite = (url) => { const h = hostOf(url); return !!h && EXT_SITES.test(h); };

  const api = { EXT_SITES, PLAYER_SITES, hostOf, isTrusted, isExtSite };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GW_SOURCES = api;
})(typeof window !== 'undefined' ? window : globalThis);
