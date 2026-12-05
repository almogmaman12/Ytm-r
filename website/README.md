# Public website and demo

The website is built from main. Run node website/build.cjs site-dist from the repository root. The demo includes the **actual assembled production phone markup, CSS and JavaScript**, with an isolated in-memory mock WebSocket and fictional records. No real playback, credentials, data, or signed releases are used. The demo has a restrictive CSP and is embedded in an opaque-origin sandbox; service-worker registration and external links are disabled. Demo code is never delivered by the production relay.

CI captures the real rendered demo at a phone viewport. Screenshots are examples, not claims about the user's private PC. Never add generated UI mockups, private album art, tokens, files, or live calendar data to this site. The preview deliberately uses abstract, locally created demo album art.

Enable GitHub Pages using GitHub Actions in Settings → Pages. The site is not the user's relay. Website publication must not use the signed extension or companion environments.

## Repository presentation

The compatibility workflow creates real PNG screenshots, a 1280 × 640 social card, and a short animated GIF from the actual interaction sequence. The GIF encoder uses Chromium canvas pixels and Node.js; no external media encoder is required. README image URLs point to Pages so they are refreshed by successful deployments without committing screenshots or creating a branch. The GitHub About social image must be uploaded separately by an administrator. Site release statistics use GitHub's public release API, exclude verification-file downloads, and distinguish the active App Installer descriptor from the newest available MSIX asset. Weekly successful deployments refresh the metadata. The generated website is never a live user relay.
