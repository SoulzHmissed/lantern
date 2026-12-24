# Lantern — download page

Free Android download page for Lantern 1.0.0.

- `index.html` — landing page (plain HTML/CSS, no build step, no external requests)
- `Lantern-1.0.0.apk` — signed release APK (2,512,389 bytes)
- `assets/` — app icon and logo images
- `.nojekyll` — tells GitHub Pages to serve files as-is

## APK checksum

```
SHA-256  B95A8E710E79E8FBECBC84B4437F5FCCBF0E4841935726389E7B71A17792A7A4
```

## Publish for free with GitHub Pages

1. Create a new **public** GitHub repository (for example `lantern`).
2. On the empty repo page choose **uploading an existing file**, then drag in **everything inside this `publish` folder** (`index.html`, `Lantern-1.0.0.apk`, `.nojekyll`, and the `assets` folder). Commit.
3. Open **Settings → Pages**. Under **Build and deployment** pick **Deploy from a branch**, branch **main**, folder **/ (root)**, and Save.
4. Wait 1–2 minutes. Your site is live at `https://<your-username>.github.io/<repo>/` and the download button points at `Lantern-1.0.0.apk` on the same site.

No secrets belong in this folder: it contains only the signed APK and the public download page, not the Android source or signing keystore.

## Updating to a new version later

1. Replace the APK with the new build (keep the old file name pattern or update the link in `index.html`).
2. Update the version, size and SHA-256 in `index.html` (two download links + the details box + the FAQ if needed).
3. Commit the changes; GitHub Pages redeploys automatically.
