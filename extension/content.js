// Isolated-world relay. Runs in every frame. Two roles:
//  - on a groupwatching room page: forwards page <-> background messages ("bridge")
//  - on any other page: forwards background <-> agent.js (MAIN world, controls the <video>)
(() => {
  const send = (m, cb) => {
    try { chrome.runtime.sendMessage(m, cb); } catch { /* extension reloaded; ignore */ }
  };

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data !== 'object') return;
    const d = e.data;
    if (d.__28 === 'to-ext') {
      send({ kind: 'room', msg: d.msg });
    } else if (d.__28agent === 'loaded') {
      // agent.js is ready; ask whether this tab is the one the room is watching
      send({ kind: 'hello-frame' }, (r) => {
        if (chrome.runtime.lastError) return;
        if (r?.armed) window.postMessage({ __28agent: 'cmd', cmd: { action: 'arm' } }, '*');
      });
    } else if (d.__28agent && d.__28agent !== 'cmd') {
      send({ kind: 'agent', type: d.__28agent, data: d });
    }
  });

  chrome.runtime.onMessage.addListener((m) => {
    if (m.kind === 'to-room') window.postMessage({ __28: 'from-ext', msg: m.msg }, '*');
    else if (m.kind === 'cmd') window.postMessage({ __28agent: 'cmd', cmd: m.cmd }, '*');
  });
})();
