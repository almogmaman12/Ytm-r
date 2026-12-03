# Unified YTM Remote

- `main`: shared server and phone, OTA extension source and optional Windows companion.
- `extension/`: existing OTA extension. Keep this path and signed release channel unchanged.
- `server/basic-extension/`: generated local-only Basic package. Download from the same relay at `/downloads/basic-extension.zip`.
- `scripts/build-basic.js`: deterministic generation from the shared extension and payload. Run `node scripts/build-basic.js` after changes to those inputs; CI verifies generated files with `--check`.

## Migration for existing Full setup

1. Confirm main CI is green.
2. Change only the branch on the existing Render service to main; do not create a new service. Preserve service URL, root directory, commands, ACCESS_CODE, PC_CODE, database and other environment variables.
3. Wait for deployment, then check /healthz, playback, Chrome helper, native status and System Center. Existing phone/PC clients reconnect automatically. The usual phone update banner may appear.
4. Roll back the deployment branch to feature/windows-companion if necessary. Do not rotate credentials or reinstall the extension.

The earlier branches are intentionally retained until live verification. Signed release workflows now target `main`; complete both existing environment branch-rule changes and signing self-tests before archiving. No PC-side change is required for the branch migration itself.

## New installations

Basic packages include executable scripts locally, without downloading any from the relay. OTA and Full use the same signed OTA extension. Full adds the optional companion. The setup wizard guides each option. Basic is a separate extension and must not be installed alongside OTA with the same room token or placed in the companion's managed folder.
