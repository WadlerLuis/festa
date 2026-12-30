/** Situações que estragariam uma festa de verdade. Cada teste nasceu de um problema achado. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { missionsSeed } from '../src/data/missionsSeed.js';
import { RULES } from '../src/engine/constants.js';
import { EliminationAttempt, MicroMission, Player, Room } from '../src/models/index.js';
import { HOUR, MIN, createWorld, noticesTo, player, room, sameId, startGame, viewOf } from './helpers.js';

let world;
beforeAll(async () => {
  world = await createWorld('t_resilience');
});
afterAll(() => world.close());

const SLEEP = { sleepWindowEnabled: true, sleepStartHour: 2, sleepEndHour: 8 };
// Em Cuiabá (UTC-4): 20h do dia 24.
const EVENING = new Date('2026-12-25T00:00:00Z');

describe('entrada', () => {
  it('duas pessoas com o mesmo número não caem na mesma conta', async () => {
    const { room: r, player: mom } = await world.engine.createRoom({ realName: 'Maria Souza', whatsapp: '65977770001' });
    const join = (realName) => world.engine.joinRoom(r.code, { realName, whatsapp: '65977770001' });
    await expect(join('Pedrinho')).rejects.toMatchObject({ code: 'WHATSAPP_TAKEN', message: expect.stringContaining('Maria Souza') });
    // A própria pessoa volta, mesmo digitando o nome de outro jeito.
    expect((await join('maria')).player.token).toBe(mom.token);
  });

  it('cada um vê o próprio número, para conferir antes do sorteio', async () => {
    const { roomId, p } = await startGame(world, 3);
    const view = await viewOf(world, roomId, p[0]);
    expect(view.me.whatsapp).toBe((await player(p[0])).whatsapp);
    expect(JSON.stringify(view)).not.toContain((await player(p[1])).whatsapp);
  });

  it('avisa quando a soneca pega o começo ou o fim do jogo', async () => {
    world.clock.set(EVENING);
    const { room: r, player: host } = await world.engine.createRoom({ realName: 'Ana', whatsapp: '65977770011' });
    const forecast = async (settings) => {
      await world.engine.updateSettings(host._id, settings);
      return (await viewOf(world, r._id, host._id)).room.forecast;
    };
    const endsIn = (h) => new Date(+world.clock() + h * HOUR);
    expect(await forecast({ ...SLEEP, endsAt: endsIn(5) })).toMatchObject({ pausedNow: false, pausedAtEnd: false });
    expect(await forecast({ endsAt: endsIn(8) })).toMatchObject({ pausedNow: false, pausedAtEnd: true });
    world.clock.advance(7 * HOUR);
    expect(await forecast({ endsAt: endsIn(12) })).toMatchObject({ pausedNow: true, pausedAtEnd: false });
    expect(await forecast({ sleepWindowEnabled: false })).toMatchObject({ pausedNow: false, pausedAtEnd: false });
  });
});

describe('missões', () => {
  it('há missões diferentes de sobra, até para a sala cheia', () => {
    const count = (c) => missionsSeed.filter((m) => m.category === c).length;
    expect(count('WARMUP')).toBeGreaterThanOrEqual(RULES.MAX_PLAYERS);
    // Missões secundárias não se repetem nem na partida com mais ondas.
    expect(count('MICRO')).toBeGreaterThanOrEqual(1 / RULES.MICRO_INTERVAL_FRACTION / 0.75);
    expect(count('ACCELERATION')).toBeGreaterThanOrEqual(80);
    expect(count('SUDDEN_DEATH')).toBeGreaterThanOrEqual(60);
  });

  it('com 60 pessoas, ninguém começa com a missão de outro', async () => {
    const { roomId } = await startGame(world, 60);
    const all = await Player.find({ roomId }).lean();
    expect(new Set(all.map((x) => x.mission.key)).size).toBe(60);
  }, 30_000);

  it('não marca a missão errada quando ela muda com a confirmação aberta', async () => {
    const { p } = await startGame(world, 4);
    const before = (await player(p[0])).mission.text;
    await Player.updateOne({ _id: p[0] }, { $set: { role: 'SURVIVOR', abilityCharges: 2 } });
    await world.engine.swapMission(p[0]);
    await expect(world.engine.claimKill(p[0], before)).rejects.toMatchObject({ code: 'MISSION_CHANGED' });
    expect(await EliminationAttempt.countDocuments({ hunterId: p[0] })).toBe(0);
    await world.engine.claimKill(p[0], (await player(p[0])).mission.text);
    expect(await EliminationAttempt.countDocuments({ hunterId: p[0] })).toBe(1);
  });
});

describe('soneca', () => {
  it('ninguém acorda Marcado, e a micro-missão da noite vale até de manhã', async () => {
    world.clock.set(EVENING);
    // Das 20h às 18h: a Aceleração começa às 7h, com todos dormindo.
    const { roomId, p } = await startGame(world, 4, { settings: { hours: 22, ...SLEEP } });
    const morning = +EVENING + 12 * HOUR;
    // 5h acordadas (20h à 1h), 20% de 16 h são 3h12: quem cumpriu à 1h não está parado.
    world.clock.set(+EVENING + 5 * HOUR);
    await Player.updateMany({ roomId }, { $set: { lastKillAt: world.clock() } });
    for (let at = +world.clock(); at <= morning + MIN; at += 10 * MIN) {
      world.clock.set(at);
      await world.engine.tick(roomId);
      const micro = await MicroMission.findOne({ playerId: p[0], status: 'ACTIVE' }).lean();
      if (micro) expect(+micro.expiresAt).toBeGreaterThan(at);
    }
    expect((await room(roomId)).phase).toBe('ACCELERATION');
    expect(await Player.countDocuments({ roomId, markedAt: { $exists: true } })).toBe(0);
    world.clock.advance(3 * HOUR);
    await world.engine.tick(roomId);
    expect(await Player.countDocuments({ roomId, markedAt: { $exists: true } })).toBe(4);
  });
});

describe('anfitrião', () => {
  it('se sai no meio do jogo, o posto passa adiante', async () => {
    const { roomId, hostId, p } = await startGame(world, 5);
    await world.engine.leave(hostId);
    const next = (await room(roomId)).hostPlayerId;
    expect(sameId(next, hostId)).toBe(false);
    expect(await noticesTo(next, 'HOST')).toHaveLength(1);
    expect((await viewOf(world, roomId, next)).me.isHost).toBe(true);
    const gone = p.find((x) => !sameId(x, hostId) && !sameId(x, next));
    await world.engine.kick(next, gone);
    expect((await player(gone)).status).toBe('ELIMINATED_WO');
    await expect(world.engine.kick(hostId, next)).rejects.toMatchObject({ code: 'NOT_HOST' });
  });

  it('uma sala que ficou sem anfitrião se conserta sozinha', async () => {
    const { roomId, p } = await startGame(world, 4);
    await world.engine.leave(p[1]);
    await Room.updateOne({ _id: roomId }, { $set: { hostPlayerId: p[1] } });
    await world.engine.tick(roomId);
    expect((await player((await room(roomId)).hostPlayerId)).status).toBe('ALIVE');
  });
});

describe('falha do banco', () => {
  it('uma gravação que falha no fim da rodada não tira duas vidas', async () => {
    const { roomId, p } = await startGame(world, 6, { settings: { lives: 2 } });
    await world.engine.claimKill(p[0]);
    world.clock.advance(6 * MIN);
    await world.engine.tick(roomId);
    const { victimId } = await EliminationAttempt.findOne({ hunterId: p[0] }).lean();
    await world.engine.respond(victimId, 'ACCEPT');
    world.clock.set((await room(roomId)).roundEndsAt);

    const { save } = Player.prototype;
    // Falha na hora a de quem tem mais pontos. As outras, com a de quem perde a vida, demoram.
    const spy = vi.spyOn(Player.prototype, 'save').mockImplementation(async function flaky(...args) {
      if (sameId(this._id, p[0])) throw new Error('banco fora do ar');
      await new Promise((r) => setTimeout(r, 150));
      return save.apply(this, args);
    });
    await expect(world.engine.tick(roomId)).rejects.toThrow('banco fora do ar');
    spy.mockRestore();
    // Logo em seguida, como faz o relógio do servidor.
    for (let i = 0; i < 3; i += 1) await world.engine.tick(roomId);
    // Se alguma gravação atrasada escapou, ela chega ao banco agora.
    await new Promise((r) => setTimeout(r, 300));
    const lost = (await Player.find({ roomId }).lean()).flatMap((x) => x.lostRounds);
    expect(lost).toEqual([1]);
    expect((await room(roomId)).round).toBe(2);
  });
});
