# Public roadmap

Status is a planning aid, not a release promise. A source implementation is distinct from a signed Windows or extension release. The project uses main for development.

## Available

- [x] Basic, OTA and Full installation options.
- [x] Phone PWA, music control, search, queue, library and personalized dashboard.
- [x] Optional calendar, listening insights, paired phones and Neon.
- [x] Windows controls, optional browser tools, read-only file previews, persistent favorites and live Word previews where supported.
- [x] Signed shell/companion channels, diagnostic and recovery features.
- [x] Public site, isolated interactive demo and compatibility gate.

## Reliability and distribution priorities

- [ ] Integrate generated release summaries with exact signed releases and phone update review.
- [ ] End-to-end testing on a genuinely installed Chrome extension and destination Windows/Office PC.
- [ ] Expand encrypted disaster recovery with documented restore drills.
- [ ] Verify safe automatic Render rollback support and resource-limit monitoring.
- [ ] Exercise the guarded Dependabot security patch merge on an actual eligible advisory.

## Ideas for discussion

- [ ] Multi-PC selection with isolated credentials and explicit authorization.
- [ ] Local automation routines and custom quick actions.
- [ ] Global search and improved offline read-only views.
- [ ] Notification history and optional stronger owner authentication.
- [ ] Expanded bilingual documentation and smart download center.

Open [an issue](https://github.com/almogmaman12/Ytm-r/issues) with the installation type, expected benefit and security considerations. Do not post credentials. New features must preserve existing installs and avoid paid requirements unless explicitly agreed.

### Connection manager progress

- Saved-document watch subscriptions and generic owner push alerts are implemented in source; signed companion release verification is separate.
- Experimental owner-opted direct playback is implemented in source; physical network testing remains.
- Backup relay authentication preflight is implemented; coordinated automatic failover and failback remain open. See [relay failover design](docs/relay-failover.md).
