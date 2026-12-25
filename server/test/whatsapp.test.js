import http from 'node:http';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { connectDb, disconnectDb } from '../src/db.js';
import { Player, WhatsappMessage } from '../src/models/index.js';
import { loadDelivery } from '../src/engine/delivery.js';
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
      const [status, body] = [replies.shift() ?? 201].flat();
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(body ?? '{}');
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

  it('no fim do jogo, manda a imagem do pódio para todos', async () => {
    const roomId = new mongoose.Types.ObjectId();
    const people = await Player.create(
      ['Bia Souza', 'Conceição 🎉', 'Davi', 'Edu'].map((realName, i) => ({ roomId, token: `t${i}`, realName, whatsapp: `556599999000${i}`, kills: 3 - i, placement: i < 3 ? i + 1 : undefined })),
    );
    const clock = fakeClock();
    const messages = people.map((x) => ({ player: x, kind: 'FINISHED', dedupeKey: `fim:${x._id}` }));
    const s = service(clock, { appName: 'Círculo' });
    s.kick = () => {};
    replies = [201, 400, 201, 201, 201];
    await s.enqueue({ _id: roomId, code: 'ABC23' }, messages, clock());
    await s.drain();
    expect(requests[0].url).toBe('/message/sendMedia/festa%201');
    expect(requests[0].body).toMatchObject({ number: '5565999990000', mediatype: 'image', mimetype: 'image/png' });
    expect(Buffer.from(requests[0].body.media, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(requests[0].body.caption).toContain('O jogo acabou');
    // A segunda imagem foi recusada: a pessoa recebe pelo menos o texto.
    expect(requests.map((r) => r.url.split('/')[2])).toEqual(['sendMedia', 'sendMedia', 'sendText', 'sendMedia', 'sendMedia']);
    expect(requests[2].body.text).toContain('O jogo acabou');
    expect(new Set(requests.filter((r) => r.body.media).map((r) => r.body.media)).size).toBe(1);
    expect(await WhatsappMessage.countDocuments({ roomId, status: 'SENT' })).toBe(4);
  }, 20_000);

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

});

describe('quando o WhatsApp falha', () => {
  const people = Array.from({ length: 3 }, (_, i) => ({ _id: new mongoose.Types.ObjectId(), realName: `P${i}`, whatsapp: `556599999100${i}` }));
  let seq = 0;
  /** Um aviso para a sala inteira, como o motor manda. */
  const wave = async (s, clock, r) => {
    seq += 1;
    const messages = people.map((x) => ({ player: x, kind: 'NEWS', wave: `${r._id}:${seq}`, dedupeKey: `${r._id}:${seq}:${x._id}` }));
    await s.enqueue(r, messages, clock());
    await s.drain();
    return messages;
  };
  const quiet = (clock, extra) => {
    const calls = [];
    const s = service(clock, { onDelivery: (roomId) => calls.push(roomId), ...extra });
    s.kick = () => {};
    return Object.assign(s, { calls });
  };
  const newRoom = () => ({ _id: new mongoose.Types.ObjectId(), code: 'ABC23' });
  const NO_WHATSAPP = [400, '{"response":{"message":[{"exists":false,"number":"1"}]}}'];

  it('sem as credenciais, o servidor sobe e o anfitrião fica sabendo', async () => {
    const clock = fakeClock();
    const s = quiet(clock, { apiKey: '' });
    const r = newRoom();
    expect(s.mode).toBe('OFF');
    await wave(s, clock, r);
    expect(requests).toHaveLength(0);
    const { total, sent, problems } = await loadDelivery(r._id);
    expect([total, sent, problems.length]).toEqual([3, 0, 3]);
    expect(problems[0].reason).toBe('CONFIG');
    expect(s.calls).toContain(String(r._id));
    expect(await s.sendTest(r, player)).toMatchObject({ ok: false, error: expect.stringContaining('EVOLUTION_API_KEY') });
  });

  it('número sem WhatsApp não atrapalha os outros', async () => {
    const clock = fakeClock();
    const s = quiet(clock);
    const r = newRoom();
    replies = [201, NO_WHATSAPP, 201];
    await wave(s, clock, r);
    const d = await loadDelivery(r._id);
    expect(d).toMatchObject({ total: 3, sent: 2 });
    expect(d.problems.map((p) => [p.name, p.reason])).toEqual([['P1', 'NUMBER']]);
  }, 15_000);

  it('com a Evolution fora do ar, uma tentativa vale por todas, e depois tudo sai', async () => {
    const clock = fakeClock();
    const s = quiet(clock, { apiUrl: 'http://127.0.0.1:9' });
    const r = newRoom();
    await wave(s, clock, r);
    let rows = await WhatsappMessage.find({ roomId: r._id }).lean();
    expect(rows.map((m) => [m.status, m.tries, m.reason])).toEqual(Array(3).fill(['QUEUED', 1, 'DOWN']));
    // Uma falha só ainda não preocupa ninguém.
    expect((await loadDelivery(r._id)).problems).toHaveLength(0);
    clock.advance(11_000);
    await s.drain();
    expect((await loadDelivery(r._id)).problems).toHaveLength(3);

    s.apiUrl = apiUrl;
    clock.advance(31_000);
    await s.drain();
    rows = await WhatsappMessage.find({ roomId: r._id }).lean();
    expect(rows.map((m) => m.status)).toEqual(['SENT', 'SENT', 'SENT']);
    expect(await loadDelivery(r._id)).toMatchObject({ sent: 3, problems: [] });
  }, 15_000);

  it('a imagem do pódio sobrevive a uma queda no fim do jogo', async () => {
    const clock = fakeClock();
    const s = quiet(clock, { apiUrl: 'http://127.0.0.1:9' });
    const r = newRoom();
    const winner = await Player.create({ roomId: r._id, token: 'vence', realName: 'Lia', whatsapp: '5565999992000', placement: 1 });
    await s.enqueue(r, [{ player: winner, kind: 'FINISHED', wave: `${r._id}:fim`, dedupeKey: `${r._id}:fim:1` }], clock());
    for (const wait of [0, 11_000, 31_000]) {
      clock.advance(wait);
      await s.drain();
    }
    s.apiUrl = apiUrl;
    clock.advance(91_000);
    await s.drain();
    expect(requests.map((q) => q.url.split('/')[2])).toEqual(['sendMedia']);
    expect(await loadDelivery(r._id)).toMatchObject({ sent: 1, problems: [] });
  }, 15_000);

  it('depois de uma queda, chega só o aviso mais novo', async () => {
    const clock = fakeClock();
    const s = quiet(clock, { apiUrl: 'http://127.0.0.1:9' });
    const r = newRoom();
    const old = await wave(s, clock, r);
    // Repetir o mesmo aviso (como faz um tick depois de uma queda) não o cancela.
    await s.enqueue(r, old, clock());
    expect(await WhatsappMessage.countDocuments({ roomId: r._id, status: 'QUEUED' })).toBe(3);
    clock.advance(60_000);
    s.apiUrl = apiUrl;
    await wave(s, clock, r);
    expect(requests).toHaveLength(3);
    expect(await WhatsappMessage.countDocuments({ roomId: r._id, wave: old[0].wave, status: 'EXPIRED' })).toBe(3);
  }, 15_000);

  it('o anfitrião pode tentar de novo, só para quem não recebeu', async () => {
    const clock = fakeClock();
    const s = quiet(clock);
    const r = newRoom();
    await s.retry(r._id); // sem nenhum aviso ainda, não faz nada
    replies = [201, 401];
    await wave(s, clock, r);
    expect(requests).toHaveLength(2);
    expect((await loadDelivery(r._id)).problems.map((p) => p.name)).toEqual(['P1', 'P2']);
    await s.retry(r._id);
    await s.drain();
    expect(requests.slice(2).map((q) => q.body.number)).toEqual([people[1].whatsapp, people[2].whatsapp]);
    expect(await loadDelivery(r._id)).toMatchObject({ sent: 3, problems: [] });
  }, 15_000);
});
