const token = process.env['API_TOKEN'];
const port = Number(process.env['PORT'] ?? '8787');
const gameId = 'signal-catch';
const streamId = 'signal-catch-demo';
const base = 'http://127.0.0.1:' + port + '/api/v1';
const rules = [
  {
    id: '4d1c8949-5d89-4293-9ea4-bb93be862ccb',
    name: 'Signal Catch demo · likes add points',
    eventType: 'like',
    streamId,
    actions: [{ actionType: 'add_score', gameId, parameters: { amount: 2 } }],
  },
  {
    id: '69261c38-041d-405f-b29f-5c2401fe8dad',
    name: 'Signal Catch demo · gifts queue a bonus',
    eventType: 'gift',
    streamId,
    actions: [{ actionType: 'spawn_entity', gameId, parameters: { entityType: 'bonus' } }],
  },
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
    label: 'Signal Catch demo',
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
