# TikTok LIVE integration

## Provider choice

The public TikTok developer catalog and webhook event list reviewed for Phase 7 do not document a feed for LIVE gifts, likes or chat. TikTok developer APIs use app review, approved scopes and user authorization where applicable. Display API access and Login Kit do not grant LIVE event access. An approved partner feed with documented access would fit the same adapter interface. [TikTok product catalog](https://developers.tiktok.com/) · [Webhook events](https://developers.tiktok.com/docs/en/webhooks-events) · [Scopes and authorization](https://developers.tiktok.com/docs/en/scopes-overview) · [App review](https://developers.tiktok.com/docs/en/our-guidelines-developer-guidelines)

The optional Node.js adapter pins `tiktok-live-connector` 2.5.0, an unofficial project with published releases and AGPL-3.0-only licensing. It uses JavaScript dependencies including Got, ws, protobuf and the Euler Stream SDK. The package declares Node 20 or later, while the selected dependency graph is verified here on Node 26 ARM64. The installed module imported successfully on that host. The Python TikTokLive sibling is also unofficial and would add a separate runtime. Euler's hosted API adds a provider dependency and has its own authorization and quota rules. Review the library license and platform terms before enabling or distributing the integration. [Connector release and maintenance](https://github.com/zerodytrash/TikTok-Live-Connector/releases/tag/v2.5.0) · [Package manifest and license](https://github.com/zerodytrash/TikTok-Live-Connector/blob/v2.5.0/package.json) · [Python TikTokLive](https://github.com/isaackogan/TikTokLive) · [TikTok terms](https://www.tiktok.com/legal/)

The adapter reads the public TikTok LIVE page via one fixed lookup and opens a read-only public Webcast session using the library's fixed Euler signer. Euler receives the room identifier and request metadata. No TikTok account cookies, credentials, OAuth tokens, mobile authentication, browser automation, CAPTCHA solving, fallback discovery, or arbitrary endpoint configuration is used. A platform rejection or unsupported page stops the attempt. Use it only with streams you own or have explicit permission to test and where the platform and provider permit the access. A stream owner's permission does not grant TikTok partner access. Public page markup, Webcast messages, regional restrictions and signer availability can change independently.

## Hosted Euler event source

Set `TIKTOK_PROVIDER=euler`, `TIKTOK_ENABLED=true`, and `TIKTOK_EULER_API_KEY` in the private environment of a loopback test instance. Use an Euler key authorized for the hosted WebSocket. Store it as a server secret and keep it out of the browser, logs and Git. The default provider is `direct`.

The hosted adapter connects outbound to Euler's managed WebSocket. It waits for the provider's room information, preserves upstream room and message IDs, skips the readiness batch and uses the same normalization, deduplication and dispatch as the direct connector. The selected provider never switches automatically. Euler receives the configured handle and processes the stream's events. [Euler backend WebSocket reference](https://www.eulerstream.com/docs/api/websockets)

Open the dashboard's **TikTok LIVE** panel, add an authorized handle and select **Connect**. Refresh to see the status and copy the numeric room ID displayed on a connected row. Use that room ID when setting up [Signal Catch](SIGNAL_CATCH.md). Hosted LIVE transport has been exercised with local provider fixtures. A real creator session still requires testing with an authorized key.

## Connect an authorized stream

1. Verify applicable platform and provider permissions, then start the authorized account's public LIVE from TikTok.
2. Set `TIKTOK_ENABLED=true` in the local environment. If needed, configure an authorized Euler key in `TIKTOK_EULER_API_KEY`. Keep the owner bearer token and provider key private.
3. Start the backend on loopback. Use the owner bearer token for every request. Create a connection via `POST /api/v1/tiktok/connections` with `{"username":"your_authorized_handle"}`, then call `POST /api/v1/tiktok/connections/{connectionId}/connect`. A `202` queues the attempt.
4. Poll `GET /api/v1/tiktok/connections/{connectionId}` for `connected`, record its `roomId`, then use that exact value as the game session's `streamId`. Use a non-monetary interaction such as a comment or like to check the counters and event history. Existing trigger, outbox and SDK interfaces apply.
5. End the check with `POST /api/v1/tiktok/connections/{connectionId}/disconnect`. When inactive, the row can be deleted.

| Status or error | Meaning |
|---|---|
| `offline` | TikTok reported an offline room or an explicit stream end. A retry waits at least 30 seconds. |
| `invalid_username` | Verify the handle and that the public profile exists. Invalid input syntax receives HTTP 400 before lookup. |
| `network` | Transient transport problem. Bounded retries use exponential backoff and jitter. |
| `rate_limited` | The next retry waits at least 30 seconds and honors a longer upstream Retry-After when present. |
| `auth_required` | Access, provider authorization, or the stream was restricted. Check authorization before attempting again. |
| `unsupported_response` | Unexpected public markup, room status, handshake, or payload shape. No automatic retry for a terminal response. |
| `connector_unavailable` | The optional package could not be loaded. Check the installation and Node version. |
| `duplicate_room` | Another active connection already owns this room. |
| `process_restart` | The previous process left an active lifecycle row. Reconnect manually when appropriate. |

## Event mapping

| Event | Input consumed |
|---|---|
| Gift | Webcast gift ID and repeat count. Type 1 combos require upstream group and user IDs plus the final flag. Other types require a stable message ID. Monetary values are outside the normalized protocol. |
| Like | Positive per-message count. The cumulative room total is discarded because it includes unrelated likes and can reset on reconnect. |
| Comment | Bounded message text. |
| Follow, share | The library's typed social classifications. |
| Join | Explicit member join action. |
| Subscribe | Explicit subscription notice with one-time or recurring active status. Refunds, cancellation, and ambiguous membership transitions are skipped. |
| Stream start | First observed public LIVE connection to a room. A room-scoped admission key deduplicates reconnects within the configured horizon. No upstream start time is inferred. |
| Stream end | Explicit upstream stream-ended control. A socket interruption, manual disconnect, or platform suspension produces lifecycle status without a stream-end event. |

IDs are kept as strings to preserve precision. Upstream message IDs and recognized timestamps are preserved when present. Viewer identity is carried only for the combination accounting that requires it. Missing or invalid fields are counted as rejected when they are needed for safe mapping. No stable ID is inferred for a viewer interaction. An explicit stream end lacking an upstream ID gets a room-scoped admission key. Battles, viewer totals, general system notices and other message families fall outside the mapping.

## Lifecycle and delivery

An authenticated connect request opens one local attempt for the registered canonical username. The manager detects another active connection to the same resolved room before admission. The retry budget applies to the whole manual connection session, including successful reconnects followed by another outage. Connect again manually to reset the budget. Disconnect and process shutdown cancel scheduled retries and close the socket. Startup preserves the last room ID and marks interrupted lifecycle rows stopped with `process_restart`. There is no automatic reconnect after a process restart.

The adapter maps directly into a small per-connection FIFO. When the durable Event Engine is full, the oldest buffered event is retried with the same ID every 25 ms until the configured deadline. A full FIFO drops new arrivals. Shutdown discards any remaining uncommitted FIFO work. Metrics distinguish received, mapped, accepted, duplicates, rejected, dropped, unsupported and queue depth. Process-local metrics reset on process restart or a new manual connect. History records processing failures after admission.

The Event Engine commits admission and dedup keys together. Gift streak handling applies only increases over the prior maximum and closes a combo on the explicit final message or normal timeout. Late reports for a closed combo yield zero delta within the retention window. The transactional trigger ledger and outbox govern the remaining delivery. Game delivery is at least once and depends on stable command IDs and handler idempotency. The upstream Webcast has no verified replay or delivery SLA. Data may be absent during disconnect, the initial batch is skipped to avoid historical rewards, and provider filtering or room retention can leave gaps. The benchmark and end-to-end checks use fixtures through a mock connector.
