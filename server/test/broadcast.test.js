/**
 * O WhatsApp sai do número de alguém que também joga e vê tudo o que envia.
 * Estes testes garantem que nada ali serve de pista.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Player, WhatsappMessage } from '../src/models/index.js';
import { HOUR, MIN, createWorld, player, room, startGame, strike } from './helpers.js';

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
    await e.falseAlarm(p[4], p[2]);
    await strike(world, roomId, p[0]);
    await e.respond(p[1], 'CONTEST');
    await e.submitProof(p[0], 'Foi na cozinha, perto da geladeira');
    await e.verdict(p[1], 'OATH');
    await strike(world, roomId, p[2]); // bate no escudo
    await strike(world, roomId, p[4]);
    await e.respond(p[5], 'ACCEPT');
    await e.leave(p[3]);
    for (let i = 0; i < 60; i += 1) {
      world.clock.advance(40 * MIN);
      await e.tick(roomId);
    }
    expect((await room(roomId)).status).toBe('FINISHED');

    const people = await Player.find({ roomId }).lean();
    const messages = await all(roomId);
    expect(new Set(messages.map((m) => m.kind))).toEqual(new Set(['STARTED', 'NEWS', 'ROLES', 'FINAL_STRETCH', 'FINISHED']));
    expect(new Set(messages.map((m) => m.body)).size).toBe(5);
    const text = messages.map((m) => m.body).join('\n');
    for (const x of people) {
      expect(text).not.toContain(x.realName);
      expect(text).not.toContain(x.token);
    }
    expect(text).not.toMatch(/\/j\/|elimin|venceu|alvo|médico|detetive|sabotador|sobrevivente|juramento|contest|fantasma/i);

    // Fantasmas recebem como todo mundo. Só quem saiu por W.O. para de receber.
    for (const wave of await waves(roomId)) {
      const everyone = wave.length === 6;
      const allButQuitter = wave.length === 5 && !wave.some((m) => String(m.playerId) === String(p[3]));
      expect(everyone || allButQuitter).toBe(true);
    }
  });

  it('entrar na sala não dispara nada', async () => {
    const { room: r } = await world.engine.createRoom({ realName: 'Nina', whatsapp: '65977770001' });
    await world.engine.joinRoom(r.code, { realName: 'Otto', whatsapp: '65977770002' });
    await world.engine.joinRoom(r.code, { realName: 'Otto', whatsapp: '65977770002' });
    expect(await all(r._id)).toHaveLength(0);
  });

  it('agrupa pedidos próximos: no máximo um aviso a cada 15 min', async () => {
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
    expect((await waves(roomId)).some((w) => w[0].kind === 'NEWS' && w[0].nextAttemptAt.getTime() >= alertAt)).toBe(true);
    expect((await player(p[1])).status).toBe('ALIVE');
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
    // Às 8h os papéis também mudam: os dois motivos viram um aviso só.
    expect((await waves(roomId)).map((w) => w[0].kind)).toEqual(['STARTED', 'ROLES']);
  });
});
