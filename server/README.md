# Relay server setup

[Project home](../README.md) · [Troubleshooting](../docs/troubleshooting/README.md)

The relay serves the phone app and OTA payloads and forwards authenticated messages. It does not replace YouTube Music: the signed-in PC browser performs playback.

## Deploy to Render

1. Fork the repo and create a Render Web Service connected to your fork.
2. Choose `main` for all three installation options. Native controls use the HTTPS relay already configured on the PC. Existing Full deployments only change the branch on the same service; preserve every other setting.
3. Set Root Directory to `server`, Build Command to `npm install`, Start Command to `npm start`. Enable auto-deploy if desired.
4. Set environment variables below before connecting any client. Open the resulting HTTPS URL; use that same origin on the phone and Chrome.

| Variable | Purpose |
|---|---|
| `ACCESS_CODE` | Owner phone authentication |
| `PC_CODE` | PC extension/native authentication |
| `DATABASE_URL` | Optional Neon connection string |
| `DEVICES_FILE` | Optional persistent device file without Neon |
| `CALENDAR_CACHE_FILE` | Optional persistent calendar file without Neon |
| `VAPID_PRIVATE_JWK` | Optional stable Web Push identity |
| `LOG_COMMANDS`, `LOG_ALL` | Optional command logging controls |

Use distinct random codes (at least 10 characters, no spaces). Both must be at least eight characters for calendar and native features. Never commit credentials. Free hosting may sleep and lose local files; use [Neon](../docs/neon/README.md) if needed.

## Local development

```sh
cd server
npm install
npm start
```

Open http://localhost:3000 on the same computer. For remote phone and signed-in browser use, prefer a trusted HTTPS relay. Run `npm test` from this folder for integration and calendar tests.

## Verify

Open the relay URL, confirm the phone page loads, check `/healthz`, and review host logs. Then connect the [extension](../extension/README.md) and [phone](../docs/phone/README.md). A free host may need time to wake. Deploying a different branch can change which UI features are available.

## Who is using it (relay logs)
The relay prints connection and command information to its normal output (on Render: the service's **Logs** tab), for example:
```
2026-10-24T19:39:06Z [room 6b353d] phone connected: Android Chrome, 203.0.113.7  (1 phone)
2026-10-24T19:39:08Z [room 6b353d] command play_video AAAAAAAAAA1  from Android Chrome, 203.0.113.7
```
- Each line shows the device (system and browser, from its User-Agent) and the network address it connected from. Connections, disconnections, a PC being replaced, refused commands and rejected connection attempts are logged too.
- The token is never logged; `room` is a short fingerprint of it, so lines from one setup can be matched up. An unfamiliar address next to a command is worth investigating; it may be a legitimate paired device, a changed network or an unauthorized client. Revoke suspicious devices and rotate leaked credentials.
- Volume, seek and state requests fire constantly, so they are left out. Set `LOG_ALL=1` to include them, or `LOG_COMMANDS=0` to log only connections.
- The address comes from your host's proxy header, so it is the real client address on Render, Fly and similar hosts. It can be faked by someone talking to the server directly, so treat it as a clue.

## Multi-cloud operations

Open **Settings → System Center → Cloud Manager** on an owner phone. The page shows the writer, standby, checkpoint, recent ownership changes, backup status and local request budgets. The relay estimates requests through UTC midnight using observed traffic and a minimum three-hour sample window. Counters reset on restart or UTC midnight and exclude external clients. They cannot measure the provider's actual account-wide billing or storage usage. Optional provider work has hard caps. Essential database transactions and ownership checks remain available above a soft target.

### Safe switching

The relay uses a private Supabase application schema and a separate backup role. Cloudflare D1 stores one compare-and-set record for the writer epoch. Keep that record and both database guards intact across deployments. Do not run older unfenced relay versions against a fenced deployment or remove the live replica configuration to force a writer change.

* While writes are pending, the current writer is authoritative. A checkpoint runs on a 30-second maintenance loop while the relay is awake. It serializes writes, compares schemas and hashes of all application rows, copies changed tables transactionally, and publishes readiness only after both databases have committed their fences. Large transfers can delay requests. A changed relation over 16 MiB blocks replication until addressed.
* A sealed checkpoint allows verified reads on either provider. A new writer must win the next epoch. A failed or ambiguous application write is never replayed. If the owner disappears before sealing a checkpoint, the relay waits for the authoritative copy. Loss of D1 prevents elections, startup and access to sealed generations.
* The relay checks a healthy sealed pair every five minutes and audits contents every 30 minutes. Failback requires verified reverse synchronization and a healthy preferred database. **Sync now** requests an immediate check. **Verify replicas** checks encrypted readback for Redis, KV, D1 and Turso.
* The system retains seven rotating encrypted snapshot slots. Supabase is preferred and Turso is the fallback. The backup input limit is 10 MiB. Recovery requires the original CLOUD_BACKUP_KEY or, when unset, the exact original DATABASE_URL. Retain the applicable secret securely across rotations. Recovery verification never replaces production data.

Run the isolated two-database drill with `node cloud-dr.test.js` from this directory. To verify an existing encrypted archive without writing to a database, run `node cloud-recovery.js supabase 0` or `node cloud-recovery.js turso 0` in a configured relay environment, substituting the slot number 0–6. A readable historical archive does not authorize promotion.
