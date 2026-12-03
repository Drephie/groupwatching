const $ = (s) => document.querySelector(s);

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const info = await chrome.runtime.sendMessage({ kind: 'popup-info', tabId: tab.id });

  $('#room').innerHTML = info.hasRoom
    ? 'Connected to a groupwatching room.' + (info.attachedUrl ? '<br>Watching: ' + escapeHtml(info.attachedUrl) : '')
    : '<span class="warn">No groupwatching room open. Open your groupwatching room tab first.</span>';

  $('#watch').onclick = async () => {
    const r = await chrome.runtime.sendMessage({ kind: 'popup-watch-tab', url: tab.url });
    $('#watch').textContent = r.ok ? 'Sent to room ✓' : 'No room open';
  };

  // Offer to trust the current site if it's a groupwatching server not yet trusted.
  let origin = null;
  try { origin = new URL(tab.url).origin; } catch {}
  if (origin && origin.startsWith('http') && !info.trust.includes(origin)) {
    const [{ result: is28 } = {}] = await chrome.scripting?.executeScript?.({ target: { tabId: tab.id }, func: () => !!document.querySelector('meta[name="groupwatching"]') }).catch(() => []) || [];
    if (is28) {
      $('#trustBox').hidden = false;
      $('#trustOrigin').textContent = origin;
      $('#trust').onclick = async () => { await chrome.runtime.sendMessage({ kind: 'popup-trust', origin }); $('#trust').textContent = 'Trusted ✓ — reload the groupwatching tab'; };
    }
  }
})();

function escapeHtml(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
