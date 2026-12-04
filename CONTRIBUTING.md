# Contributing

The main branch contains Basic, OTA and Full. Maintainers develop on main; external contributions and Dependabot may require short-lived pull-request branches. Never create additional permanent development branches.

Before requesting a change, run node scripts/build-basic.js --check, then npm ci and npm test in server/. Windows contributors also run the companion build and tests. UI changes should be checked in Chromium at narrow phone widths. Run node website/build.cjs site-dist for the isolated demo.

Keep changes narrowly scoped. Never include real room tokens, codes, private keys, screenshots containing personal information, or user files. Generated Basic files must match their source. Do not bump signed release request versions or alter signing environments merely to test a change.

Use the GitHub issue templates to describe reproducible bugs, installation type, expected behavior and sanitized diagnostics. See SECURITY.md for vulnerability reporting.
