// Link preview image for an invite (/og/<room>.png): the room's theme, its name and three lil guys.
// Messaging apps (WhatsApp, iMessage, Telegram, Discord…) show it when the invite link is pasted.
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const FONT = path.join(__dirname, 'og', 'BowlbyOne-Regular.ttf');
const DECO = path.join(__dirname, 'og', 'PoiretOne-Regular.ttf'); // Gala Night
// Same colours as the room themes in public/style.css.
const THEME = {
  strike: { bg: '#0b1222', head: '#0e1628', panel: '#152039', text: '#eef2fb', muted: '#95a2c0', accent: '#ffe09a' },
  cosmic: { bg: '#0e0a1c', head: '#120c24', panel: '#1b1336', text: '#f2edff', muted: '#a79bd0', accent: '#ffb5e3' },
  arcade: { bg: '#06201f', head: '#082524', panel: '#0d3231', text: '#e8fbf7', muted: '#8cbcb4', accent: '#ffc59c' },
  diner: { bg: '#1a0a0e', head: '#1f0c11', panel: '#2b131a', text: '#fdeef0', muted: '#c99ca5', accent: '#a8f3da' },
  maple: { bg: '#ecd6ae', head: '#e4c99b', panel: '#f1dfbd', text: '#2a1a0c', muted: '#5e4329', accent: '#c8102e' },
};
const PIN = 'M50 18C61 18 68 26 68 37C68 45 63 50 60.5 55C59.5 58 59.6 61 61.5 64C70 72 78 82 78 104L22 104C22 82 30 72 38.5 64C40.4 61 40.5 58 39.5 55C37 50 32 45 32 37C32 26 39 18 50 18Z';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function pinGuy(x, y, s, color, eyes) {
  const ink = '#16121f';
  const face = eyes === 'happy'
    ? `<path d="M40.5 37.5q3-4.5 6 0M53.5 37.5q3-4.5 6 0" stroke="${ink}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`
    : `<circle cx="43.5" cy="36" r="2.8" fill="${ink}"/><circle cx="56.5" cy="36" r="2.8" fill="${ink}"/>`;
  return `<g transform="translate(${x} ${y}) scale(${s})"><path d="${PIN}" fill="${color}"/>` +
    `<path d="M39.6 56.2h20.8l-.4 3H40zM40.2 61.6h19.6l.8 3H39.4z" fill="#f7f3ea"/>${face}` +
    `<path d="M45.5 44q4.5 3.8 9 0" stroke="${ink}" stroke-width="2.2" fill="none" stroke-linecap="round"/></g>`;
}

// Long names get a smaller size and up to two lines.
function titleLines(t) {
  const words = t.split(/\s+/);
  if (t.length <= 14) return { size: 104, lines: [t] };
  const lines = ['']; for (const w of words) { const cur = lines[lines.length - 1]; if ((cur + ' ' + w).trim().length > 18 && cur) lines.push(w); else lines[lines.length - 1] = (cur + ' ' + w).trim(); }
  return { size: lines.length > 2 || t.length > 32 ? 60 : 78, lines: lines.slice(0, 3) };
}

// Gala Night (secret theme of "…oscar…" rooms): black, flat gold, deco fan and statuette, lil guys in tuxedos.
function tuxGuy(x, y, s, color, eyes) {
  const ink = '#16121f', id = 'c' + Math.round(x);
  const face = eyes === 'happy'
    ? `<path d="M40.5 37.5q3-4.5 6 0M53.5 37.5q3-4.5 6 0" stroke="${ink}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`
    : `<circle cx="43.5" cy="36" r="2.8" fill="${ink}"/><circle cx="56.5" cy="36" r="2.8" fill="${ink}"/>`;
  return `<g transform="translate(${x} ${y}) scale(${s})"><clipPath id="${id}"><path d="${PIN}"/></clipPath><clipPath id="${id}h"><path d="M0 0H100V61.5H0z"/></clipPath><path d="${PIN}" fill="${color}" clip-path="url(#${id}h)"/>` +
    `<g clip-path="url(#${id})"><path d="M0 61H100V110H0z" fill="#0d0d10"/><path d="M42.5 61h15L50 96z" fill="#f7f3ea"/><path d="M38.6 63.5 50 96 43 70.5 41.5 62zM61.4 63.5 50 96 57 70.5 58.5 62z" fill="#26262c"/></g>` +
    `<path d="M50 64.6 42 60.6v8zM50 64.6l8-4v8z" fill="${color}" stroke="${ink}" stroke-width="1"/><rect x="48" y="62.6" width="4" height="4" rx="1" fill="${color}" stroke="${ink}"/>${face}` +
    `<path d="M45.5 44q4.5 3.8 9 0" stroke="${ink}" stroke-width="2.2" fill="none" stroke-linecap="round"/></g>`;
}
function galaSvg(title, hideBrand) {
  const gold = '#d4b26a', muted = '#a3967c';
  const words = title.toUpperCase().split(/\s+/), lines = [''];
  for (const w of words) { const cur = lines[lines.length - 1]; if ((cur + ' ' + w).trim().length > 13 && cur) lines.push(w); else lines[lines.length - 1] = (cur + ' ' + w).trim(); }
  const ls = lines.slice(0, 3), size = ls.length > 2 || title.length > 26 ? 48 : ls.length > 1 ? 60 : 68;
  const y0 = 250 - ((ls.length - 1) * size * 1.15) / 2;
  const text = ls.map((l, i) => `<text x="90" y="${y0 + i * size * 1.15}" font-family="Poiret One" font-size="${size}" letter-spacing="${size * 0.12}" fill="${gold}">${esc(l)}</text>`).join('');
  const yEnd = y0 + (ls.length - 1) * size * 1.15;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    <rect width="1200" height="630" fill="#0b0a09"/>
    <path d="M40 100V40H100M1100 40H1160V100M40 530V590H100M1100 590H1160V530" fill="none" stroke="#3d3322" stroke-width="2"/>
    <text x="92" y="${y0 - size - 10}" font-family="Poiret One" font-size="24" letter-spacing="6" fill="${muted}">YOU ARE CORDIALLY INVITED TO</text>
    ${text}
    <text x="92" y="${yEnd + 62}" font-family="Poiret One" font-size="22" letter-spacing="4" fill="${muted}">${hideBrand ? 'COME WATCH TOGETHER' : 'COME WATCH TOGETHER ON GROUPWATCHING'}</text>
    <g transform="translate(965 128)">
      <g fill="none" stroke="${gold}" stroke-width="2"><path opacity=".55" d="M0 240L-210 240M0 240L-194 160M0 240L-150 86M0 240L-80 38M0 240L0 20M0 240L80 38M0 240L150 86M0 240L194 160M0 240L210 240"/><path d="M-160 240a160 160 0 0 1 320 0"/></g>
      <g transform="translate(-48 71) scale(1.6)"><defs><linearGradient id="ogGold" gradientUnits="userSpaceOnUse" x1="11" y1="0" x2="49" y2="0"><stop offset="0" stop-color="#8a6a2c"/><stop offset=".22" stop-color="#c9a45a"/><stop offset=".4" stop-color="#fff0c2"/><stop offset=".5" stop-color="#e6c57c"/><stop offset=".78" stop-color="#b58e3e"/><stop offset="1" stop-color="#7a5c24"/></linearGradient></defs><path fill="url(#ogGold)" d="M30 3.4c2.9 0 5.3 2.9 5.3 6.6s-2.4 6.6-5.3 6.6-5.3-2.9-5.3-6.6 2.4-6.6 5.3-6.6zM28.3 16.3c0 1.3-.2 2.3-.7 2.9-4.1.5-7 1.8-7.3 4.4-.3 2.8.9 9.4 1.9 14.9.8 4.5 1.4 8.5 1.4 13.5s-.8 10-.2 16c.8 8 2.2 20 3 30h7.2c.8-10 2.2-22 3-30 .6-6-.2-11-.2-16s.6-9 1.4-13.5c1-5.5 2.2-12.1 1.9-14.9-.3-2.6-3.2-3.9-7.3-4.4-.5-.6-.7-1.6-.7-2.9zM22 98h16v3.5H22zM19.5 101.5h21l.6 38H18.9zM14 139.5h32a2 2 0 0 1 2 2v10.5H12v-10.5a2 2 0 0 1 2-2z"/></g>
    </g>
    ${tuxGuy(88, 440, 1.5, '#ffc53d', 'happy')}${tuxGuy(178, 432, 1.6, '#ff4d5e', 'dots')}${tuxGuy(272, 442, 1.45, '#35c8ff', 'happy')}
  </svg>`;
}

const cache = new Map(); // key -> png buffer (small; rooms are few)
function ogImage({ title, theme, hideBrand }) {
  const key = `${title}|${theme}|${hideBrand ? 1 : 0}`;
  if (cache.has(key)) return cache.get(key);
  if (theme === 'gala') {
    const png = new Resvg(galaSvg(title, hideBrand), { font: { fontFiles: [DECO], loadSystemFonts: false, defaultFontFamily: 'Poiret One' } }).render().asPng();
    cache.set(key, png);
    return png;
  }
  const c = THEME[theme] || THEME.strike;
  const { size, lines } = titleLines(title);
  const y0 = 250 - ((lines.length - 1) * size * 1.02) / 2;
  const text = lines.map((l, i) => `<text x="80" y="${y0 + i * size * 1.02}" font-family="Bowlby One" font-size="${size}" fill="${c.text}">${esc(l)}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    <rect width="1200" height="630" fill="${c.bg}"/>
    <rect width="1200" height="14" fill="${c.accent}"/>
    ${text}
    <text x="80" y="${y0 + (lines.length - 1) * size * 1.02 + 70}" font-family="Bowlby One" font-size="30" fill="${c.muted}">Come watch together${hideBrand ? '' : ' on groupwatching'}</text>
    <rect x="0" y="470" width="1200" height="160" fill="${c.panel}"/>
    ${pinGuy(700, 330, 2.9, '#ffc53d', 'happy')}${pinGuy(860, 300, 3.2, '#ff4d5e', 'dots')}${pinGuy(1010, 340, 2.8, '#35c8ff', 'happy')}
  </svg>`;
  const png = new Resvg(svg, { font: { fontFiles: [FONT], loadSystemFonts: false, defaultFontFamily: 'Bowlby One' } }).render().asPng();
  if (cache.size > 300) cache.clear();
  cache.set(key, png);
  return png;
}

module.exports = { ogImage };
