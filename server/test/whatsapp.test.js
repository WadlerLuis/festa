import http from 'node:http';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { connectDb, disconnectDb } from '../src/db.js';
import { WhatsappMessage } from '../src/models/index.js';
import { WhatsappService } from '../src/services/whatsapp.js';
import { MIN, fakeClock } from './helpers.js';

const silent = { info() {}, warn() {}, error() {} };
const room = { _id: new mongoose.Types.ObjectId(), code: 'ABC23' };
const player = { _id: new mongoose.Types.ObjectId(), realName: 'Lia', whatsapp: '5565999990000', token: 'tok', roomId: room._id };
let evolution;
let requests;
let replies;
let apiUrl;

beforeAll(async () => {
  await connectDb(inject('mongoUri'), 't_whatsapp');
  evolution = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, apikey: req.headers.apikey, body: JSON.parse(raw) });
      res.writeHead(replies.shift() ?? 201, { 'Content-Type': 'application/json' }).end('{}');
    });
  });
  await new Promise((r) => evolution.listen(0, r));
  apiUrl = `http://127.0.0.1:${evolution.address().port}`;
});
afterAll(async () => {
  evolution.close();
  await disconnectDb();
});
beforeEach(async () => {
  requests = [];
  replies = [];
  await WhatsappMessage.deleteMany({});
});

const service = (clock, extra) =>
  new WhatsappService({ mock: false, apiUrl, apiKey: 'segredo', instance: 'festa 1', appBaseUrl: 'https://festa.test', clock, log: silent, ...extra });
const message = (dedupeKey) => ({ player, kind: 'NEWS', dedupeKey });
const queue = (key, clock) =>
  WhatsappMessage.create({ roomId: room._id, playerId: player._id, to: player.whatsapp, kind: 'TEST', body: 'Olá', nextAttemptAt: clock(), expiresAt: new Date(+clock() + 60 * MIN), dedupeKey: key });

describe('Evolution API', () => {
  it('envia no formato da v2, com o link comum da sala', async () => {
    const result = await service(fakeClock()).sendTest(room, player);
    expect(result).toEqual({ ok: true, mock: false, error: null });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST', url: '/message/sendText/festa%201', apikey: 'segredo', body: { number: '5565999990000' } });
    expect(requests[0].body.text).toContain('https://festa.test/room/ABC23');
    expect(requests[0].body.text).not.toContain(player.token);
  });

  it('usa o formato antigo quando a versão é 1', async () => {
    await service(fakeClock(), { apiVersion: '1' }).sendTest(room, player);
    expect(requests[0].body.textMessage.text).toContain('https://festa.test/room/ABC23');
  });

  it('erro temporário tenta de novo depois; erro de chave desiste', async () => {
    const clock = fakeClock();
    const s = service(clock);
    replies = [500, 201];
    await queue('a', clock);
    await s.drain();
    expect(await WhatsappMessage.findOne({ dedupeKey: 'a' }).lean()).toMatchObject({ status: 'QUEUED', tries: 1 });
    await s.drain();
    expect(requests).toHaveLength(1);
    clock.advance(11_000);
    await s.drain();
    expect((await WhatsappMessage.findOne({ dedupeKey: 'a' }).lean()).status).toBe('SENT');

    replies = [401];
    expect(await s.sendTest(room, player)).toMatchObject({ ok: false, error: expect.stringContaining('chave') });
  });

  it('não duplica avisos e descarta os vencidos', async () => {
    const clock = fakeClock();
    const s = service(clock, { mock: true });
    s.kick = () => {};
    await s.enqueue(room, [message('x'), message('y')], clock());
    await s.enqueue(room, [message('x'), message('z')], clock());
    expect(await WhatsappMessage.countDocuments()).toBe(3);
    clock.advance(61 * MIN);
    await s.drain();
    expect(await WhatsappMessage.countDocuments({ status: 'EXPIRED' })).toBe(3);
  });

  it('exige as credenciais fora do mock', () => {
    expect(() => service(fakeClock(), { apiKey: '' })).toThrow('EVOLUTION_API_KEY');
  });
});
