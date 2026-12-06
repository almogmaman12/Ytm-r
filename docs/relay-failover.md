# Relay failover design and current scope

The phone Connection Manager now provides a guarded backup-relay authentication preflight. It verifies the same room token and owner code against a second trusted HTTPS relay, does not send the PC code, does not replace the active socket, and does not change the extension's code source. Passing preflight is not a failover activation or a guarantee of data availability.

## Requirements for full automatic failover

- Deploy a second independently hosted relay controlled by the owner. Provision compatible owner and PC credentials and durable state (including paired device authorization and revocations). Verify backup database behavior and notification keys independently.
- Provide a phone-authorized, bounded route-configuration protocol with explicit confirmation of the exact backup origin. Existing companion settings must remain protected by DPAPI; the extension must retain its primary OTA trust origin. A transport failover must not grant a second origin permission to deliver executable code.
- Install the backup route using the healthy primary and confirm receipt by the playback tab, extension helper and Windows companion before reporting readiness. Keep the previous working configuration and allow the owner to remove the backup from the phone.
- Elect one active route with a fenced lease shared by the relays to avoid split-brain commands. Never replay an unconfirmed non-idempotent command. Keep paired phone permission enforcement and file encryption intact.
- Confirm that the phone, playback tab, helper and companion agree on the active relay before switching UI state. Test failover when the primary is unavailable to only one endpoint as well as when it is fully down.
- Maintain an authenticated, time-bounded health check and fail back only after stable recovery. Keep the last working route when a backup rejects authentication. Fail closed on revocation or a trust mismatch.
- Verify actual deployment and test signed updates, PC restarts, mobile backgrounding, database loss and outages with a separate test room before enabling production failover.

No automatic relay switching is implemented by the preflight. No PC-side configuration change or additional paid service is required by this preflight.
