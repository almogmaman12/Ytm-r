# Public release maintenance

The Installation compatibility workflow runs on main and PRs: Basic and OTA manifest/script contracts; real shared relay integration tests; Chromium layout and interactive demo tests; the existing Windows build, settings persistence, updater and disposable MSIX packaging checks for Full. It publishes a public-site-preview artifact only after the demo capture succeeds. The Compatibility gate requires all three installation types to pass. These are CI tests, not a replacement for first-time live PC acceptance tests.

## One-time repository configuration

- Settings → Pages → Build and deployment → Source: GitHub Actions. Run Installation compatibility after enabling Pages. Its deployment job publishes the website only after the compatibility gate succeeds. No Render or Neon credentials are involved.
- Settings → General → Pull Requests: allow squash merging and auto-merge, optionally automatically delete merged head branches.
- Settings → Security/Advanced Security: enable Dependabot alerts and security updates. Routine npm version updates are disabled; the security workflow only considers verified patch releases of ws.
- Configure an active ruleset targeting main with strict required status checks, including Compatibility gate. Do not allow the automated merge identity to bypass those checks. Direct maintainer development on main may require an explicit maintainer-only bypass; without that, use reviewed PRs or leave auto-merge disabled. Do not weaken protections just to make automation run.
- If available, configure the existing Render service Auto-Deploy to After CI Checks Pass. Keep main, service URL, root directory, environment variables and all credentials unchanged.

The privileged security workflow never executes PR code and fails closed on missing permissions or unverified metadata, changed base, unsupported dependencies, non-patch releases or security advisories that remain. It does not have access to either signing environment. An automatic merge is not a signed shell or MSIX release.

## Release notes

The website builds component-specific source commit history automatically and includes the existing curated version notes. Actual signed release assets remain published by the existing protected workflows; source commit history is labeled as such. Maintain server/release-notes.json for version-specific phone update review details until a signed-release notes integration is separately validated.

## Screenshots

Never hand-draw or generate screenshots of the interface. The capture script opens the actual production phone shell with isolated example data, interacts with controls and writes PNGs at a 390px phone viewport. Use only successful CI artifacts. No real PC, calendar, tokens, albums or files are used.

## Repository quality checks

- The README in English and Hebrew uses current Pages screenshots. The same Chromium session composes a social card and animated walkthrough. No private UI captures are used.
- The deterministic repository/site link check runs inside Compatibility gate; a separate scheduled job checks stable public URLs and distinguishes broken links from transient connectivity.
- GitHub CodeQL Default Setup is already enabled on this repository. Use Security → Code scanning to review its configured languages and findings. A duplicate advanced workflow was removed because GitHub rejects advanced SARIF uploads when Default Setup is active. Do not enable both. A successful scan is not proof that no vulnerabilities exist.
- The SBOM workflow publishes CycloneDX inventories of the npm lockfile and the Windows NuGet restore assets, with source commit provenance. These describe source dependency resolution, not a verified inventory of any signed package. Do not upload the test MSIX as a release.
- See [repository settings](repository-settings.md) for About, social preview, Discussions and Projects configuration.
