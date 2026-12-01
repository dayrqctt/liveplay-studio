# Event protocol 1.0.0

Phase 1 handshake, command and generic event envelopes retain their exports. SourceEventSchema and NormalizedEventSchema in the shared protocol represent event ingestion and storage. The server supplies eventId (UUID), schemaVersion (1.0.0) and receivedAt (UTC ISO). An adapter can map an external event using SourceAdapter.adapt. The engine validates input size before and after adaptation and validates the mapped contract. An omitted occurredAt means the source timestamp is unknown.

Every request requires source, streamId, eventType and payload. Optional common fields are sourceEventId, occurredAt (ISO with timezone), userId, username, displayName, avatarUrl (HTTPS) and metadata (optional locale only). Identifiers are nonempty strings up to 128 characters. Unknown fields are rejected. Streak gifts require a stable userId and streakId.

| eventType | Required payload |
|---|---|
| gift | Single: mode="single", giftId, count. Cumulative: mode="streak", giftId, streakId, count, final (boolean). |
| like | count (positive integer) |
| comment | text (1–2000 characters) |
| follow, share, join, subscribe, stream.start, stream.end | Empty object |

Counts range from 1 to 1,000,000. A source that cannot provide the required counting semantics must reject that input during adaptation.

Example request to POST /api/v1/events/ingest:

```json
{"source":"local","streamId":"show-1","sourceEventId":"msg-42","eventType":"like","payload":{"count":3}}
```

Socket.IO clients complete the existing token and client handshake, then emit events:subscribe with {"protocolVersion":"1.0.0"} and an optional acknowledgment callback. A valid subscription joins the monitor room until disconnect. Subscribe again after reconnect. Event names event.accepted, event.processed and event.failed carry protocolVersion, type and eventId. Event.rejected (wire spelling event.rejected) carries reason. queue.status carries depth. No replay cursor exists on the socket. Query event history after a disconnect.

Game execution uses a distinct authenticated `/game` namespace and the command protocol in [GAME_SDK.md](GAME_SDK.md); owner bearer authentication is never accepted there.
