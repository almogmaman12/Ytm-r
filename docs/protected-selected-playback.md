# Protected selected-song playback

This optional follow-on to the read-only protected live search is available
only when the current authenticated Music PC and same-origin
`music.youtube.com` page advertise a separate selected-song capability.
A page with no callable site-native navigation method remains read-only.
Regular YouTube and old clients do not receive the new action.

The relay keeps at most one transient result set (up to 20 video IDs) per
current authenticated direct-owner phone socket. Each result selector is a
cryptographically random opaque value bound to the exact phone, current PC,
originating search request and 30-second expiry. The underlying video ID
never appears in the search result sent to the phone. New searches,
disconnects, capability revocation, expiry and relay recovery discard
selectors.

An owner must tap a specific result. The relay permits at most one selected
action in flight per room, consumes the entire selector set **before**
dispatch, never automatically retries, and rejects arbitrary video-ID
commands. The selected action is not the legacy `play_video` command:
that command may explicitly add a track to the current queue when navigation
fails. This follow-on invokes exactly one existing site-native navigation
method (`navigate` or `navigate_`), without a fallback, direct queue
insertion, cache/history writes in the application, or autoplay on search.

The PC/page bridge binds an independent relay nonce, exact video ID, current
socket, same origin and expiry. The page can report that it observed the
requested video ID playing, but this is not independently or
cryptographically verified. Responses remain explicitly **unconfirmed**
with an optional peer-reported observation. A missed or ambiguous response
does not authorize any automatic retry. The user should check Now playing.

An explicit site-native navigation may naturally trigger the provider's
ordinary playback history and its own Up next behavior. This feature does
not claim to prevent those provider-side consequences; it adds no explicit
queue mutation or persistent application write.

Tests use synthetic WebSockets and synthetic page navigation objects only.
No actual music is fetched or played during testing, and a physical browser
installation has not been verified by these tests.
