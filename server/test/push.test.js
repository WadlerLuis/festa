import { createECDH, randomBytes } from 'node:crypto';
import http from 'node:http';
import ece from 'http_ece';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { connectDb, disconnectDb } from '../src/db.js';
import { BROADCAST } from '../src/engine/messages.js';
import { PushDevice } from '../src/models/index.js';
import { PushService } from '../src/services/push.js';

const silent = { info() {}, warn() {}, error() {} };
const oid = () => new mongoose.Types.ObjectId();

let server;
let base;
let received = [];
let replies = [];
beforeAll(async () => {
  await connectDb(inject('mongoUri'), 't_push');
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(replies.shift() ?? 201).end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  server.close();
  await disconnectDb();
});
beforeEach(() => {
  received = [];
  replies = [];
});

/** Um celular de verdade, com as próprias chaves: só ele consegue ler o aviso. */
function phone(name) {
  const ecdh = createECDH('prime256v1');
  const auth = randomBytes(16);
  const subscription = {
    endpoint: `${base}/${name}`,
    keys: { p256dh: ecdh.generateKeys('base64url'), auth: auth.toString('base64url') },
  };
  const read = () =>
    received
      .filter((r) => r.path === `/${name}`)
      .map((r) => JSON.parse(ece.decrypt(r.body, { version: 'aes128gcm', privateKey: ecdh, authSecret: auth.toString('base64url') })));
  return { subscription, read };
}

async function service(extra) {
  const changes = [];
  const push = new PushService({
    appBaseUrl: 'https://festa.test',
    log: silent,
    isAllowed: () => true,
    retryMs: [1, 1],
    onChange: (roomId) => changes.push(roomId),
    ...extra,
  });
  await push.init();
  return Object.assign(push, { changes });
}
const newRoom = () => ({ _id: oid(), code: 'ABC23' });
const personIn = (room, realName) => ({ _id: oid(), roomId: room._id, realName });
const wave = (people, kind, key = kind) => people.map((player) => ({ player, kind, wave: `${player.roomId}:${key}` }));

describe('avisos no celular', () => {
  it('chega o mesmo texto genérico para todos que ligaram', async () => {
    const push = await service();
    const room = newRoom();
    const people = ['Lia', 'Max', 'Noa'].map((n) => personIn(room, n));
    const [a, b] = [phone('lia'), phone('max')];
    await push.subscribe(people[0], a.subscription);
    await push.subscribe(people[1], b.subscription);
    await push.enqueue(room, wave(people, 'NEWS'));
    await push.idle;
    expect(received).toHaveLength(2);
    expect(a.read()).toEqual([{ title: '🎯 Nova missão em breve!', body: 'Abra o app para não perder o prazo.', url: '/room/ABC23' }]);
    expect(b.read()).toEqual(a.read());
    expect(received[0].headers).toMatchObject({ urgency: 'high', topic: 'novidade', ttl: '3600' });
    expect(received[0].headers.authorization).toContain(push.publicKey);
  });

  it('nenhum aviso cita nome, papel ou resultado', () => {
    for (const { title, text } of Object.values(BROADCAST)) {
      expect(`${title} ${text}`).not.toMatch(/eliminad|morreu|caçador|vítima|médico|sabotador|impostor|detetive/i);
    }
  });

  it('dois avisos juntos viram um só, e o mesmo aviso não se repete', async () => {
    const push = await service();
    const room = newRoom();
    const person = personIn(room, 'Lia');
    const cel = phone('juntos');
    await push.subscribe(person, cel.subscription);
    const both = [...wave([person], 'NEWS'), ...wave([person], 'FINISHED')];
    await push.enqueue(room, both);
    await push.idle;
    await push.enqueue(room, both);
    await push.idle;
    expect(cel.read().map((n) => n.title)).toEqual(['🏁 O jogo acabou!']);
  });

  it('quem desinstalou sai da lista; falha passageira tenta de novo; recusa não insiste', async () => {
    const push = await service();
    const room = newRoom();
    const person = personIn(room, 'Lia');
    const send = async (name, codes) => {
      received = [];
      replies = codes;
      await push.subscribe(person, phone(name).subscription);
      await push.enqueue(room, wave([person], 'NEWS', name));
      await push.idle;
      const left = await PushDevice.countDocuments({ endpoint: `${base}/${name}` });
      await PushDevice.deleteMany({ playerId: person._id });
      return [received.length, left];
    };
    expect(await send('sumiu', [410])).toEqual([1, 0]);
    expect(await send('caiu', [503, 429, 201])).toEqual([3, 1]);
    expect(await send('recusou', [403])).toEqual([1, 1]);
  });

  it('um aparelho recebe só os avisos de quem está usando o app nele', async () => {
    const push = await service();
    const [one, two] = [newRoom(), newRoom()];
    const [ana, bia] = [personIn(one, 'Ana'), personIn(two, 'Bia')];
    const cel = phone('dividido');
    await push.subscribe(ana, cel.subscription);
    await push.subscribe(ana, cel.subscription);
    expect(push.changes).toEqual([String(one._id)]); // renovar não incomoda a sala
    await push.subscribe(bia, cel.subscription);
    await push.enqueue(one, wave([ana], 'NEWS'));
    await push.enqueue(two, wave([bia], 'ROLES'));
    await push.idle;
    expect(cel.read().map((n) => n.title)).toEqual(['🎭 Os papéis mudaram!']);

    await push.unsubscribe(ana, cel.subscription); // já não é dela
    expect(await PushDevice.countDocuments({ playerId: bia._id })).toBe(1);
    await push.unsubscribe(bia, cel.subscription);
    expect(await PushDevice.countDocuments({ playerId: bia._id })).toBe(0);
  });

  it('ao ligar, a pessoa recebe um aviso de confirmação na hora', async () => {
    const push = await service();
    const room = newRoom();
    const cel = phone('confirma');
    await push.subscribe(personIn(room, 'Lia'), { ...cel.subscription, welcome: true });
    await push.idle;
    expect(cel.read()[0].title).toBe('🔔 Avisos ligados');
  });

  it('só aceita os serviços de aviso dos navegadores', async () => {
    const push = await service({ isAllowed: undefined });
    const room = newRoom();
    const person = personIn(room, 'Lia');
    const { keys } = phone('x').subscription;
    const good = ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/a', 'https://wns2-by3p.notify.windows.com/a'];
    for (const endpoint of good) await push.subscribe(person, { endpoint, keys });
    const bad = [
      'http://fcm.googleapis.com/a',
      'https://127.0.0.1/a',
      'https://fcm.googleapis.com.outro.com/a',
      'https://fcm.googleapis.com@10.0.0.1/a',
      'https://fcm.googleapis.com:8443/a',
      'file:///etc/passwd',
      'nada',
      { $gt: '' },
      undefined,
    ];
    for (const endpoint of bad) await expect(push.subscribe(person, { endpoint, keys })).rejects.toMatchObject({ code: 'INVALID_DEVICE' });
    await expect(push.subscribe(person, { endpoint: good[0], keys: { p256dh: 'curta', auth: keys.auth } })).rejects.toMatchObject({ code: 'INVALID_DEVICE' });
    await expect(push.subscribe(person, { endpoint: good[0] })).rejects.toMatchObject({ code: 'INVALID_DEVICE' });
  });

  it('as chaves sobrevivem a um restart do servidor', async () => {
    const [before, after] = [await service(), await service()];
    expect(before.publicKey).toHaveLength(87);
    expect(after.publicKey).toBe(before.publicKey);
  });

  it('com o serviço de avisos fora do ar, o jogo não percebe', async () => {
    const push = await service();
    const room = newRoom();
    const person = personIn(room, 'Lia');
    const { keys } = phone('x').subscription;
    await push.subscribe(person, { endpoint: 'http://127.0.0.1:9/a', keys });
    await push.enqueue(room, wave([person], 'NEWS'));
    await push.idle;
    expect(await PushDevice.countDocuments({ playerId: person._id })).toBe(1);
  });
});
