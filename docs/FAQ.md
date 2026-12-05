# Frequently asked questions

## Do I need an account or a paid subscription?

No Google sign-in is required on the phone. You use your existing Chrome music session. Hosting, database and provider limits apply; the project does not require a paid subscription itself. You must operate a trusted relay.

## Can I test without installing anything?

Yes. Open the [interactive demo](https://almogmaman12.github.io/Ytm-r/demo.html). It runs the actual phone interface with simulated music, PC, calendar and file responses. No real computer or credentials are used. It does not play real music.

## Which setup should I choose?

Basic for locally bundled scripts and manual code updates, OTA for automatic trusted relay payload updates, Full if you also want Windows controls and signed remote update management. See the [installation guide](INSTALL.md).

## Must I reinstall after a website or relay update?

No. Existing main deployments keep their service URL, extension folder, token, codes, database and certificate. Source-only changes are not signed shell or MSIX releases.

## Why is the companion not GitHub Latest?

Latest is reserved for the signed extension archive because the extension updater relies on it. The Windows App Installer has a separate companion-channel release. See [updates](updates/README.md).

## Can I use a free host?

The relay supports a self-controlled HTTPS WebSocket deployment; free services may sleep or limit usage. See [relay setup](../server/README.md). Do not use the public demo as a relay.

## Does the phone save PC files or edit them?

The production file reader is read-only and owner-only. Previews are temporary; favorites are bookmark metadata saved on the companion. Word fidelity depends on the local Office configuration. Live unsaved viewing only applies to the selected open document with the relevant permission; respect other users' privacy. See [PC files](pc-files-preview.md).

## Why do some PC features not appear?

Windows controls require an enabled companion. Browser tools, Calendar and file access require their respective local permissions. Check System Center and [troubleshooting](troubleshooting/README.md).

## Can I host my own fork?

Yes, subject to the MIT license and third-party licenses. Your relay must be trusted by your own devices. Original signed package and certificate URLs are independent; do not pretend that forked or modified binaries have the original publisher's signature.

## How can I report a bug or vulnerability?

For ordinary bugs use [Issues](https://github.com/almogmaman12/Ytm-r/issues). For security reports follow [SECURITY.md](../SECURITY.md). Never post tokens, codes, private documents or personal data.
