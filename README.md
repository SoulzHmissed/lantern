# Lantern — download page + iPhone web app

Public GitHub Pages site for Lantern 1.0.0: the free Android APK, the Android landing page, the iPhone install guide and the installable iPhone web app (PWA). Plain HTML/CSS/JS, no build step and no external requests.

- `index.html` — landing page with Android APK download and iPhone install section
- `install-iphone.html` — step-by-step iPhone/iPad install guide (Safari **Share → Add to Home Screen**) and troubleshooting
- `iphone/` — the installable iPhone web app, copied verbatim from `../web/` (served over HTTPS so Safari can install it and the service worker can cache the app shell)
- `Lantern-1.0.0.apk` — signed release APK (2,512,389 bytes)
- `assets/`, `logo.png`, `logo-dark.png`, `icon-512.png` — page icons and logos
- `.nojekyll` — tells GitHub Pages to serve files as-is

## APK checksum

```
SHA-256  B95A8E710E79E8FBECBC84B4437F5FCCBF0E4841935726389E7B71A17792A7A4
```

## Publish for free with GitHub Pages

1. Create a new **public** GitHub repository (for example `lantern`).
2. On the empty repo page choose **uploading an existing file**, then drag in **everything inside this `publish` folder** (`index.html`, `install-iphone.html`, `iphone/`, `Lantern-1.0.0.apk`, `.nojekyll`, the image assets and the `assets` folder). Commit.
3. Open **Settings → Pages**. Under **Build and deployment** pick **Deploy from a branch**, branch **main**, folder **/ (root)**, and Save.
4. Wait 1–2 minutes. The site is live at `https://<your-username>.github.io/<repo>/`, the APK download points at `Lantern-1.0.0.apk` on the same site, the guide is at `https://<your-username>.github.io/<repo>/install-iphone.html`, and the web app is at `https://<your-username>.github.io/<repo>/iphone/`.

No secrets belong in this folder: it contains only the signed APK, public pages and the public web app shell, not the Android source, Supabase service keys or signing keystore. The publishable Supabase key in `iphone/config.js` is safe to ship; row-level security protects all data.

## iPhone web app (PWA) notes

- The PWA is Online-chat-only. Local Wi-Fi discovery, voice calls and the local notice board stay in the Android app because phone browsers cannot scan nearby Wi-Fi devices.
- HTTPS is required for installation and service-worker caching. GitHub Pages provides it automatically.
- The service worker (`iphone/sw.js`) caches only the app shell (`index.html`, CSS/JS, manifest and icons). Chat data, messages and official updates are never cached. Updates are pulled from Supabase when the Updates sheet opens or is refreshed.
- Theme choice is stored on the device (`lantern.theme`): System, Light or Dark, and can be changed in Settings.
- Account data is shared with the Android app because both use the same Supabase project and login.

## Updating the web app later

1. Edit files in `../web/`.
2. If any shell file or icon changed, bump `CACHE` in `web/sw.js` (for example `lantern-shell-v6`) so installed phones pick up the new version.
3. Copy all files from `../web/` into `publish/iphone/` (same flat layout; no extra subfolders).
4. Check `node --check` on the JS files and load `publish/iphone/` locally to confirm there are no console errors.
5. Commit the changed files in `publish/iphone/`. GitHub Pages redeploys automatically.

## Updating the Android APK later

1. Replace the APK with the new build (keep the old file name pattern or update the link in `index.html`).
2. Update the version, size and SHA-256 in `index.html` (two download links + the details box + the FAQ if needed) and in `install-iphone.html` where the Android details appear.
3. Commit the changes; GitHub Pages redeploys automatically.
