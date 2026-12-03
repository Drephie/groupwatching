// Link preview image for an invite (/og/<room>.png): the room's theme, its name and three lil guys.
// Messaging apps (WhatsApp, iMessage, Telegram, Discord…) show it when the invite link is pasted.
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const FONT = path.join(__dirname, 'og', 'BowlbyOne-Regular.ttf');
// Same colours as the room themes in public/style.css.
const THEME = {
  strike: { bg: '#0b1222', head: '#0e1628', panel: '#152039', text: '#eef2fb', muted: '#95a2c0', accent: '#ffc23d' },
  cosmic: { bg: '#0e0a1c', head: '#120c24', panel: '#1b1336', text: '#f2edff', muted: '#a79bd0', accent: '#ff4fb0' },
  arcade: { bg: '#06201f', head: '#082524', panel: '#0d3231', text: '#e8fbf7', muted: '#8cbcb4', accent: '#ff8a3d' },
  diner: { bg: '#1a0a0e', head: '#1f0c11', panel: '#2b131a', text: '#fdeef0', muted: '#c99ca5', accent: '#ff4d6d' },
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

const cache = new Map(); // key -> png buffer (small; rooms are few)
function ogImage({ title, theme, hideBrand }) {
  const key = `${title}|${theme}|${hideBrand ? 1 : 0}`;
  if (cache.has(key)) return cache.get(key);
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
