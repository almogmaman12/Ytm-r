<div align="center">
  <img src="server/public/icon.svg" width="88" alt="YTM Remote icon">
  <h1>YTM Remote</h1>
  <p><strong>Your music. Your PC. Your control.</strong></p>
  <p>Self-hosted remote control for YouTube Music, YouTube and Windows, with an installable mobile web app.</p>
  <p>
    <a href="https://almogmaman12.github.io/Ytm-r/">Website</a> ·
    <a href="https://almogmaman12.github.io/Ytm-r/demo.html">Live demo</a> ·
    <a href="#downloads">Downloads</a> ·
    <a href="docs/INSTALL.md">Installation</a> ·
    <a href="README.he.md">עברית</a>
  </p>
  <p>
    <a href="https://github.com/almogmaman12/Ytm-r/actions/workflows/installation-compatibility.yml"><img alt="Installation compatibility" src="https://github.com/almogmaman12/Ytm-r/actions/workflows/installation-compatibility.yml/badge.svg?branch=main"></a>
    <a href="https://github.com/almogmaman12/Ytm-r/security/code-scanning"><img alt="CodeQL default setup" src="https://img.shields.io/badge/CodeQL-default%20setup-526cc0"></a>
    <a href="https://github.com/almogmaman12/Ytm-r/actions/workflows/sbom.yml"><img alt="Software bill of materials" src="https://github.com/almogmaman12/Ytm-r/actions/workflows/sbom.yml/badge.svg?branch=main"></a>
    <a href="https://github.com/almogmaman12/Ytm-r/releases/latest"><img alt="Latest extension release" src="https://img.shields.io/endpoint?url=https%3A%2F%2Falmogmaman12.github.io%2FYtm-r%2Fbadges%2Fextension.json"></a>
    <a href="https://github.com/almogmaman12/Ytm-r/releases/tag/companion-channel"><img alt="Active Windows channel" src="https://img.shields.io/endpoint?url=https%3A%2F%2Falmogmaman12.github.io%2FYtm-r%2Fbadges%2Fcompanion.json"></a>
    <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-7464b6"></a>
  </p>
  <a href="https://almogmaman12.github.io/Ytm-r/demo.html"><img alt="YTM Remote interactive app preview" width="850" src="https://almogmaman12.github.io/Ytm-r/social-preview.png"></a>
  <p><sub>Actual production phone interface, captured automatically in Chromium with fictional data. No private PC or generated interface mockups.</sub></p>
</div>

## Explore the app

<table>
<tr>
  <th>Music player</th><th>Search</th><th>PC dashboard</th>
</tr>
<tr>
  <td><img width="245" alt="Music player" src="https://almogmaman12.github.io/Ytm-r/screenshots/playing.png"></td>
  <td><img width="245" alt="Search results" src="https://almogmaman12.github.io/Ytm-r/screenshots/search.png"></td>
  <td><img width="245" alt="Windows PC dashboard" src="https://almogmaman12.github.io/Ytm-r/screenshots/pc.png"></td>
</tr>
<tr>
  <th>Calendar</th><th>Listening insights</th><th>File viewer</th>
</tr>
<tr>
  <td><img width="245" alt="Calendar" src="https://almogmaman12.github.io/Ytm-r/screenshots/calendar.png"></td>
  <td><img width="245" alt="Listening insights" src="https://almogmaman12.github.io/Ytm-r/screenshots/listening.png"></td>
  <td><img width="245" alt="Sample document preview" src="https://almogmaman12.github.io/Ytm-r/screenshots/document.png"></td>
</tr>
</table>

<details>
<summary>Watch the animated interface walkthrough</summary>
<p><img width="320" alt="Actual demo screen captures showing playback, search, library and PC tools" src="https://almogmaman12.github.io/Ytm-r/walkthrough.gif"></p>
<p>The walkthrough uses real captures from the interactive demo, not recordings of a private computer. <a href="https://almogmaman12.github.io/Ytm-r/demo.html">Try it yourself.</a></p>
</details>

## Highlights

| Music and phone | PC and productivity |
|---|---|
| Playback, search, library, playlists, radio and queue | Windows volume, output selection and media controls |
| Expandable mini player, sleep timer and volume boost | Launch Chrome, including minimized; optional tab tools |
| Personalized dashboard, Hebrew/English and installable PWA | Google Calendar agenda, cached events and optional reminders |
| Optional listening insights and paired phone profiles | Read-only file previews, persistent favorites and live Word previews when supported |
| Connection recovery, diagnostics and phone app updates | Independent signed shell and Windows companion update review |

No Google sign-in is needed on the phone. The Chrome session on your PC supplies playback and any locally approved calendar access.

## Choose your installation

All three options use the same relay and phone interface.

| Feature | Basic | OTA | Full |
|---|:---:|:---:|:---:|
| Music control and phone PWA | Yes | Yes | Yes |
| Optional Calendar, Neon, listening insights | Yes | Yes | Yes |
| Optional browser/tab tools with local permissions | Yes | Yes | Yes |
| Bundled local playback scripts | Yes | No | No |
| Trusted relay OTA payload updates | No | Yes | Yes |
| Allow User Scripts required | No | Yes | Yes |
| Windows companion and PC audio controls | No | No | Yes |
| Read-only PC files and live Word previews | No | No | Yes |
| Owner-phone signed shell/MSIX update management | No | No | Yes |

Windows features require the companion, supported Windows/Office configuration where applicable, and the relevant local permissions. Do not install Basic over an existing OTA extension or change the managed extension directory. See the [installation decision guide](docs/INSTALL.md).

## Downloads

| Component | Download or setup | Documentation |
|---|---|---|
| Basic extension | ZIP from your own deployed relay at <code>/downloads/basic-extension.zip</code> | [Basic setup](extension/README.md) |
| Signed OTA extension | [Download latest signed ZIP](https://github.com/almogmaman12/Ytm-r/releases/latest/download/extension.zip) | [Extension setup](extension/README.md) |
| Windows companion | [App Installer channel](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/YtmCompanion.appinstaller) | [Windows setup](companion/README.md) |
| Publisher certificate | [Public certificate](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/publisher.cer) (first install only) | [Trust and installation](companion/README.md) |

[Published versions and download statistics](https://almogmaman12.github.io/Ytm-r/releases.html) · [All GitHub releases](https://github.com/almogmaman12/Ytm-r/releases) · [What's new](CHANGELOG.md)

**Important:** GitHub Latest is reserved for the signed extension. The Windows companion uses its own persistent channel. A source commit or a successful test build does not publish either signed package.

## Quick start

1. Deploy the [relay](server/README.md) from the main branch, with root directory **server**, on an HTTPS WebSocket host you control. Configure strong separate ACCESS_CODE and PC_CODE values.
2. Select [Basic or OTA](extension/README.md). Keep the installed extension directory fixed; grant Allow User Scripts only for OTA/Full. Set a local settings password, relay address, PC code and room token.
3. Open YouTube Music on Chrome. On the phone open your relay URL, enter the matching token and phone access code, and optionally install the PWA. Use the built-in first-time setup guide if needed.
4. For Full, install the [signed Windows companion](companion/README.md) and verify the publisher certificate before first-time trust. Enable only the Windows permissions you need.
5. Optionally configure [Neon](docs/neon/README.md) and [Calendar](docs/calendar/README.md).

Existing installations on main do not need to reinstall. Keep the existing relay URL, token, codes, database, extension directory and publisher certificate. [Migrating older deployments](docs/unified-setup/README.md).

## Architecture

<div align="center">
  <img width="840" src="docs/assets/architecture.svg" alt="Phone PWA connects to Node relay over HTTPS and WebSocket; relay connects to Chrome extension, optional Windows companion and optional Neon database.">
</div>

The relay authenticates connections and routes commands; the extension acts in the browser, and the optional companion handles locally authorized Windows controls. Neon is optional for supported persistence. Read the [trust model](docs/security/README.md) before deploying.

## Documentation

| Getting started | Advanced |
|---|---|
| [Installation decision guide](docs/INSTALL.md) | [Update manager](docs/updates/README.md) |
| [Relay setup](server/README.md) | [Calendar and push](docs/calendar/README.md) |
| [Chrome extension](extension/README.md) | [Neon database](docs/neon/README.md) |
| [Phone web app](docs/phone/README.md) | [System Center](docs/system-center/README.md) |
| [Windows companion](companion/README.md) | [PC file viewer](docs/pc-files-preview.md) |
| [FAQ](docs/FAQ.md) | [Troubleshooting](docs/troubleshooting/README.md) |
| [Roadmap](ROADMAP.md) | [Release maintenance](docs/maintainer-public-release.md) |

## Updates and security

| Component | Update path |
|---|---|
| Relay, PWA, OTA payload | Deploy main to your existing relay; OTA/PWA retrieve the updated code |
| Chrome shell | Reload the unpacked extension or approve an independently signed shell update |
| Windows companion | Signed MSIX via its App Installer channel |

Use a trusted relay, strong codes, protected accounts and verified publisher keys. OTA hashes do not defend against a compromised relay. File previews are owner-only, read-only and subject to local permissions; unsaved Word content must only be viewed with the knowledge and permission of people whose documents are open. Do not publish tokens, codes, private files or diagnostics containing personal information.

[Security policy](SECURITY.md) · [Trust model](docs/security/README.md) · [Code scanning](https://github.com/almogmaman12/Ytm-r/security/code-scanning) · [Supply-chain reports](https://github.com/almogmaman12/Ytm-r/actions/workflows/sbom.yml)

## Development

The single main branch includes all installation modes. The compatibility gate runs Basic/OTA contract checks, relay integration, Chromium phone/demo checks and Windows companion tests. Public website screenshots and previews are generated from that same app build. CI test packages are never distributed as signed releases.

| Directory | Purpose |
|---|---|
| server/ | Relay, phone app, Basic bundle and OTA payload |
| extension/ | OTA Chrome MV3 shell |
| companion/ | Windows application, updater, release and test scripts |
| website/ | Public site, isolated demo and screenshot generation |
| docs/ | Installation, features and troubleshooting |
| .github/workflows/ | Compatibility, security, build and release automation |

Run <code>node scripts/build-basic.js --check</code>, then <code>npm ci --prefix server</code> and <code>npm test --prefix server</code>. See [Contributing](CONTRIBUTING.md), [the roadmap](ROADMAP.md) and [GitHub issues](https://github.com/almogmaman12/Ytm-r/issues).

## License

Project-owned source and documentation are available under the [MIT License](LICENSE). Third-party dependencies retain their own licenses. This project is not affiliated with Google or YouTube.
