import { io } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { Player, PushDevice, Room } from '../src/models/index.js';
import { startServer } from '../src/server.js';

const silent = { info() {}, warn() {}, error() {} };
let server;
let base;
beforeAll(async () => {
  server = await startServer(
    {
      appName: 'Festa <Teste>',
      port: 0,
      appBaseUrl: 'https://festa.test',
      corsOrigins: ['https://festa.test'],
      mongoUri: inject('mongoUri'),
      mongoDbName: 't_http',
      timezone: 'America/Cuiaba',
      discreetCity: 'Cuiabá',
      schedulerIntervalMs: 5000,
      debugKey: 'chave-de-teste',
      whatsapp: { mock: true },
    },
    { log: silent },
  );
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop());

async function call(method, path, { token, cookie, body, headers } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(cookie && { Cookie: cookie }),
      ...headers,
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
}

let phone = 0;
const guest = (realName) => ({ realName, whatsapp: `6597777${String((phone += 1)).padStart(4, '0')}` });
async function lobby(names) {
  const host = (await call('POST', '/rooms', { body: guest(names[0]) })).json;
  const { code } = host.state.room;
  const others = [];
  for (const n of names.slice(1)) others.push((await call('POST', `/rooms/${code}/join`, { body: guest(n) })).json);
  return { code, host, others };
}

const connect = (token) =>
  new Promise((resolve, reject) => {
    const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false });
    const states = [];
    socket.on('state', (s) => {
      states.push(s);
      if (states.length === 1) resolve({ socket, states });
    });
    socket.on('connect_error', reject);
  });
async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('tempo esgotado');
}

describe('sessão', () => {
  it('entra, recebe cookie e reconecta por token ou por cookie', async () => {
    const created = await call('POST', '/rooms', { body: guest('Ana') });
    expect(created.status).toBe(201);
    const cookie = created.headers.get('set-cookie');
    expect(cookie).toMatch(/Max-Age=604800/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const byToken = await call('GET', '/session', { token: created.json.token });
    expect(byToken.json.state.screen).toBe('LOBBY');
    const byCookie = await call('GET', '/session', { cookie: cookie.split(';')[0] });
    expect(byCookie.json.token).toBe(created.json.token);
    // Atrás do proxy HTTPS, o cookie sai como Secure.
    const viaProxy = await call('GET', '/session', { token: created.json.token, headers: { 'X-Forwarded-Proto': 'https' } });
    expect(viaProxy.headers.get('set-cookie')).toMatch(/Secure/);
  });

  it('mesmo número na mesma sala restaura a sessão', async () => {
    const who = guest('Bia');
    const { json } = await call('POST', '/rooms', { body: who });
    const again = await call('POST', `/rooms/${json.state.room.code}/join`, { body: who });
    expect(again.json.restored).toBe(true);
    expect(again.json.token).toBe(json.token);
  });

  it('60 pessoas no mesmo Wi-Fi entram sem esbarrar no limite de uso', async () => {
    const { code } = await lobby(['Rui']);
    // Cada uma abre o convite, recarrega, erra e tenta de novo.
    for (let i = 0; i < 12; i += 1) {
      const some = await Promise.all(Array.from({ length: 20 }, () => call('GET', `/rooms/${code}`)));
      expect(some.map((r) => r.status)).toEqual(Array(20).fill(200));
    }
    expect((await call('POST', `/rooms/${code}/join`, { body: guest('Sol') })).status).toBe(200);
  });

  it('recusa sessão inválida e entrada malformada', async () => {
    expect((await call('GET', '/session')).status).toBe(401);
    expect((await call('GET', '/session', { token: 'x'.repeat(32) })).status).toBe(401);
    expect((await call('GET', '/rooms/ZZZZZ')).status).toBe(404);
    expect((await call('POST', '/rooms', { body: { realName: { $gt: '' }, whatsapp: { $ne: 1 } } })).status).toBe(400);
    expect((await call('POST', '/kill/claim', {})).status).toBe(401);
  });

  it('nenhum token de outro jogador aparece no estado', async () => {
    const { host, others } = await lobby(['Caio', 'Duda', 'Edu']);
    const { json } = await call('GET', '/session', { token: others[0].token });
    // O único número que a pessoa vê é o dela.
    const text = JSON.stringify(json.state).replace(json.state.me.whatsapp, '');
    for (const secret of [host.token, others[0].token, others[1].token, '5565977']) expect(text).not.toContain(secret);
  });
});

describe('tempo real', () => {
  it('empurra o estado de cada jogador e avisa quem foi removido do lobby', async () => {
    const { code, host, others } = await lobby(['Fabio', 'Gabi', 'Hugo']);
    const h = await connect(host.token);
    const g = await connect(others[0].token);
    expect(h.states[0].room.players).toHaveLength(3);

    const { json: late } = await call('POST', `/rooms/${code}/join`, { body: guest('Iara') });
    await until(() => h.states.at(-1).room.players.length === 4);

    const l = await connect(late.token);
    let gone = false;
    l.socket.on('session:gone', () => {
      gone = true;
    });
    const iara = h.states.at(-1).room.players.find((p) => p.name === 'Iara');
    await call('POST', '/room/kick', { token: host.token, body: { playerId: iara.id } });
    await until(() => gone);

    const start = await call('POST', '/room/start', { token: host.token });
    expect(start.json.state.screen).toBe('ONBOARDING');
    const mine = await until(() => g.states.findLast((s) => s.screen === 'ONBOARDING'));
    expect(mine.me.name).toBe('Gabi');
    expect(mine.target.name).not.toBe('Gabi');
    expect(mine.mission.text).toBeTruthy();
    expect(mine.me.role).toBeTruthy();
    for (const s of [h, g, l]) s.socket.disconnect();
  });

  it('recusa socket sem sessão', async () => {
    await expect(connect('invalido')).rejects.toThrow('NO_SESSION');
  });
});

describe('servidor', () => {
  it('painel de debug exige a chave', async () => {
    const { host } = await lobby(['Joana']);
    await call('POST', '/room/test-whatsapp', { token: host.token });
    expect((await call('GET', '/debug/messages')).status).toBe(403);
    const ok = await call('GET', '/debug/messages', { headers: { 'x-debug-key': 'chave-de-teste' } });
    expect(ok.status).toBe(200);
    expect(ok.json.messages[0]).toMatchObject({ toName: 'Joana', kind: 'TEST' });
    expect(ok.json.messages[0].body).toContain(`https://festa.test/room/${host.state.room.code}`);
  });

  it('CORS só para as origens configuradas; manifest usa o nome do env', async () => {
    const good = await call('GET', '/config', { headers: { Origin: 'https://festa.test' } });
    expect(good.headers.get('access-control-allow-origin')).toBe('https://festa.test');
    const bad = await call('GET', '/config', { headers: { Origin: 'https://outro.site' } });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    const manifest = await (await fetch(`${base}/manifest.webmanifest`)).json();
    expect(manifest.name).toBe('Festa <Teste>');
    expect(manifest.start_url).toBe('/');
    // Instalado no iPhone, o app já abre sabendo a sala. Nada além do código entra ali.
    const start = async (sala) => (await (await fetch(`${base}/manifest.webmanifest?sala=${sala}`)).json()).start_url;
    expect(await start('ABC23')).toBe('/?sala=ABC23');
    expect(await start('%2F%2Fmal')).toBe('/');
  });

  it('a imagem do pódio abre no app para todos, mas só no fim', async () => {
    const { host, others } = await lobby(['Lia', 'Max', 'Noa']);
    await call('POST', '/room/start', { token: host.token });
    const get = (token) => fetch(`${base}/api/room/podium.png`, { headers: { Authorization: `Bearer ${token}` } });
    expect((await get(host.token)).status).toBe(404);
    const [a, b, c] = [host, ...others].map((x) => x.state.me.id);
    await Room.updateOne({ hostPlayerId: a }, { $set: { status: 'FINISHED', winnerId: b } });
    for (const [i, x] of [b, a, c].entries()) await Player.updateOne({ _id: x }, { $set: { placement: i + 1 } });
    for (const x of [host, ...others]) {
      const res = await get(x.token);
      expect(res.headers.get('content-type')).toBe('image/png');
      expect(Buffer.from(await res.arrayBuffer()).subarray(1, 4).toString()).toBe('PNG');
    }
    expect((await get('invalido')).status).toBe(401);
  });

  it('avisos no celular: liga pelo app, e só o anfitrião vê quantos ligaram', async () => {
    const { host, others } = await lobby(['Ugo', 'Vera', 'Yan']);
    expect((await call('GET', '/config')).json.pushKey).toBe(server.push.publicKey);
    const device = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/teste',
      keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') },
    };
    expect((await call('POST', '/push/subscribe', { body: device })).status).toBe(401);
    expect((await call('POST', '/push/subscribe', { token: others[0].token, body: { ...device, endpoint: 'https://10.0.0.1/x' } })).status).toBe(400);
    const on = await call('POST', '/push/subscribe', { token: others[0].token, body: device });
    expect(on.status).toBe(200);
    expect(on.json.state.push).toBeNull();
    const count = async () => (await call('GET', '/session', { token: host.token })).json.state.push;
    expect(await count()).toEqual({ on: 1, total: 3 });
    await call('POST', '/push/unsubscribe', { token: others[0].token, body: device });
    expect(await count()).toEqual({ on: 0, total: 3 });
    expect(await PushDevice.countDocuments({ endpoint: device.endpoint })).toBe(0);
  });

  it('só o anfitrião manda reenviar', async () => {
    const { host, others } = await lobby(['Oto', 'Pia', 'Rui']);
    await call('POST', '/room/start', { token: host.token });
    expect((await call('POST', '/room/whatsapp-retry', { token: others[0].token })).status).toBe(403);
    const { status, json } = await call('POST', '/room/whatsapp-retry', { token: host.token });
    expect(status).toBe(200);
    expect(json.state.whatsapp).toMatchObject({ mode: 'MOCK', delivery: { total: 3 } });
  });

  it('teste de WhatsApp responde com o resultado', async () => {
    const { host } = await lobby(['Karen']);
    const { json } = await call('POST', '/room/test-whatsapp', { token: host.token });
    expect(json.result).toEqual({ ok: true, mock: true, error: null });
  });
});
