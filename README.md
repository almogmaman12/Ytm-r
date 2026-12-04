# YTM Remote

Self-hosted remote for YouTube Music, YouTube and Windows. Use a phone web app to control music, browse your library, see Google Calendar events and manage your PC. No Google sign-in is needed on the phone.

## Explore and install

- [Public website and demo (once Pages is enabled)](https://almogmaman12.github.io/Ytm-r/)
- [Installation decision guide](docs/INSTALL.md)
- [Contributing](CONTRIBUTING.md) · [Security reporting](SECURITY.md) · [Release history](https://github.com/almogmaman12/Ytm-r/releases)

## Downloads

[![Windows companion](https://img.shields.io/badge/Windows-Companion-0078D4?logo=windows&logoColor=white)](https://github.com/almogmaman12/Ytm-r/releases/tag/companion-channel)
[![Chrome extension](https://img.shields.io/badge/Chrome-Signed%20extension-4285F4?logo=googlechrome&logoColor=white)](https://github.com/almogmaman12/Ytm-r/releases/latest)
[![Installation guide](https://img.shields.io/badge/Setup-Installation%20guide-555555)](https://github.com/almogmaman12/Ytm-r/blob/main/companion/README.md)

| Windows companion | Chrome extension |
|---|---|
| [Download App Installer](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/YtmCompanion.appinstaller) | [Download signed extension ZIP](https://github.com/almogmaman12/Ytm-r/releases/latest/download/extension.zip) |
| [Publisher certificate (first install)](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/publisher.cer) | [Extension setup](https://github.com/almogmaman12/Ytm-r/blob/main/extension/README.md) |
| [Windows installation guide](https://github.com/almogmaman12/Ytm-r/blob/main/companion/README.md) | [Update guide](https://github.com/almogmaman12/Ytm-r/blob/main/docs/updates/README.md) |

**One project, three installation options.** Deploy `main` and use the same phone app and relay for every setup. The companion release channel is intentionally not marked Latest: Latest remains reserved for signed OTA extension updates.

| Setup | Install | Code updates |
|---|---|---|
| Basic | [Locally bundled extension](server/basic-extension/) (download ZIP from your deployed relay at `/downloads/basic-extension.zip`) | Manual, no User Scripts permission |
| OTA | [Signed extension](https://github.com/almogmaman12/Ytm-r/releases/latest), existing `extension/` folder | Automatic payload updates from your trusted relay |
| Full | Same OTA extension + optional [Windows companion](https://github.com/almogmaman12/Ytm-r/releases/tag/companion-channel) | OTA plus signed remote shell/companion updates |

All setups share the current phone interface, music features and optional calendar/Neon features. Windows-specific actions require an enabled companion. Optional browser tools still require separate local permission. Do not install Basic over an existing OTA extension or change the installed extension path.

The playback relay, Windows companion and remote Chrome tab controls support your own HTTPS relay. Configure the same URL, room token and PC code in Chrome and the companion. Remote tab management requires shell 2.4.6 and explicit opt-in for the saved relay. Never connect to a relay you do not control.

## Quick start

New phone users can open **First-time setup guide** on the relay's connection screen. The wizard walks through relay deployment, Chrome extension installation, optional signed Windows companion setup, and owner or guest pairing. Existing phones may open it from Settings → System Center without replacing saved credentials. The initial PC installation and security approvals are still performed by the new PC's owner.


1. Fork the repository and deploy the `main` branch's `server/` directory to your HTTPS WebSocket host. Set strong, separate `ACCESS_CODE` and `PC_CODE`. Follow [relay setup](server/README.md).
2. Choose Basic (extract the relay's Basic ZIP) or OTA/Full (load the existing `extension/` folder). Enable Allow User Scripts only for OTA/Full, set your local settings password, enter your relay and PC code, generate a room token and save. Follow [extension setup](extension/README.md).
3. Open YouTube Music on the PC. Open your relay on the phone and connect with the same token and phone access code. Install the web app if desired. Follow [phone setup](docs/phone/README.md).
4. Optionally configure [Neon](docs/neon/README.md), [calendar and notifications](docs/calendar/README.md) and the [Windows companion](companion/README.md). Download the [public publisher certificate](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/publisher.cer) into Downloads. First-time MSIX installation requires [trusting the verified publisher certificate](companion/README.md#1-install-the-signed-windows-package) on the PC.

```
Phone web app <---- HTTPS / WSS ----> Node relay <---- WSS ----> Chrome extension
                                          |
                                          +---- WSS ----> Windows companion (optional)
                                          |
                                          +---- HTTPS --> Neon database (optional)
```

## Documentation

| Guide | What it explains |
|---|---|
| [Relay server](server/README.md) | Render deployment, environment variables, local testing |
| [Chrome extension](extension/README.md) | Installation, permissions, settings, startup reload |
| [Phone web app](docs/phone/README.md) | Connection, playback, pairing and guest phones |
| [Windows companion](companion/README.md) | Signed MSIX installation, configuration, PC controls |
| [Update manager](docs/updates/README.md) | OTA vs extension vs companion updates, remote approvals, recovery |
| [Google Calendar & push](docs/calendar/README.md) | Calendar permissions, caching, reminders |
| [Neon database](docs/neon/README.md) | Persistence, retention and verification |
| [System Center](docs/system-center/README.md) | Diagnostics, telemetry and phone app updates |
| [Release maintainer](companion/release/README.md) | Signing keys, CI, MSIX and extension publishing |
| [Security](docs/security/README.md) | Trust model, credentials, repository protection |
| [Troubleshooting](docs/troubleshooting/README.md) | Connection, permissions, Chrome, updates and builds |

## What you can control

- Music: playback, queue, search, library, playlists, Quick Mix, radio, volume boost and sleep timer.
- Phone: installable PWA, appearance, paired phones, diagnostics and notifications.
- Calendar: optional read-only website sync, cached events, customizable calendar layouts and colors, upcoming-event preview and live-data reminders.
- Windows: uptime, memory, power, master volume, mute, output device, media controls, Chrome launch/close and ordinary tab management with explicit permissions.
- Updates: review signed extension updates and request a companion MSIX update from the owner phone. The two update managers are independent.

## Existing Full installations: switch your relay to main

In Render, edit the existing service's connected branch from `feature/windows-companion` to `main`. Keep the same service, URL, root directory `server`, build/start commands, environment variables, database and auto-deploy settings. No PC reinstallation, new permissions, certificate import, token rotation or new companion release is required. The phone will discover the new app build; the installed extension keeps its existing folder and relay address. Verify playback, Windows status and System Center after redeploying. Roll back by selecting the previous branch if needed.

The previous branches remain available for rollback until live deployment and signing verification. Release workflows now target `main`; repository administrators must authorize that exact branch in both existing signing environments and pass both non-publishing self-tests before archiving the older branches. Ordinary main commits do not publish signed updates.

## How updates differ

| Change | How it reaches your devices |
|---|---|
| Relay, web app or OTA payload | Deploy the server branch; phone/extension fetch the new code |
| Chrome extension shell | Reload the unpacked extension, or use the signed extension updater |
| Windows companion | Signed MSIX through the separate App Installer channel |

See the [update guide](docs/updates/README.md) for what can update while Chrome is open and what requires a restart. Source changes are not proof of a published package; check [GitHub Actions](https://github.com/almogmaman12/Ytm-r/actions) and the [companion channel](https://github.com/almogmaman12/Ytm-r/releases/tag/companion-channel).

## Security

Use your own trusted relay, strong access codes, protected GitHub and hosting accounts, and reviewed signed releases. OTA code runs on signed-in browser pages; its hashes do not protect against a compromised relay. Remote PC controls are owner-only and require local opt-in. Read [security](docs/security/README.md) before deployment.

## Repository layout

- `server/`: relay, phone PWA and OTA payloads (`public/ota/`).
- `extension/`: unpacked Chrome MV3 shell.
- `companion/`: Windows tray application and updater.
- `companion/release/`: release requests and signing/packaging scripts.
- `.github/workflows/`: build, test and signed release automation.

Run server tests with `cd server && npm install && npm test`. Windows build instructions are in the companion guide.

## License

Project-owned source and documentation are available under the [MIT License](LICENSE). Third-party dependencies and any upstream materials retain their own licenses. YouTube and Google names and trademarks are not licensed by this project.
