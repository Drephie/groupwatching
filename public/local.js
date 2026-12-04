// Own copy: everyone in the room plays the same video file from their own computer. Nothing is uploaded:
// the room only shares the file's name, size and length. The browser plays the picture (and the sound when it can).
// Sound the browser can't play (Dolby AC-3/E-AC-3, DTS, TrueHD) or a second audio track is decoded here, a little
// ahead of the playhead, into Opus that a hidden <audio> plays in step with the picture (Mediabunny, from the CDN).
window.GW_LOCAL = (() => {
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const V = '1.66.5';
  // the import map in index.html points "mediabunny" at the CDN, so the codec add-ons share the same copy
  let mbP = null;
  const lib = () => (mbP ||= import('mediabunny').catch((e) => { mbP = null; throw e; }));
  const EXTRA = { ac3: 'ac3', eac3: 'ac3', dts: 'dts', truehd: 'truehd' };
  const extP = {};
  async function needCodec(codec) {
    const pkg = EXTRA[codec];
    if (!pkg) return;
    extP[pkg] ||= import(`${CDN}@mediabunny/${pkg}@${V}/dist/bundles/mediabunny-${pkg}.min.mjs`).then((m) => {
      const reg = Object.entries(m).find(([k]) => /^register.*Decoder$/.test(k));
      reg?.[1]();
    });
    await extP[pkg];
  }
  // what Chrome, Edge and Firefox play inside a <video> on their own
  const NATIVE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
  const VIDEO_EXT = /\.(mp4|m4v|mkv|webm|mov|avi|ogv|ts|m2ts|mts|wmv|flv|3gp)$/i;

  const LANG = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
  const langName = (c) => { if (!c || c === 'und') return ''; try { return LANG?.of(c) || c; } catch { return c; } };
  const CODEC_NAME = { aac: 'AAC', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD' };
  const chName = (n) => ({ 1: 'mono', 2: 'stereo', 6: '5.1', 8: '7.1' })[n] || (n ? n + ' ch' : '');

  // Reads only the file's header: length, tracks, codecs.
  async function probe(file) {
    const MB = await lib();
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    try {
      const duration = await input.computeDuration().catch(() => 0);
      const video = await input.getPrimaryVideoTrack().catch(() => null);
      const tracks = await input.getAudioTracks().catch(() => []);
      const audio = tracks.map((t, i) => ({
        number: t.number,
        codec: t.codec,
        native: NATIVE_AUDIO.has(t.codec),
        label: [t.name, langName(t.languageCode), CODEC_NAME[t.codec] || t.codec || '?', chName(t.numberOfChannels)].filter(Boolean).join(' · ') || `Track ${i + 1}`,
      }));
      return { duration, video: video ? { codec: video.codec } : null, audio };
    } finally { input.dispose?.(); }
  }

  // Decodes one audio track of `file` into Opus for `el` (an <audio>), from time t onward, staying ~90 s ahead.
  // clock(): the picture's current time, which the sound follows
  class AudioBridge {
    constructor(file, track, el, clock) { this.file = file; this.track = track; this.el = el; this.clock = clock; this.gen = 0; this.ms = null; this.sb = null; this.conv = null; this.failed = null; this.from = 0; }
    async open() {
      if (this.sb) return;
      this.ms = new MediaSource();
      this.el.src = URL.createObjectURL(this.ms);
      await new Promise((r) => this.ms.addEventListener('sourceopen', r, { once: true }));
      this.sb = this.ms.addSourceBuffer('audio/mp4; codecs="opus"');
      this.sb.mode = 'segments';
    }
    idle() { return this.sb.updating ? new Promise((r) => this.sb.addEventListener('updateend', r, { once: true })) : null; }
    async op(fn) { while (this.sb.updating) await this.idle(); fn(); await this.idle(); }
    // Is sound ready at time t (at least 1 s of it, or up to the end)?
    ready(t) {
      if (this.failed) return true; // don't hold the room forever over the sound
      const b = this.sb?.buffered;
      if (!b) return false;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.05 && (b.end(i) >= t + 1 || this.done)) return true;
      return false;
    }
    end() { const b = this.sb?.buffered; return b?.length ? b.end(b.length - 1) : this.from; }
    has(t) { const b = this.sb?.buffered; if (!b) return false; for (let i = 0; i < b.length; i++) if (b.start(i) <= t && b.end(i) > t + 0.3) return true; return false; }
    async start(t) {
      const gen = ++this.gen;
      this.done = false;
      try { await this.conv?.cancel(); } catch {}
      this.conv = null;
      const MB = await lib();
      await needCodec(this.track.codec);
      await this.open();
      if (gen !== this.gen) return;
      await this.op(() => this.sb.abort());
      if (this.sb.buffered.length) await this.op(() => this.sb.remove(0, Infinity));
      const from = this.from = Math.max(0, t - 0.25);
      this.sb.timestampOffset = from;
      const self = this;
      const ws = new WritableStream({
        async write(ch) {
          if (gen !== self.gen) throw new Error('stale');
          // stay ~90 s ahead of the playhead, drop what is long past (keeps memory tiny)
          for (;;) {
            if (gen !== self.gen) throw new Error('stale');
            const b = self.sb.buffered, now = self.clock();
            const end = b.length ? b.end(b.length - 1) : 0;
            if (end - now < 90) break;
            await new Promise((r) => setTimeout(r, 500));
          }
          const b = self.sb.buffered, now = self.clock();
          if (b.length && now - b.start(0) > 60) await self.op(() => self.sb.remove(0, now - 30));
          await self.op(() => self.sb.appendBuffer(ch.data));
        },
      });
      const input = new MB.Input({ source: new MB.BlobSource(this.file), formats: MB.ALL_FORMATS });
      const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 }), target: new MB.StreamTarget(ws) });
      const conv = await MB.Conversion.init({
        input, output, showWarnings: false,
        video: { discard: true },
        audio: (tr) => (tr.number === this.track.number ? { codec: 'opus', numberOfChannels: 2, sampleRate: 48000, bitrate: 160000, forceTranscode: true } : { discard: true }),
        trim: { start: from },
      });
      if (gen !== this.gen) { input.dispose?.(); return; }
      if (!conv.isValid) { this.failed = 'This file’s sound can’t be decoded here'; input.dispose?.(); throw new Error(this.failed); }
      this.conv = conv;
      conv.execute().then(() => { if (gen === this.gen) this.done = true; }).catch((e) => {
        if (gen === this.gen && !/stale|cancel/i.test(String(e?.message || e))) { this.failed = String(e?.message || e); console.warn('sound', e); }
      }).finally(() => input.dispose?.());
    }
    stop() {
      this.gen++;
      this.conv?.cancel().catch(() => {});
      this.conv = null;
      try { if (this.ms?.readyState === 'open') this.ms.endOfStream(); } catch {}
      this.el.pause();
      this.el.removeAttribute('src'); this.el.load();
      this.sb = null; this.ms = null;
    }
  }

  // Remembered files (Chrome): a refresh or rejoin reopens the same file with one click, no file picker.
  const DB = 'gw-local', STORE = 'handles';
  const db = () => new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function idb(mode, fn) { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction(STORE, mode); const q = fn(tx.objectStore(STORE)); tx.oncomplete = () => res(q?.result); tx.onerror = () => rej(tx.error); }); }
  const keyOf = (name, size) => size + ':' + name;
  async function remember(handle, file) {
    try {
      await idb('readwrite', (s) => s.put({ handle, at: Date.now() }, keyOf(file.name, file.size)));
      // keep the last 20
      const all = await idb('readonly', (s) => s.getAllKeys());
      if (all.length > 20) {
        const vals = await Promise.all(all.map((k) => idb('readonly', (s) => s.get(k)).then((v) => [k, v?.at || 0])));
        vals.sort((a, b) => a[1] - b[1]);
        for (const [k] of vals.slice(0, all.length - 20)) await idb('readwrite', (s) => s.delete(k));
      }
    } catch {}
  }
  async function recall(name, size) { try { return (await idb('readonly', (s) => s.get(keyOf(name, size))))?.handle || null; } catch { return null; } }

  // Pick a video file (File System Access API where there is one, so it can be remembered).
  async function pick() {
    if (window.showOpenFilePicker) {
      try {
        const [h] = await showOpenFilePicker({ id: 'gw-video', types: [{ description: 'Video', accept: { 'video/*': ['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.avi', '.ts', '.m2ts', '.ogv'] } }], excludeAcceptAllOption: false });
        const file = await h.getFile();
        remember(h, file);
        return file;
      } catch (e) { if (e.name === 'AbortError') return null; }
    }
    return new Promise((res) => {
      const i = document.createElement('input');
      i.type = 'file'; i.accept = 'video/*,.mkv,.avi,.ts,.m2ts';
      i.onchange = () => res(i.files[0] || null);
      i.oncancel = () => res(null);
      i.click();
    });
  }
  // From a drop: keep the handle too when the browser gives one.
  async function fromDrop(item) {
    const file = item.getAsFile();
    try { const h = await item.getAsFileSystemHandle?.(); if (h?.kind === 'file') remember(h, file); } catch {}
    return file;
  }

  const isVideo = (file) => !!file && (VIDEO_EXT.test(file.name) || /^video\//.test(file.type));
  const sizeLabel = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB');
  return { probe, AudioBridge, pick, fromDrop, recall, remember, isVideo, sizeLabel, lib };
})();
