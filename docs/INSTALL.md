# Install YTM Remote

Start with [the unified setup guide](unified-setup/README.md). Existing installations do not need to reinstall or change their relay URL, room token, extension directory, or publisher certificate.

| Setup | What you need | Updates |
|---|---|---|
| Basic | Your HTTPS relay + locally bundled Chrome extension | Manual extension code updates |
| OTA | Your HTTPS relay + OTA Chrome shell; local User Scripts approval | Trusted relay payload updates |
| Full | OTA plus signed Windows companion | OTA and independent signed component updates |

1. [Deploy your own HTTPS relay](../server/README.md). Set strong separate ACCESS_CODE and PC_CODE. Do not use a public demo as a relay.
2. [Install and configure your selected Chrome extension](../extension/README.md). Use the matching Basic ZIP or OTA folder; never overwrite the installed OTA path with Basic.
3. For Full, follow the [signed Windows installation guide](../companion/README.md). Verify the publisher certificate before trusting it; a new PC requires local setup and permission approval.
4. [Connect your phone](phone/README.md) using the relay URL and room token. Test playback and refresh the connection status.
5. Optional: [Neon persistence](neon/README.md), [calendar](calendar/README.md), [read-only file previews](pc-files-preview.md).
6. Review [update behavior](updates/README.md), [security](security/README.md), and [troubleshooting](troubleshooting/README.md).

## Verify the installation

- Basic: playback, search, queue, connection, and manual extension version.
- OTA: Basic features plus trusted relay OTA manifest and code version.
- Full: Windows status, PC audio, Chrome, signed update center; file preview only if enabled.
- Keep the old extension path and matching credentials. Never paste secrets into GitHub issues or the public demo.

## Existing PC

Use main for the same Render service. Do not rotate room tokens or change signing environments as part of a documentation or website update.
