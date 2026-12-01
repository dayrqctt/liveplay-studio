import { createHash } from 'node:crypto';

const token = process.env['API_TOKEN'];
const port = Number(process.env['PORT'] ?? '8787');
const gameId = 'signal-catch';
const demoStream = 'signal-catch-demo';
const streamId = process.env['SIGNAL_CATCH_STREAM_ID'] ?? demoStream;
const base = 'http://127.0.0.1:' + port + '/api/v1';
function ruleId(kind, demoId) {
  if (streamId === demoStream && demoId) return demoId;
  const hex = createHash('sha256')
    .update(gameId + ':' + streamId + ':' + kind)
    .digest('hex');
  return (
    hex.slice(0, 8) +
    '-' +
    hex.slice(8, 12) +
    '-8' +
    hex.slice(13, 16) +
    '-8' +
    hex.slice(17, 20) +
    '-' +
    hex.slice(20, 32)
  );
}

const rules = [
  {
    id: ruleId('like', '4d1c8949-5d89-4293-9ea4-bb93be862ccb'),
    name: 'Signal Catch · likes add points',
    eventType: 'like',
    streamId,
    actions: [{ actionType: 'add_score', gameId, parameters: { amount: 2 } }],
  },
  {
    id: ruleId('gift', '69261c38-041d-405f-b29f-5c2401fe8dad'),
    name: 'Signal Catch · gifts queue a bonus',
    eventType: 'gift',
    streamId,
    actions: [{ actionType: 'spawn_entity', gameId, parameters: { entityType: 'bonus' } }],
  },
  ...['left', 'center', 'right'].map((lane) => ({
    id: ruleId(lane),
    name: 'Signal Catch · chat chooses ' + lane,
    eventType: 'comment',
    streamId,
    conditions: { field: 'payload.text', operator: 'in', value: [lane, '!' + lane] },
    actions: [
      { actionType: 'custom_game_event', gameId, parameters: { name: 'select_lane', lane } },
    ],
  })),
];

async function request(path, method = 'GET', payload, allowMissing = false) {
  const response = await fetch(base + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(payload && { 'Content-Type': 'application/json' }),
    },
    ...(payload && { body: JSON.stringify(payload) }),
    signal: globalThis.AbortSignal.timeout(8000),
  });
  if (allowMissing && response.status === 404) return undefined;
  if (!response.ok) throw new Error(method + ' ' + path + ' returned HTTP ' + response.status);
  return response.json();
}

async function setup() {
  if (!token || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Supply API_TOKEN and a valid PORT for the local LivePlay instance.');
  }
  if (streamId !== demoStream && !/^[1-9]\d{0,29}$/.test(streamId)) {
    throw new Error(
      'SIGNAL_CATCH_STREAM_ID must be the numeric TikTok room ID shown in the dashboard.',
    );
  }
  const gamePath = '/games/' + gameId;
  const installed = await request(gamePath, 'GET', undefined, true);
  if (installed && (installed.version !== '1.0.0' || !installed.enabled)) {
    throw new Error('The existing Signal Catch registration must be enabled and on version 1.0.0.');
  }
  if (!installed) {
    await request('/games', 'POST', { id: gameId, name: 'Signal Catch', version: '1.0.0' });
  }
  const capabilities = (await request(gamePath + '/capabilities')).items;
  for (const [type, parameters] of [
    ['add_score', { amount: { type: 'integer', required: true, min: 1, max: 10 } }],
    ['spawn_entity', { entityType: { type: 'string', required: true, enum: ['bonus'] } }],
    [
      'custom_game_event',
      {
        name: { type: 'string', required: true, enum: ['select_lane'] },
        lane: { type: 'string', required: true, enum: ['left', 'center', 'right'] },
      },
    ],
  ]) {
    if (!capabilities.some((entry) => entry.actionType === type)) {
      await request(gamePath + '/capabilities/' + type, 'PUT', { parameters });
    }
  }
  for (const rule of rules) {
    if (!(await request('/triggers/' + rule.id, 'GET', undefined, true))) {
      await request('/triggers', 'POST', rule);
    }
  }

  const sessionPath = '/game-sessions';
  const existing = async (state) => {
    let before;
    do {
      const page = await request(
        sessionPath +
          '?gameId=' +
          gameId +
          '&state=' +
          state +
          '&limit=100' +
          (before ? '&before=' + encodeURIComponent(before) : ''),
      );
      const matching = page.items.find((item) => item.streamId === streamId);
      if (matching) return matching;
      before = page.nextBefore;
    } while (before);
    return undefined;
  };
  const session =
    (await existing('active')) ??
    (await existing('recovering')) ??
    (await existing('created')) ??
    (await request(sessionPath, 'POST', { gameId, streamId }));
  if (session.state !== 'active') await request(sessionPath + '/' + session.id + '/start', 'POST');
  const issued = await request(sessionPath + '/' + session.id + '/credentials', 'POST', {
    expiresInSeconds: 3600,
    label: 'Signal Catch',
  });
  console.log(
    JSON.stringify(
      { sessionId: session.id, credentialId: issued.id, credential: issued.credential, streamId },
      null,
      2,
    ),
  );
}

try {
  await setup();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Signal Catch setup failed.');
  process.exitCode = 1;
}
