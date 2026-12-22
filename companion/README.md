# Windows companion setup

[Project home](../README.md) · [Troubleshooting](../docs/troubleshooting/README.md)

The optional Windows tray companion is separate from Chrome. It provides a signed extension updater, Windows status, native controls and a phone-managed MSIX update mechanism. The source is experimental; check the release workflow and validate on your own PC.

## 1. Install the signed Windows package

1. Open the [companion-channel release](https://github.com/almogmaman12/Ytm-r/releases/tag/companion-channel).
2. **First installation only: trust the verified publisher certificate.** Download [publisher.cer](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/publisher.cer) from the official companion release into your Downloads folder. Verify its fingerprint against the maintainer's trusted fingerprint before importing (adjust the command if your Downloads folder is redirected or the filename changes). Open **PowerShell as Administrator** and run:

   ```powershell
   Import-Certificate -FilePath "$env:USERPROFILE\Downloads\publisher.cer" -CertStoreLocation "Cert:\LocalMachine\TrustedPeople"
   ```

   This imports the public certificate into the machine's Trusted People store so Windows can validate the signed MSIX. Do not import an unverified certificate, a CI test certificate or the private PFX. This step is normally required only once per PC for the same publisher certificate; repeat verification and trust setup if the certificate changes.
3. Download and open [YtmCompanion.appinstaller](https://github.com/almogmaman12/Ytm-r/releases/download/companion-channel/YtmCompanion.appinstaller), rather than a random standalone executable, to associate the package with the update channel.
4. Open YTM Remote Companion from Start. Find its tray icon (including the hidden tray overflow), then open Settings.
5. Create a local password (at least six characters), select the exact unpacked extension folder used by Chrome, and optionally enable automatic signed extension updates. A production publisher-key build includes the verification key.
6. For startup, enable the packaged app in Windows Settings > Apps > Startup if desired.

If migrating from the unpackaged EXE, exit it, disable its old startup entry and back up the existing settings in LocalAppData. Verify the packaged app can read them before removing old files. Never run both editions together.

## 2. Connect the phone

Use your own trusted HTTPS relay running this branch. Both ACCESS_CODE and PC_CODE must have at least eight characters. Existing companion installations without a saved relay URL must enter the URL, token and PC code again after updating.

1. Right-click the tray icon, choose **Settings**, unlock once, and open the **Connection** tab. On versions before 0.1.0.21, use the separate Windows status connection menu.
2. Enable Share Windows status with my owner phone. Enter the same HTTPS relay URL, room token and PC_CODE used for the extension. Save.
3. Optionally enable Windows audio/media/Chrome controls, remote signed extension updates, and remote companion updates. Each additional update feature requires its own local opt-in.
4. On the authenticated owner phone open the **PC** bottom navigation page or System Center > Windows status. Refresh to view the native snapshot.

The owner token and access code are required on the phone; paired guest phones cannot manage Windows. The native connection can remain active even when Chrome is closed.

## 3. PC capabilities

### Native status and controls

This feature is off by default. Configure your own HTTPS relay. Both ACCESS_CODE and PC_CODE must have at least eight characters. Follow the connection steps above. The credentials are protected with Windows DPAPI for the current user. Disabling the feature deletes the saved protected credentials and disconnects the session.

In the authenticated owner phone's System Center, open Windows status. The connection exposes companion version, PC uptime, physical memory, battery, AC power and Chrome window/process status. It sends a small snapshot once per minute while enabled, with no new Neon tables or queries and no server-side history. A separate local password-protected opt-in enables master volume, mute, default playback output selection, fixed Windows media keys (previous, play/pause, next, stop), and launch/close Chrome. Existing installations keep remote controls disabled until explicitly enabled. No arbitrary commands or executable paths are accepted. Chrome launches only from standard installation directories and closes visible main windows gracefully (no force-kill). A close request may leave confirmation dialogs or background processes. Media keys target the player chosen by Windows; apps tied to a fixed audio output may not follow a switch. Default endpoint selection uses a Windows compatibility COM interface that may fail on some builds; communications device routing is unchanged. Hardware and actual Chrome behavior require testing on the destination PC. A second native connection cannot replace an active one. Paired guest phones are not allowed to access status. The extra websocket may affect relay connection usage; no hosting plan change is required by the code.

## PC tab and Chrome tab controls

The owner phone has a dedicated PC bottom navigation page. The companion reads current Windows media session title, artist, app and playback state through Windows Global System Media Transport Controls when native controls are enabled; apps must publish a media session. Metadata is refreshed with status snapshots. Artwork is not transmitted. Chrome tabs require extension 2.4.6 and an explicit opt-in in the password-protected extension settings with Chrome's optional tabs permission. Only ordinary HTTP(S) non-incognito tabs can be listed, activated or closed. No browsing URLs, cookies, page content or history are transmitted or persisted. Tab titles can contain private information. Requests are routed only to the authenticated owner and only the explicitly approved configured HTTPS relay is accepted by the extension. Close actions require confirmation in the phone UI. No generic browser command or navigation URL is accepted.

## 4. Update managers

The [update guide](../docs/updates/README.md) explains both remote update workflows, review restrictions and recovery. The signed extension updater changes the unpacked Chrome folder. The companion MSIX updater updates only the Windows app through the fixed App Installer channel. Chrome remains open during a companion update. Reconnection and actual installed version must be checked after an update.

## 5. Development build

```powershell
cd companion
dotnet publish YtmCompanion.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o out
```

Requires Windows and .NET 8. Development EXEs are not signed MSIX installations and do not support the App Installer update manager. Use the separate [release maintainer guide](release/README.md) for CI, publisher setup and signing. Routine settings are stored under the current user's LocalAppData in YTM Remote Companion; native credentials are protected using current-user DPAPI. The settings password protects casual local access, not a Windows administrator.

## Security and limitations

The local password protects the settings UI from casual access, not against an administrator or a user
with full access to the Windows account and its files. It is separate from the existing extension
password, and the companion never reads or uploads the extension credentials. Verify all builds and
signed packages before using them on the production PC. The source and workflows are experimental,
and Windows runtime, package signing, Chrome restart behavior and settings preservation need actual
Windows integration testing before release.

## Forgot your Companion password? (0.1.0.38)

On the Windows PC, open **YTM Remote Companion > Settings** and choose **Forgot password?** in the locked settings dialog. Follow the native Windows account verification prompt, then create and confirm a new Companion password. Use the new password to unlock normally. The old Companion password is not required. If Windows cannot verify the current account, the request fails closed; cancelling does not change any settings.

Recovery is local and does not read back the old password, change the Windows account password, transfer credentials to the relay, or require a reinstall. The Companion password continues to use PBKDF2-SHA256. Only the local password verifier changes; connection credentials, file permissions, AI document grants, update settings and other preferences remain intact. Current settings and existing recovery backups are updated without replacing historical permissions with current ones.

The password is a local settings gate, not protection against a Windows administrator or other software already running as the same Windows account. If no supported Windows account verification method is available, recovery cannot proceed. Use the normal signed update channel; if an unlock/settings dialog is open, close it before waiting for the update.

For the opt-in phone vault starting with Companion 0.1.0.39, see [Passwords & Recovery](../docs/password-recovery.md).

## Settings durability (companion 0.1.0.10 and later)

The settings file now has a versioned schema. Existing unversioned settings migrate automatically without resetting the password, extension folder, update options, relay credentials or remote-control permissions. The app keeps a validated current mirror (`settings.json.bak`) alongside the primary file. It updates both on a successful settings save and repairs the mirror from the valid primary on startup. A phone-requested MSIX update additionally creates `settings.json.pre-update.bak` before asking Windows to update; if this backup fails, the update is cancelled. Windows' automatic App Installer background/launch updates are controlled by the OS, so the current mirror protects them rather than a guaranteed pre-install callback.

If the primary file is missing or malformed, the current mirror is validated and restored automatically. Corrupt originals are retained as `settings.json.corrupt-...`. If both copies are invalid or a newer unsupported schema is encountered, the app refuses to overwrite settings or enable updates. An older pre-update snapshot is retained for manual recovery, not automatically restored (it could contain previously revoked remote permissions). Inspect and restore manually only with the companion closed, and review all permissions before reconnecting. These files contain password hashes and DPAPI-encrypted credentials; keep them private. Uninstall/reset or disk failure can remove all local copies, and DPAPI credentials are not portable to a different Windows account/PC.

Signed-release CI now requires a real in-place install/upgrade of two disposable MSIX packages, including legacy settings migration, saved password, DPAPI credentials, permissions and recovery. It is a test of the package upgrade path, not a guarantee of every user's Windows configuration or automatic restart behavior.

## Encrypted Neon preferences backup

From companion 0.1.0.21, use **Settings > Backup** (older versions use the password-protected Encrypted cloud backup tray menu). Deploy the matching relay and configure its existing DATABASE_URL. Enter the trusted HTTPS relay, room token, PC code and a separate recovery password (at least 12 characters). Backup now replaces the room's latest AES-256-GCM encrypted preferences. Restore requires those same connection details, recovery password and explicit confirmation. On a new PC, first create the local companion password. Extension folder, startup preference and automatic-update preference are backed up; automatic extension updates stay off after restore until re-enabled locally. The local password, native credentials and remote-control permissions never enter the cloud backup. The folder must exist and be a valid extension folder on the destination PC. Backup can be manual or explicitly enabled automatically. Automatic mode keeps the recovery password in current-user DPAPI-protected local settings, binds it to the configured native relay and token, uploads only changed preferences, and makes a fresh backup before phone-requested MSIX updates. A failed enabled backup cancels the phone-requested update. Restore and deletion disable automatic backup so an old copy is not immediately overwritten. OS-scheduled MSIX updates cannot be intercepted. The PC Health page shows backup status and time. Existing local backup and recovery remain active. Keep the recovery password and room credentials safe separately. Backups are per room, not per individual PC.

## Diagnostics

Open **Settings > Diagnostics** (older versions use Companion diagnostics in the tray menu) or Health on the phone PC page. The companion stores a bounded local history of fixed connection, update and recovery events (up to 60), and sends only the six latest events and safe backup/restart summaries to the authenticated owner. No tokens, URLs, file paths, raw exception messages or media history are logged by this feature. The relay keeps these status fields in memory only. Restart information reflects the latest independent restart task and may be unavailable on some packaged storage configurations.

### Connection recovery (0.1.0.14)

The native relay session sends an application-level ping every 15 seconds and reconnects when responses stop. Failed attempts start at three seconds, back off to two minutes, and wait 15 minutes following explicit authentication rejection. Existing room credentials and one-companion-per-room enforcement are unchanged. No remote actions are automatically replayed.

### Update protection (0.1.0.15)
Before installing a signed extension archive, the updater fingerprints the staged and previous file trees. After replacing the directory it verifies the new tree. If verification fails, it retains the failed candidate, restores the previous files and pauses automatic extension updates. This covers installation-time validation, not arbitrary Chrome runtime failures or a power loss during a filesystem swap. Verify installed extension in Settings > Updates (older versions use the tray) or phone Health section compares the current folder to its exact historical signed release, without modifying files. Cleanup runs following successful installs and only removes explicitly marked managed backups older than seven days beyond the newest three. Old unmarked copies, settings, and Chrome profile storage are not cleaned. The owner phone may restart the native connection only while Windows controls are enabled and no update/settings operation is busy; the app and Chrome stay open.

### Optional crash recovery (0.1.0.16)
Enable Automatic crash recovery in the local password-protected Settings. A separate GUI-subsystem helper monitors the exact companion process and, on unexpected nonzero exit, attempts a quiet restart of the same installed package. It does not run on boot, requires no new scheduled task or administrator access, and is stopped by intentional Exit, session ending and phone-requested updates. Three restart attempts in ten minutes are allowed. It cannot recover a hung process, zero-code exit, Windows shutdown or a helper killed independently. Health shows watcher status and the last recovery event.

### Crash recovery hardening (0.1.0.17)
The optional watcher now starts through a same-user, non-elevated, demand-start Windows Task Scheduler task rather than as a child process of the packaged app. It uses the windowless helper, has no boot/logon trigger, and is removed on normal exit or when the watcher finishes. Task Scheduler must be available. The Health readiness indicator distinguishes starting from armed. Publication requires the disposable installed MSIX crash-and-relaunch test to pass.

### Redundant recovery (0.1.0.18)
When locally enabled, the independent watcher task also has a one-minute repeating trigger. If its helper is forcibly terminated, the next trigger reattaches to the companion or attempts recovery if the previously verified companion is gone. The fallback is bound to the original interactive logon SID and is cancelled by intentional Exit, disabling crash recovery, or phone-requested updates. It does not bypass shutdown or sign-in, and cannot recover if Task Scheduler is disabled or the task is manually removed. The release gate tests both process termination and intentional-exit cleanup.

### Password-protected tray Exit (0.1.0.19)
On a configured companion, choosing **Exit (password required)** asks for the existing local settings password every time. Cancel or an incorrect password leaves the companion and crash watcher running. The existing failed-password cooldown applies. Exit is blocked during an update or settings operation. If settings are unreadable, Exit cannot authenticate. A new unconfigured installation may exit after confirmation. Correct authentication intentionally closes the companion and removes its recovery task. Windows shutdown and signed updates do not require an exit password. This protects the application UI, not against a user with Windows process management privileges.

### Unattended reliability hardening (0.1.0.20)
When Automatic crash recovery is locally enabled, a separate UI timer records a heartbeat every ten seconds. The independent watcher uses Windows unbiased interrupt time (excluding sleep and hibernation), checks for an unchanged valid heartbeat for at least 180 awake seconds, and requires two consecutive stale checks. It rechecks the exact signed-package process and the retry budget before terminating a stalled process. Intentional Exit, shutdown and phone-requested updates suppress recovery. The app checks its recovery task every minute and recreates missing, disabled or incorrectly configured tasks when idle. A newer package with the same trusted publisher and family may be activated after external MSIX replacement in the original session. This is best effort and is not a guarantee that Windows App Installer will perform background updates. On Windows resume the native monitor requests a fresh ping and snapshot or accelerates transient retry delays, without bypassing authentication cooldown. The phone Health page can copy a diagnostic report from the latest known snapshot without including credentials, local paths, media titles or raw logs. The installed CI test verifies simulated heartbeat loss, deleted-task repair, and an actual externally initiated in-place MSIX upgrade; physical sleep/wake, App Installer background scheduling and real destination-PC operation still require local validation.

### Unified Settings (0.1.0.21)
The tray has only Settings and password-protected Exit beneath the read-only status and version. Open Settings once and authenticate using your existing password. General contains extension folder, automatic extension updates, startup status/link, crash recovery and password creation/change. Save General before first-time Connection setup. Connection contains the relay, room token, PC code and explicit remote permission checkboxes; save that tab separately. Backup uses the saved connection credentials and retains its independent recovery password and confirmations. Updates contains signed checks, permission review and installed-extension integrity verification. Diagnostics contains refreshable local diagnostics, copying and the data folder shortcut. No settings schema or permission defaults have changed. Windows shutdown, remote updates, password-authorized Exit and the independent recovery tasks retain their prior behavior. The disposable MSIX upgrade probe constructs the real settings window and checks its tabs, first-run password gating, masked credential fields and saved recovery/connection permissions; visual layout and interactive button behavior still require local testing.

### Remote extension settings (companion 0.1.0.22, shell 2.4.9)
Update the relay, signed extension and companion. In Chrome extension options unlock locally and enable Remote settings for the saved trusted HTTPS relay/room. A strong PC code and enabled background agent are required. On the phone use PC > Settings; in Windows use Settings > Extension settings. Refresh to read the live values. Modify startup shell reload, Calendar, regular YouTube or automatic sound activation only where the browser has already granted the needed permissions. Agent, remote tabs and advanced browser tools are read-only in this interface. Connection credentials, password, remote-access grants and Chrome permission prompts stay local. Remote reload and OTA check are available; the last prior set of four preference booleans can be restored from extension-local storage. Changes are acknowledged only after read-back; reload/OTA requests are not proof of a new shell installation. No offline queue or Neon extension backup is added in this version. Chrome must be online. Local opt-in is revoked on relay, room or PC code change or disabling the agent. No new Chrome manifest permissions or settings schema changes.
