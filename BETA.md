# groupwatching: beta test checklist

Goal: groupwatching.xyz live, a few friends watching together, bugs written down.

## 1. Code on GitHub (10 min)

1. On github.com: **New repository** → name `groupwatching` → **Private** → do not add a README → Create.
2. In this folder:
   ```bash
   git remote add origin https://github.com/<your-user>/groupwatching.git
   git push -u origin main
   ```

## 2. Server online (15 min)

The server is one Node process that keeps rooms in memory. Any host that runs `npm start` and allows websockets works. Run **one** instance only (rooms are not shared between instances).

**Render (simplest):**
1. render.com → sign up with GitHub → **New → Web Service** → pick the `groupwatching` repo.
2. Runtime **Node**, Build command `npm install`, Start command `npm start`, Health check path `/healthz`.
3. Plan: **Free** to try. It sleeps after ~15 min without visitors; the first visit then waits ~1 min and open rooms are lost. For real evenings use **Starter** (about $7/month).
4. Optional env vars (Environment tab):
   - `OPENSUBTITLES_API_KEY`: subtitle search (free key at opensubtitles.com → API consumers).
   - `TURN_URL`, `TURN_USER`, `TURN_PASS`: video call relay (step 4).
5. Deploy. You get `https://groupwatching-xxxx.onrender.com`. Open it, check a room works.

## 3. Domain (10 min + DNS wait)

1. Buy `groupwatching.xyz` (Porkbun / Cloudflare / Namecheap).
2. Render → your service → **Settings → Custom Domains** → add `groupwatching.xyz` and `www.groupwatching.xyz`.
3. At the registrar, add the DNS records Render shows (usually `A` for the root, `CNAME` for www).
4. Wait until Render shows the certificate as issued (minutes to a few hours). HTTPS is automatic.

## 4. Video calls across networks

Sync, chat and subtitles always work. Calls connect directly between browsers: fine on most home Wi-Fi, often fails on mobile data or office networks.

1. Get a TURN relay: e.g. metered.ca "Open Relay" (free tier) or Cloudflare Calls TURN.
2. Put its URL, user and password in `TURN_URL` / `TURN_USER` / `TURN_PASS` on the host. Several URLs: comma-separated.
3. Test: one person on mobile data, one on Wi-Fi, both cameras on.

## 5. The extension (Netflix, Disney+, Prime)

Only needed for DRM sites. Not on the Chrome Web Store yet.

1. Zip the `extension` folder and send it to testers.
2. Each tester: unzip → `chrome://extensions` → Developer mode → **Load unpacked** → pick the folder.
3. It already trusts `https://groupwatching.xyz`. Each tester needs their own account on the streaming site.
4. Later: Chrome Web Store (one-time $5 developer fee, review takes days).

## 6. Run the beta

1. Start with 3–5 people you can message directly.
2. Test plan for each evening:
   - [ ] Join from a link (desktop + phone)
   - [ ] YouTube video: play, pause, seek from different people
   - [ ] One person on slow internet: everyone pauses while they buffer
   - [ ] Subtitles: drop an .srt, check timing ±
   - [ ] Call: camera + mic on, someone on mobile data
   - [ ] Netflix through the extension (if testers have it)
   - [ ] Fullscreen layout, chat detach, moving cameras
3. Collect bugs in one place (a shared note, or GitHub Issues). For each: what you did, what happened, browser + device.

## Known limits

- Rooms, names and themes live in memory: a server restart or redeploy clears them (open pages reconnect by themselves).
- Anyone with a room link can join it. No accounts, no passwords.
- Calls are a mesh: every person sends video to every other person. Fine up to ~5 people with cameras on.
