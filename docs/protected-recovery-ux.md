# Protected recovery access

Protected recovery authenticates the direct playback endpoints but does not have verified current database authorization for Companion, files, documents, browser tools, or Calendar. The server allowlist, world-visible health endpoints, write fencing, permission enforcement, and guest restrictions are unchanged.

- The phone may display a Calendar snapshot already delivered by a normal authorized direct-owner session in the same open page. This is an **in-memory, read-only view**, not a new Calendar grant. It is labeled with the last synchronization time, uses the existing age limit, and is not stored on disk or sent to the relay. On explicit denial, removal, wrong code, pause, identity/credential change or expiry it is discarded. A freshly opened page cannot display an unavailable snapshot. Sync, push and new reads remain blocked.
- A fixed Google Calendar shortcut opens Google's own service independently with its normal account authorization. It transfers no YTM credentials, room token or calendar data.
- Companion and browser status are shown as unverified, not conclusively offline. Status polling is suppressed while the protected session has no verified permissions.
- The Home dashboard provides a read-only saved Calendar entry (only when its existing same-page provenance gate succeeds), or the independent Google Calendar shortcut if no valid snapshot exists. It does not display cached event details in the dashboard. Database-dependent actions and cloud layout transfer are visibly unavailable while protected; local dashboard customization remains usable. Normal actions resume after verified recovery.

For genuinely live Companion and Calendar access during a database outage, independently verified, current ownership, permission and revocation proof is required. A historical backup, direct access code or room token alone cannot substitute for that proof. Durable offline copies and a separate authenticated wake or control transport require an explicit privacy and security design. This change does not activate one.

No deployment/restart should be performed while the existing relay restart is still blocked by unverified database authority.
