import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const baseUrl = process.env['SMOKE_BASE_URL'] ?? 'http://127.0.0.1:8787';
const token = process.env['SMOKE_TOKEN'];
assert.ok(token, 'SMOKE_TOKEN is required');

for (const [path, expected] of [
  ['/health', 200],
  ['/ready', 200],
  ['/api/v1/status', 401],
]) {
  const response = await fetch(`${baseUrl}${path}`);
  assert.equal(response.status, expected, `${path} status`);
  console.log(`${path}: ${response.status}`);
}

for (const path of ['/api/v1/status', '/api/v1/metrics']) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200, `${path} authenticated status`);
  console.log(`${path} (authenticated): ${response.status}`);
}

const socket = io(baseUrl, {
  transports: ['websocket'],
  auth: {
    token,
    handshake: {
      protocolVersion: '1.0.0',
      client: {
        clientId: 'smoke-client',
        clientName: 'Smoke test',
        clientVersion: '0.1.0',
        capabilities: ['heartbeat'],
      },
    },
  },
});

try {
  const welcome = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Socket.IO welcome timed out')), 5000);
    socket.once('server:welcome', (message) => {
      clearTimeout(timeout);
      resolve(message);
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
  assert.equal(welcome.protocolVersion, '1.0.0');
  const heartbeat = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Socket.IO heartbeat timed out')), 5000);
    socket.emit(
      'client:heartbeat',
      { protocolVersion: '1.0.0', timestamp: new Date().toISOString() },
      (message) => {
        clearTimeout(timeout);
        resolve(message);
      },
    );
  });
  assert.equal(heartbeat.valid, true);
  console.log('Socket.IO authenticated handshake and heartbeat: passed');
} finally {
  socket.close();
}
