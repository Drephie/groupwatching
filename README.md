# groupwatching — watch party (web tab only)

Run: `npm install && npm start` → http://localhost:2828

- Paste a YouTube link, a direct .mp4/.webm URL, or an .m3u8 (HLS) stream URL, then press Load.
- Links from known legal platforms (YouTube, archive.org, Netflix, Disney+, Prime, ...) load right away. Any other link asks the person once to confirm they have the right to stream it (`public/sources.js`), and is checked against the blocklist.
- Play / pause / seek sync for everyone. If anyone buffers, everyone else pauses until they catch up.
- Chat, video/mic call (WebRTC mesh, STUN only).
- Windowed layout: drag the dividers to resize chat and call panels.
- Fullscreen (⛶ or `f`): video fills the screen; chat and call become floating windows (drag header, resize from corner, hide with –).

## Extension (Netflix, Disney+, Prime, Max, Hulu, Crunchyroll, any site with a video)

DRM streams can't be redirected, so the extension syncs each person's own tab instead.

Install (Chrome / Edge / Brave / Arc): `chrome://extensions` → Developer mode → Load unpacked → pick `groupwatching/extension`. Reload the groupwatching tab.

Use:
- Paste the episode link in groupwatching (Auto mode sends known streaming sites to the extension), or
- On the video page, click the groupwatching extension icon → "Watch this tab together".
- Each person's extension opens that link in their own tab (they need their own login). Play/pause/seek from groupwatching or from the site's own controls; both sync. Buffering in anyone's tab pauses the room.
- Only trusted groupwatching servers can control the extension (default: localhost:2828). On another server, use the popup's "Trust this site".

Limits right now:
- Netflix uses its internal player API for seeking (setting the time directly crashes it). Not yet tested on real Netflix/Disney+/Prime accounts.
- Friends outside your network need HTTPS (camera/mic require it), e.g. a tunnel, and a TURN server for strict NATs.
