# Signal Catch

Signal Catch is a 45-second, three-lane browser game. Open `/studio/signal-catch` and start a round. Tap the matching lane or press Left, Down, or Right while a lane control has focus. A normal catch is worth one point. Bonus signals are worth three. The same game works in solo mode with no credential.

## Try audience play on a test instance

Use a loopback-bound LivePlay Studio test instance with a disposable database, the simulator enabled, and TikTok disabled. Build with `npm run build`. In a second terminal, run:

```sh
node --env-file-if-exists=.env scripts/setup-signal-catch.mjs
```

Set `PORT` and `API_TOKEN` in the script environment to match the test instance. The setup command ensures the Signal Catch game, the demo capabilities and rules exist. It needs the owner token, but prints only a new one-hour scoped credential, its ID and the game session details. Run it privately. Repeated runs reuse a compatible active session and issue a new credential. Stop the session or revoke unused credentials after testing.

Open `/studio/signal-catch`. Enter the session ID and scoped game credential returned by setup. Wait for **Audience connected**, then start a round. In another tab, unlock `/studio`, open **Simulator**, enter `signal-catch-demo` as the stream ID, preview a small scenario, and run it while the round is active. Likes routed by the demo rule add two points. Gifts routed by the demo rule queue a bonus for a future lane drop. Backend acceptance and command completion are observable through the existing command APIs.

## Connect to a real LIVE room

Follow the [TikTok integration instructions](TIKTOK_INTEGRATION.md#hosted-euler-event-source) and copy the numeric room ID from the connected row. Run the setup script against the same instance, substituting your actual room ID:

```sh
SIGNAL_CATCH_STREAM_ID=7529987624012345678 node --env-file-if-exists=.env scripts/setup-signal-catch.mjs
```

Open the version of `/studio/signal-catch` served by that instance using your approved private access. Enter the session ID and scoped game credential before capturing the browser window. Start a round, then ask a viewer to send `left`, `center`, or `right` in lowercase. Prefixed forms such as `!center` also work. The first eligible command before the next drop chooses that drop's lane, and the game displays the choice. Likes add two points and gifts can queue a bonus according to the installed rules. Stop or disconnect the test session when finished.

## Command contract

| Action         | Parameters                          | Effect                                                                          |
| -------------- | ----------------------------------- | ------------------------------------------------------------------------------- |
| `add_score`    | `amount` is an integer from 1 to 10 | Add points to the active round.                                                 |
| `spawn_entity` | `entityType` is `bonus`             | Queue a bonus for an available future drop. The pending queue is capped at six. |

The game uses the existing scoped SDK and never takes the owner API token. The app rejects commands when no round is active, and bonus commands when no eligible slot remains. The current round and SDK deduplication live in tab memory. Reloading resets the game and requires connecting again. A new active client for the same session replaces the old connection. The game does not create a listener or require a separate service.

The demo rules match `signal-catch-demo` only. Real stream wiring requires an approved configuration with the appropriate stream ID and connector. Real TikTok LIVE verification remains outstanding.

The `custom_game_event` action accepts `name: "select_lane"` and a `lane` from `left`, `center` or `right`. It queues the next drop lane once per available drop.
