// ORIGENES: con la lista puesta, solo esas páginas pueden conectarse.
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import assert from 'node:assert/strict';

const PORT = 3996;
const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: String(PORT), ORIGENES: 'https://thirom10.github.io' }, stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('escuchando')) res(); }));
const tryOrigin = (origin) => new Promise((resolve) => {
  const s = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { origin } });
  s.on('connect', () => { s.close(); resolve(true); });
  s.on('connect_error', () => { s.close(); resolve(false); });
});
try {
  assert.equal(await tryOrigin('https://thirom10.github.io'), true, 'la página de Pages entra');
  assert.equal(await tryOrigin('https://otra-pagina.com'), false, 'otra página no');
  console.log('origenes.test: OK');
} finally { server.kill(); }
