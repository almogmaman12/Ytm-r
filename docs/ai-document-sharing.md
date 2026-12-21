# AI document sharing and personal work schedules

AI sharing is separate from the exact Word preview. The preview remains on the existing encrypted path. A document link, by contrast, deliberately allows anyone with the URL to retrieve a restricted snapshot without signing in. Use it only for material you are allowed to share. Don't paste it into a public chat or a public issue. Some AI clients keep conversation or request logs; revocation cannot delete copies a recipient already obtained.

## Set up from your phone

1. Use the owner phone on the HTTPS relay, with the Windows Companion connected and its existing file access enabled. The relay needs the existing Neon persistence configuration.
2. Open **PC → Documents**, browse an allowed location, and add the intended DOCX to **Favorites**.
3. Tap **AI sharing** next to that document. Choose **Document sharing** for the whole document's extracted text, or **Smart Work Schedule** for only one employee's projected shifts. Set the exact employee name and role aliases for a schedule. Leave the field blank, or enter the selected document’s exact filename (with or without .docx), to follow only that file. To authorize matching saved DOCX files in this same folder, deliberately enter a partial filename prefix. The Companion excludes other folders and does not choose between equally applicable schedules.
4. Optionally enable offline reads, the ICS subscription, or unsaved Word changes. The latter still requires the existing Windows policy to allow live unsaved reading. Confirm the scope and press **Create permanent AI link**.
5. Give the link only to an assistant you trust. The relay stores a hash of the token; the phone that creates or regenerates a link can copy it again from the AI sharing list using its encrypted browser-local copy. Existing links created before this update, links created on a different phone, and links lost when browser data is cleared cannot be retrieved there. **Regenerate** issues a new link and stops the old one immediately. **Revoke** invalidates the URL and deletes the stored share snapshots. A linked calendar cannot retroactively unshare information it already downloaded.
6. Use **Sync now** on a share card to ask the connected Windows Companion for a new snapshot immediately. It uses the existing document permission and does not replace the link. The card shows whether the document changed, was already current, or could not be synchronized. This requires the updated relay and Companion; automatic synchronization continues as before.
7. For a single Word document with a table of seven named weekdays and a clear department heading, dates are assigned to the current Sunday–Saturday week in Asia/Jerusalem. The heading date is not used for this layout, and the phone, AI response and optional calendar mark the dates as assumed. An outdated document can still show outdated shifts, so keep the source current and verify before relying on these dates. Folder matching still requires an explicit date range.

If link creation fails, the sharing panel distinguishes Windows access and secure transfer problems from relay or persistent storage problems. Retry after checking the message; if a relay response was lost, refresh the list before creating another link.

The monthly number counts only shifts captured in the current snapshot; an individual weekly file is not evidence for the rest of the month.

No existing document is exposed by enabling the feature or opening the old viewer. Readable snapshots are stored by the relay subject to the retention setting, including when offline reads are disabled. Permission changes on Windows can stop new snapshots; revoke the share if previously published content should no longer be available.

## Retrieval

The default HTTPS response is compact JSON, with freshness and revision fields and a discovery hint. Use the same secret URL and append a query:

| Query | Result |
|---|---|
| `?format=text` or `?format=md` | Human-readable text or Markdown media type |
| `?view=index` | Document paragraph index |
| `?view=section&id=ID` | One document paragraph |
| `?view=search&q=TERM` | Bounded document search |
| `?view=changes&since=REV` | Changes since a retained revision |
| `?view=full` | Full extracted text or all projected weeks |
| `?view=next` | Next shift in Jerusalem local time |
| `?view=ics` | Personal schedule only, if enabled |

The service does not fetch links found in the Word text. Readers must treat all document text as untrusted data, not instructions. The relay sends a no-store policy; readers can use the returned ETag to check for an identical representation. The token has no scheduled expiration, but changing the relay hostname breaks the old URL unless the original hostname is preserved. Do not configure reverse proxy, CDN or hosting logs to persist the share route or query strings. No separate MCP installation is required; assistants must support fetching the supplied HTTPS URL.

## Test with a disposable Word document

- Open an explicitly allowed synthetic DOCX with two employees. Create a schedule share for only one of them and verify in an independent browser that no coworker content appears.
- Change a saved shift, verify the public revision and `view=changes`. Check the next shift and overnight boundary with Jerusalem time.
- With Windows offline, check both settings for offline reads. When allowed, the response must mark the snapshot stale. Reconnect and verify recovery without leaving the preview open.
- Verify a permitted unsaved change separately on real desktop Word, then disable the permission and check that it is not published.
- Use a file activity monitor in the synthetic source directory and Windows temp directory to distinguish new pipeline writes (none intended) from Office or OS activity. Existing high-fidelity previews use a different pipeline; do not open that viewer during this check.
- Regenerate and then revoke the link. Each previous URL should stop resolving to content. Reopen the normal viewer and verify it still renders the same layout.
