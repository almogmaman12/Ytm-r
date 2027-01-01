# Protected live song search

The new read-only search applies only to an actively connected authenticated
`music.youtube.com` tab and a direct owner phone authenticated in the same
room with its existing independent access code. Regular YouTube
(`www.youtube.com`) does not advertise this capability; its normal search
behavior is unchanged. Older clients and a page that lacks the capability
fail closed for live protected search. The previously authorized saved-library
fallback remains separately labeled, never presented as live.

The phone must explicitly submit a bounded song query. The relay gives the
current PC socket a fresh opaque request nonce, checks the matching query,
socket, expiry and response type, and returns the sanitized, read-only titles
and subtitles only to the requesting phone. No public result identifiers,
external artwork URLs, queue commands, raw provider errors or unrelated
library/history requests are returned. One query per room may be in flight;
the relay rate-limits new queries, does not replay them, and discards expired
or duplicate results. The phone clears its ephemeral view on expiry,
credential changes, tab/capability loss, disconnect and normal recovery.

The browser bridge verifies the same origin, active content/page capability,
current socket and request nonce. This establishes request/response routing
and freshness in the existing authenticated browser session, not
cryptographic proof that a result came from YouTube's provider infrastructure.
The page is already trusted to supply live playback state; an injected or
compromised web page remains outside this guarantee.

No new application database, persistent local search history, queue metadata
write, or new provider is used. The existing signed-in YouTube Music
Innertube search is invoked for the explicit query and may record ordinary
search activity on that provider's account. This feature does not claim to
disable or conceal that account-side behavior.

Local synthetic tests do not prove a physical browser installation or a live
provider search. The base read-only search protocol does not add autoplay, queue operations,
or persistent writes. A separately advertised explicit selected-song
capability is described in [Protected selected-song playback](protected-selected-playback.md).
