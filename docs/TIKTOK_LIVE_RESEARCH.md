# TikTok LIVE event source options

Research date: 2026-12-01.

## Observed on LivePlay Studio

TikTok LIVE Studio displayed viewer activity and a `center` comment during the owner's broadcast. The public share link redirected to the expected creator's LIVE page. Ordinary requests from both the VPS and Windows received a 1,462-byte TikTok verification page with HTTP 200 and no room metadata. The existing connector calls `publicRoom()` before it reaches its signing step, so adding a signing key to that connector would still leave the same prerequisite. No Euler API key was configured in the VPS repository or SSH environment checked.

## Candidate routes

| Route | What it can provide | Requirement and limitation |
| --- | --- | --- |
| Euler Stream hosted event WebSocket | Documented stream of chat, likes and gifts by creator handle. A separate adapter can connect outbound without the current local room HTML lookup. | Requires provider permission and an Euler API key or JWT. The Community plan advertises cloud WebSockets. Check the account entitlement and verify real delivery for the target creator before relying on it. |
| Social Stream Ninja, standard chat capture with local relay | A browser or desktop capture of visible chat with a documented loopback relay. A candidate for comment-driven lanes. | Requires an installed capture component and a visible LIVE chat. The local relay alone does not capture messages. Likes exposed through DOM social cards can be summaries; native aggregate totals are a separate signal. Verify any needed event individually. |
| TikTok LIVE Interactive Games partner program | TikTok advertises gift-triggered game actions. | Requires working with TikTok's partner program. Public specifications reviewed here do not establish real-time comment or like delivery. |

[Existing connector design](TIKTOK_INTEGRATION.md) · [Euler WebSocket API](https://www.eulerstream.com/docs/api/tiktok-web-socket-api) · [Euler event list](https://www.eulerstream.com/websockets) · [Euler plans](https://www.eulerstream.com/pricing) · [SSN TikTok capture](https://socialstream.ninja/docs/tiktok-guide) · [SSN local relay](https://cfpages.socialstream.ninja/docs/local-websocket-server-guide) · [SSN event details](https://socialstream.ninja/docs/event-reference.html) · [TikTok Gaming partner registration](https://cp-game.tiktok.com/interactive-game-registration) · [TikTok public webhook event catalog](https://developers.tiktok.com/docs/en/webhooks-events)

## Euler SDK review

The linked SDK generates typed HTTP clients from Euler's OpenAPI specification. The Business REST example for fetching a signed Webcast URL by username is a separate route from the hosted event WebSocket. Euler publishes a dedicated JavaScript WebSocket SDK. For a first read-only smoke, Node 26 also provides a WebSocket client that can receive the documented JSON envelope without adding an SDK dependency.

[Euler TikTok API SDK](https://github.com/EulerStream/TikTok-Api-Sdk) · [Euler WebSocket SDK](https://github.com/EulerStream/Euler-WebSocket-SDK)

## Proof before implementation

Test the Euler hosted event WebSocket first if a managed provider is acceptable. Prefer the documented loopback chat relay if Windows-local capture is required. Either trial needs a genuine LIVE comment on the creator's authorized stream. A connection or a fixture alone does not prove delivery. Use one identified test comment, verify the real provider event and its message identifier, and see whether a single like is surfaced or batched before designing like-based rules.

After chat receipt is verified, route allowlisted `left`, `center`, and `right` words through the existing ingestion, trigger and game SDK flow. Add an explicit lane command to Signal Catch and acknowledge success only when the game applies it. Queue the selection for the next drop or give the audience a voting window so a command does not need to arrive during the player's short catch window. Keep provider credentials server-side. Verify one fresh comment changes the lane once and a duplicate does not repeat the move.

No candidate has been tested end-to-end against the owner's real stream. No provider account, extension, network exposure or VPS service change was made during the research.

The follow-up implements the opt-in hosted provider and room-scoped Signal Catch commands. See [TikTok integration](TIKTOK_INTEGRATION.md#hosted-euler-event-source) for configuration. Provider fixtures cover the command path; real Euler authentication and viewer event delivery remain unverified.
