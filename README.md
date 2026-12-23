# ClipNova

Premium social media link processor: "Your Favorite Videos, One Click Away."

## Honest capabilities (authorized methods only)
- **YouTube**: real title/channel/thumbnail via YouTube's official public oEmbed endpoint. No download button, because YouTube does not permit direct downloading through an authorized public API. Watch link provided.
- **Instagram / Facebook / Snapchat**: link detection + validation + clear limitation guidance. These platforms provide no authorized public download API for arbitrary links (Meta oEmbed needs app review/token and returns embeds, not files; Snapchat has none). No fake buttons, no login/DRM bypass.
- **Direct media files** (.mp4/.webm/.mov/.m4v/.mkv/.avi/.3gp/.mp3/.m4a/.ogg/.wav/.flac/.aac/.opus, plus extensionless links whose server returns a real `video/*` or `audio/*` content-type): the real download path for creator-provided files you own or have permission for. Server probes real format/size, then streams via a signed link that expires in 10 minutes, with Range/resume support (206/416), an editable filename (extension preserved), in-page progress with cancel (plain browser download over 200 MB), and a 500 MB cap. Extensionless links returning HTML or octet-stream are rejected, so arbitrary files cannot be fetched.

## Stack decision
The spec suggested Next.js/TypeScript/Tailwind. ClipNova instead uses the owner's proven deployable pattern: **zero-dependency Node.js (`node:http`) + separate public HTML/CSS/JS**, deployable free on Vercel without a credit card, no install step, fastest first load. No database/Redis is needed: no accounts, history is localStorage-only, download tokens are stateless HMAC.

## Run
```bash
npm start        # http://localhost:3000
npm test         # node:test suite
```
Optional env: `DOWNLOAD_TOKEN_SECRET` (set in Vercel; long random value), `PORT`. See `.env.example`.

## Security
Strict URL validation (http/https only, no credentials-in-URL, length cap), domain allowlist for platform detection, SSRF protection (private/loopback/link-local/CGNAT IP literal blocking + DNS resolution check + redirect re-validation, max 3 hops), content-type and 500 MB size checks, per-IP rate limiting, request timeouts, signed expiring download tokens, security headers (CSP, X-Frame-Options, nosniff), path-traversal-safe static serving, no command execution, no password/cookie collection.
Residual limit: DNS check-then-fetch has a theoretical TOCTOU/rebinding window; fully pinning resolved IPs would need a custom agent. Documented honestly.

## Structure
- `server.js` entry (also Vercel handler), `vercel.json`
- `lib/platform.js` detection/validation, `lib/security.js` SSRF/rate-limit/tokens, `lib/app.js` API + static
- `public/` index.html, styles.css, app.js, robots.txt, sitemap.xml
- `tests/clipnova.test.js`

## Before launch
Replace placeholder contact email `hello@example.com` in `public/index.html`, set `DOWNLOAD_TOKEN_SECRET` in Vercel, update sitemap/OG URLs to the real domain.
