# Repository presentation settings

The GitHub repository administrator sets the About metadata and social preview. These settings do not affect the relay, installations, or signing keys.

## About

Description: Self-hosted remote control for YouTube Music, YouTube and Windows, with an installable mobile web app, calendar integration and OTA updates.

Website: https://almogmaman12.github.io/Ytm-r/

Topics: youtube-music, remote-control, self-hosted, pwa, chrome-extension, windows, calendar, websocket, ota-updates, msix, nodejs, neon

On the repository home page select the gear next to About, enter the description, website and topics, and save.

## Social preview

Download the generated [1280 × 640 social card](https://almogmaman12.github.io/Ytm-r/social-preview.png) after the compatibility workflow deploys. It uses actual Chromium demo screenshots, not generated mockups. In repository Settings → General → Social preview → Edit, upload that PNG. GitHub keeps its own uploaded copy, so repeat when you want the social card refreshed. README image URLs follow the automatically rebuilt site without manual uploads.

## Community

In Settings → General → Features, enable Discussions (questions and ideas) and Projects if wanted. Create a project named YTM Remote Roadmap with Todo, In progress, and Done columns. The repository already provides [ROADMAP.md](../ROADMAP.md) and issue forms; these do not depend on enabling the optional GitHub features. Do not create extra development branches.

## Security and maintenance

The Compatibility gate is the existing strict required status check. CodeQL Default Setup is already enabled and must not be duplicated by an advanced workflow. Review its findings and the separate SBOM workflow before changing required checks. Do not grant workflow or bot bypass permissions. Enable private vulnerability reporting and Dependabot alerts/security updates if not yet enabled. Keep existing signing environments and release channels unchanged.
