/**
 * O WhatsApp sai do número de alguém que também joga e vê tudo o que envia.
 * Estes testes garantem que nada ali serve de pista.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Player, WhatsappMessage } from '../src/models/index.js';
import { HOUR, MIN, createWorld, player, room, startGame, strike, viewOf } from './helpers.js';

let world;
beforeAll(async () => {
  world = await createWorld('t_broadcast');
});
afterAll(() => world.close());

const all = (roomId) => WhatsappMessage.find({ roomId }).sort({ _id: 1 }).lean();
/** Agrupa por aviso: a chave é igual para todos, só muda o id do jogador no fim. */
const waves = async (roomId) => [...Map.groupBy(await all(roomId), (m) => m.dedupeKey.replace(/:[^:]+$/, '')).values()];
const quiet = { whatsappNewMissions: false };

describe('avisos por WhatsApp', () => {
  it('são idênticos para todos e não entregam nada, do início ao fim da partida', async () => {
    const { roomId, p } = await startGame(world, 6, { roles: { 3: ['MEDIC', 1], 4: ['SABOTEUR', 2] } });
    const e = world.engine;
    await e.alarm(p[4], p[2]);
    await strike(world, roomId, p[0]);
    await e.respond(p[1], 'CONTEST');
    await e.submitProof(p[0], 'Foi na cozinha, perto da geladeira');
    await e.verdict(p[1], 'OATH');
    await Player.updateOne({ _id: p[2] }, { $set: { targetId: p[3] } });
    await strike(world, roomId, p[2]); // bate no escudo
    await strike(world, roomId, p[4]);
    await e.respond(p[5], 'ACCEPT');
    await e.leave(p[3]);
    for (let i = 0; i < 100; i += 1) {
      world.clock.advance(20 * MIN);
      await e.tick(roomId);
      // Alguém cumpre uma missão de vez em quando, para as rodadas andarem.
      const [x] = await Player.find({ roomId, status: 'ALIVE' }).lean();
      if (x && i % 8 === 0) await e.claimKill(x._id).catch(() => {});
    }
    expect((await room(roomId)).status).toBe('FINISHED');

    const people = await Player.find({ roomId }).lean();
    const messages = await all(roomId);
    expect(new Set(messages.map((m) => m.kind))).toEqual(new Set(['STARTED', 'NEWS', 'CLOCK', 'ROUND', 'ROLES', 'FINAL_STRETCH', 'FINISHED']));
    expect(new Set(messages.map((m) => m.body)).size).toBe(new Set(messages.map((m) => m.kind)).size);
    const text = messages.map((m) => m.body).join('\n');
    for (const x of people) {
      expect(text).not.toContain(x.realName);
      expect(text).not.toContain(x.token);
    }
    expect(text).not.toMatch(/\/j\/|elimin|venceu|alvo|médico|detetive|sabotador|sobrevivente|juramento|contest|fantasma/i);

    // O app guarda os mesmos avisos, iguais para todos, até para quem já saiu.
    const kinds = (await waves(roomId)).map((w) => w[0].kind);
    const { bulletins } = await room(roomId);
    expect(bulletins.map((b) => b.kind)).toEqual(kinds.slice(-30));
    const seen = await Promise.all(p.map(async (x) => (await viewOf(world, roomId, x)).bulletins));
    for (const list of seen) expect(list).toEqual(seen[0]);
    expect(seen[0][0].title).toBe('O jogo acabou!');

    // Fantasmas recebem como todo mundo. Só quem saiu por W.O. para de receber.
    for (const wave of await waves(roomId)) {
      const everyone = wave.length === 6;
      const allButQuitter = wave.length === 5 && !wave.some((m) => String(m.playerId) === String(p[3]));
      expect(everyone || allButQuitter).toBe(true);
    }
  });

  it('só o anfitrião vê quem ficou sem a mensagem; a própria pessoa também fica sabendo', async () => {
    const { roomId, hostId, p } = await startGame(world, 4);
    const other = p.find((x) => String(x) !== String(hostId));
    // O entregador ainda pode estar gravando: a falha simulada vem depois dele.
    while (await WhatsappMessage.exists({ roomId, status: 'QUEUED' })) await new Promise((r) => setTimeout(r, 10));
    await WhatsappMessage.updateOne({ roomId, playerId: other }, { $set: { status: 'FAILED', reason: 'NUMBER' } });
    const { realName } = await player(other);
    const host = (await viewOf(world, roomId, hostId)).whatsapp;
    expect(host.delivery).toMatchObject({ title: 'O jogo começou!', total: 4, problems: [{ name: realName, reason: 'NUMBER', push: false }] });
    expect(host.delivery.body).toContain('/room/');
    for (const x of p) {
      const { whatsapp } = await viewOf(world, roomId, x);
      expect(whatsapp.missedMe).toBe(String(x) === String(other));
      if (String(x) !== String(hostId)) expect(whatsapp.delivery).toBeNull();
    }
  });

  it('entrar na sala não dispara nada', async () => {
    const { room: r } = await world.engine.createRoom({ realName: 'Nina', whatsapp: '65977770001' });
    await world.engine.joinRoom(r.code, { realName: 'Otto', whatsapp: '65977770002' });
    await world.engine.joinRoom(r.code, { realName: 'Otto', whatsapp: '65977770002' });
    expect(await all(r._id)).toHaveLength(0);
  });

  it('agrupa pedidos próximos: cerca de um aviso a cada 15 min', async () => {
    const { roomId, p } = await startGame(world, 8, { settings: quiet });
    await world.engine.tick(roomId);
    for (const x of [p[0], p[2], p[4], p[6]]) await strike(world, roomId, x); // 11 min cada
    const times = (await waves(roomId)).map((w) => w[0].nextAttemptAt.getTime());
    expect(times.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < times.length; i += 1) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(15 * MIN);
  });

  it('a vítima é avisada bem antes do prazo dela acabar', async () => {
    const { roomId, p } = await startGame(world, 4, { settings: { ...quiet, responseTimeoutMin: 10 } });
    await world.engine.leave(p[3]); // gera um aviso logo antes
    await world.engine.tick(roomId);
    await strike(world, roomId, p[0]);
    const alertAt = world.clock().getTime();
    for (let i = 0; i < 5; i += 1) {
      world.clock.advance(MIN);
      await world.engine.tick(roomId);
    }
    expect((await waves(roomId)).some((w) => w[0].kind === 'CLOCK' && w[0].nextAttemptAt.getTime() >= alertAt)).toBe(true);
    expect((await player(p[1])).caught).toBe(0);
  });

  it('ninguém é acordado: durante a soneca o aviso espera', async () => {
    world.clock.set('2026-12-26T01:00:00-04:00');
    const { roomId, p } = await startGame(world, 4, {
      settings: { ...quiet, sleepWindowEnabled: true, sleepStartHour: 2, sleepEndHour: 8 },
    });
    world.clock.set('2026-12-26T03:00:00-04:00');
    await strike(world, roomId, p[0]);
    world.clock.advance(3 * HOUR);
    await world.engine.tick(roomId);
    expect((await waves(roomId)).map((w) => w[0].kind)).toEqual(['STARTED']);
    world.clock.set('2026-12-26T08:00:01-04:00');
    await world.engine.tick(roomId);
    // Às 8h os papéis também mudam: tudo vira um aviso só, com o motivo mais urgente.
    expect((await waves(roomId)).map((w) => w[0].kind)).toEqual(['STARTED', 'CLOCK']);
  });
});
