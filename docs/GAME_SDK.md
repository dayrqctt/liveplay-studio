# Game SDK and command delivery

`@liveplay/game-sdk` is a Node.js/browser-compatible Socket.IO client package. A game client receives a scoped credential from an owner-managed session; it never receives `API_TOKEN`.

```ts
import { LivePlayGameClient } from '@liveplay/game-sdk';
import { z } from 'zod';

const game = new LivePlayGameClient({
  url: 'http://127.0.0.1:8787', credential: process.env.GAME_CREDENTIAL!,
  handshake: { protocolVersion: '1.0.0', gameId: 'arena', sessionId: '...', gameVersion: '1.0.0', clientId: 'reference', clientName: 'Reference', clientVersion: '1.0.0' },
});
game.onCommand('add_score', z.object({ amount: z.number().int() }).strict(), ({ amount }) => addScore(amount));
game.connect();
// game.dispose() on shutdown
```

The SDK reconnects by default, validates command envelopes and handler payloads, sends `accepted` before execution, then `completed` or `failed`. Its default deduplication store is in memory. Supply `IdempotencyStore` backed by game-local durable storage to survive a client restart; otherwise a restarted game can execute a redelivered command again.

Delivery is at-least-once. `completed` means the game handler returned successfully and the backend persisted the execution acknowledgement. A transport send or `accepted` is not action success. The backend can redeliver after ack timeout or process restart with the same `commandId` and idempotency key. It does not claim exactly-once external game effects.
