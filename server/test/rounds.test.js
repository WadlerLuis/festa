import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pointsOf } from '../src/engine/points.js';
import { EliminationAttempt, GameEvent, Player, Room } from '../src/models/index.js';
import { HOUR, MIN, attemptBy, circleOfAlive, circleOrder, createWorld, endRound, fulfil, knockOut, noticesTo, player, room, sameId, startGame, strike, viewOf } from './helpers.js';

let world;
beforeAll(async () => {
  world = await createWorld('t_rounds');
});
afterAll(() => world.close());

const alive = (roomId) => Player.countDocuments({ roomId, status: 'ALIVE' });

describe('relógio da rodada', () => {
  it('não corre enquanto ninguém cumpre a primeira missão', async () => {
    const { roomId, p } = await startGame(world, 5);
    for (let i = 0; i < 6; i += 1) {
      world.clock.advance(2 * HOUR);
      await world.engine.tick(roomId);
    }
    expect(await room(roomId)).toMatchObject({ round: 1, roundClockOn: false });
    expect(await alive(roomId)).toBe(5);
    expect((await viewOf(world, roomId, p[0])).round).toMatchObject({ number: 1, endsAt: null, safe: false, lowest: false });
  });

  it('começa com o aviso à vítima, sem entregar a hora da marcação', async () => {
    const { roomId, p } = await startGame(world, 5);
    await world.engine.claimKill(p[0]);
    const { triggerAt } = await attemptBy(p[0]);
    await world.engine.tick(roomId);
    for (const x of p) {
      const view = await viewOf(world, roomId, x);
      expect(view.round.endsAt).toBeNull();
      expect(view.notices.some((n) => n.kind === 'CLOCK')).toBe(false);
    }
    world.clock.set(triggerAt);
    await world.engine.tick(roomId);
    for (const x of p) {
      const view = await viewOf(world, roomId, x);
      expect(view.round.clockAt).toEqual(triggerAt);
      expect(view.round.endsAt > triggerAt).toBe(true);
      expect(view.notices.filter((n) => n.kind === 'CLOCK')).toHaveLength(1);
    }
    // Outra missão marcada depois não mexe no relógio.
    const { roundEndsAt } = await room(roomId);
    await strike(world, roomId, p[2]);
    expect((await room(roomId)).roundEndsAt).toEqual(roundEndsAt);
  });

  it('se o segundo a marcar for sorteado para avisar antes, o relógio acompanha o aviso', async () => {
    const { roomId, p } = await startGame(world, 6);
    await world.engine.claimKill(p[0]);
    await EliminationAttempt.updateOne({ hunterId: p[0] }, { $set: { triggerAt: new Date(+world.clock() + 5 * MIN) } });
    await Room.updateOne({ _id: roomId }, { $set: { roundClockAt: new Date(+world.clock() + 5 * MIN) } });
    await world.engine.claimKill(p[2]);
    const second = await attemptBy(p[2]);
    const first = Math.min(+second.triggerAt, +world.clock() + 5 * MIN);
    expect(+(await room(roomId)).roundClockAt).toBe(first);
  });

  it('é definido mesmo se o servidor cair logo depois da marcação', async () => {
    const { roomId, p } = await startGame(world, 5);
    await world.engine.claimKill(p[0]);
    const expected = await room(roomId);
    await Room.updateOne({ _id: roomId }, { $unset: { roundClockAt: 1, roundEndsAt: 1 } });
    await world.restart();
    await world.engine.tick(roomId);
    const r = await room(roomId);
    expect(r.roundClockAt).toEqual(expected.roundClockAt);
    expect(r.roundEndsAt).toEqual(expected.roundEndsAt);
  });

  it('se ajusta ao tempo que resta', async () => {
    const { roomId, p } = await startGame(world, 6, { settings: { hours: 10 } });
    await world.engine.claimKill(p[0]);
    const early = await room(roomId);
    const other = await startGame(world, 6, { settings: { hours: 10 } });
    world.clock.advance(6 * HOUR); // a festa demorou para engrenar
    await world.engine.tick(other.roomId);
    await world.engine.claimKill(other.p[0]);
    const late = await room(other.roomId);
    expect(late.roundEndsAt - late.roundClockAt).toBeLessThan((early.roundEndsAt - early.roundClockAt) / 2);
  });
});

describe('fim da rodada', () => {
  it('sai só uma pessoa: a de menos pontos entre quem não cumpriu', async () => {
    const { roomId, p } = await startGame(world, 7);
    const [A, B, C, D, E, F, G] = p;
    // Todos têm 3 pontos; só E e G ficam com menos. G tem menos ainda, mas cumpre.
    await Player.updateMany({ roomId }, { $set: { microDone: 3 } });
    await Player.updateOne({ _id: E }, { $set: { microDone: 1 } });
    await Player.updateOne({ _id: G }, { $set: { pointsSpent: 9 } });
    await fulfil(world, roomId, G); // pega A
    expect((await viewOf(world, roomId, G)).round).toMatchObject({ safe: true, lowest: false });
    expect((await viewOf(world, roomId, E)).round).toMatchObject({ safe: false, lowest: true });
    expect((await viewOf(world, roomId, C)).round).toMatchObject({ safe: false, lowest: false });

    const before = new Map((await circleOrder(roomId)).map((x) => [String(x._id), x]));
    const r = await endRound(world, roomId);
    expect(r).toMatchObject({ round: 2, roundClockOn: false });
    expect(r.roundEndsAt).toBeUndefined();
    expect(r.rounds).toHaveLength(1);
    expect(sameId(r.rounds[0].loserId, E)).toBe(true);
    expect(await player(E)).toMatchObject({ status: 'GHOST', eliminationReason: 'ROUND', livesLeft: 0 });
    expect(await alive(roomId)).toBe(6);

    // Rodada nova: alvo novo, missão nova e ninguém protegido.
    for (const x of [A, B, C, D, F, G]) {
      const now = await player(x);
      expect(sameId(now.targetId, before.get(String(x)).targetId)).toBe(false);
      expect(now.mission.key).not.toBe(before.get(String(x)).mission.key);
      expect(now.cooldownUntil).toBeUndefined();
      const view = await viewOf(world, roomId, x);
      expect(view.round).toMatchObject({ number: 2, safe: false, endsAt: null });
      const notice = view.notices.find((n) => n.kind === 'ROUND');
      expect(notice.title).toBe('Rodada 2');
      // Todos ficam sabendo que alguém saiu, mas não quem.
      expect(notice.text).toContain('Uma pessoa saiu');
      expect(JSON.stringify(view.log)).not.toContain('Jogador');
    }
    expect((await circleOfAlive(roomId)).closed).toBe(true);
  });

  it('ser pego não tira do jogo quem já cumpriu', async () => {
    const { roomId, p } = await startGame(world, 4);
    const [A, B, C, D] = p;
    await fulfil(world, roomId, B); // B pega C
    await fulfil(world, roomId, A); // A pega B, que já estava protegido
    await Player.updateOne({ _id: B }, { $set: { pointsSpent: 20 } }); // e tem menos pontos que todos
    await endRound(world, roomId);
    expect((await player(B)).status).toBe('ALIVE');
    // Entre C (pego, −1) e D (0), sai C.
    expect((await player(C)).status).toBe('GHOST');
    expect((await player(D)).status).toBe('ALIVE');
  });

  it('se todos cumprem, ninguém sai e a próxima rodada começa na hora', async () => {
    const { roomId, p } = await startGame(world, 3);
    for (const x of p) await fulfil(world, roomId, x);
    const { roundEndsAt } = await room(roomId);
    expect(roundEndsAt > world.clock()).toBe(true);
    await world.engine.tick(roomId);
    const r = await room(roomId);
    expect(r.round).toBe(2);
    expect(r.rounds[0]).toMatchObject({ out: false });
    expect(r.rounds[0].loserId).toBeUndefined();
    expect(await alive(roomId)).toBe(3);
    expect((await noticesTo(p[0], 'ROUND'))[0].text).toContain('Ninguém saiu');
  });

  it('empate se resolve por sorteio, e continua saindo só uma pessoa', async () => {
    const seen = new Set();
    for (let i = 0; i < 8; i += 1) {
      const { roomId, p } = await startGame(world, 5);
      await Player.updateOne({ _id: p[1] }, { $set: { microDone: 1 } }); // compensa o ponto perdido
      await fulfil(world, roomId, p[0]);
      const r = await endRound(world, roomId);
      expect(await alive(roomId)).toBe(4);
      seen.add(p.findIndex((x) => sameId(x, r.rounds[0].loserId)));
    }
    expect(seen.has(0)).toBe(false);
    expect(seen.size).toBeGreaterThan(1);
  });

  it('espera as acusações em aberto, com prazo curto, e recusa marcações atrasadas', async () => {
    const { roomId, p } = await startGame(world, 5);
    const [A, B, C, D] = p;
    await fulfil(world, roomId, A);
    const { roundEndsAt } = await room(roomId);
    world.clock.set(+roundEndsAt - MIN);
    await world.engine.claimKill(C); // marcou no último minuto: ainda vale
    world.clock.set(roundEndsAt);
    await world.engine.tick(roomId);
    await expect(world.engine.claimKill(B)).rejects.toMatchObject({ code: 'ROUND_OVER' });
    expect((await viewOf(world, roomId, B)).round).toMatchObject({ number: 1, over: true });
    world.clock.advance(5 * MIN);
    await world.engine.tick(roomId);
    const attempt = await attemptBy(C);
    expect(attempt.state).toBe('AWAITING_VICTIM_RESPONSE');
    expect(attempt.deadlineAt - world.clock()).toBe(5 * MIN);
    expect((await room(roomId)).round).toBe(1);

    await world.engine.respond(D, 'ACCEPT');
    await world.engine.tick(roomId);
    expect((await room(roomId)).round).toBe(2);
    expect((await player(C)).status).toBe('ALIVE');
    expect(await alive(roomId)).toBe(4);
  });

  it('o prazo de resposta não passa do fim da rodada', async () => {
    const { roomId, p } = await startGame(world, 5);
    await fulfil(world, roomId, p[0]);
    const { roundEndsAt } = await room(roomId);
    world.clock.set(+roundEndsAt - 20 * MIN);
    await strike(world, roomId, p[2]); // 11 min depois, faltam 9
    expect((await attemptBy(p[2])).deadlineAt).toEqual(roundEndsAt);
  });

  it('uma queda no meio do fechamento não tira duas pessoas', async () => {
    const { roomId, p } = await startGame(world, 6);
    await fulfil(world, roomId, p[0]);
    const before = await room(roomId);
    await endRound(world, roomId);
    const first = await Player.find({ roomId, status: 'GHOST' }).lean();
    // O que fica no banco se o processo morrer depois de salvar os jogadores e antes da sala.
    for (let i = 0; i < 3; i += 1) {
      const { round, roundStartedAt, roundClockAt, roundEndsAt, roundClockOn, rounds } = before;
      await Room.updateOne({ _id: roomId }, { $set: { round, roundStartedAt, roundClockAt, roundEndsAt, roundClockOn, rounds } });
      await world.restart();
      await world.engine.tick(roomId);
    }
    const ghosts = await Player.find({ roomId, status: 'GHOST' }).lean();
    expect(ghosts.map((x) => String(x._id))).toEqual(first.map((x) => String(x._id)));
    const r = await room(roomId);
    expect(r.round).toBe(2);
    expect(r.rounds).toHaveLength(1);
    expect(sameId(r.rounds[0].loserId, ghosts[0]._id)).toBe(true);
    expect((await circleOfAlive(roomId)).closed).toBe(true);
    expect(await GameEvent.countDocuments({ roomId, type: 'ROUND' })).toBe(1);
  });

  it('um servidor que volta muito depois fecha uma rodada só', async () => {
    const { roomId, p } = await startGame(world, 6);
    await strike(world, roomId, p[0]);
    world.clock.advance(20 * HOUR);
    for (let i = 0; i < 4; i += 1) await world.engine.tick(roomId);
    expect((await room(roomId)).round).toBe(2);
    expect(await alive(roomId)).toBe(5);
  });
});

describe('vidas', () => {
  it('com 2 vidas, a primeira perda não tira do jogo; a segunda tira', async () => {
    const { roomId, p } = await startGame(world, 4, { settings: { lives: 2 } });
    const lose = async (hunter) => {
      await Player.updateOne({ _id: p[1] }, { $set: { pointsSpent: 50 } });
      await fulfil(world, roomId, hunter);
      return endRound(world, roomId);
    };
    const r = await lose(p[0]);
    expect(r.rounds[0]).toMatchObject({ out: false });
    const hurt = await viewOf(world, roomId, p[1]);
    expect(hurt.me).toMatchObject({ status: 'ALIVE', livesLeft: 1 });
    expect(hurt.notices.find((n) => n.kind === 'LIFE_LOST').text).toContain('Só resta 1 vida');
    expect((await noticesTo(p[2], 'ROUND'))[0].text).toContain('Alguém perdeu uma vida');
    expect(await alive(roomId)).toBe(4);

    await lose((await circleOrder(roomId)).find((x) => !sameId(x._id, p[1]))._id);
    expect(await player(p[1])).toMatchObject({ status: 'GHOST', livesLeft: 0, lostRounds: [1, 2] });
    expect(await alive(roomId)).toBe(3);
  });

  it('sair do jogo tira na hora, e o círculo se fecha no meio da rodada', async () => {
    const { roomId, p } = await startGame(world, 5, { settings: { lives: 3 } });
    await fulfil(world, roomId, p[0]);
    await world.engine.leave(p[1]);
    expect((await player(p[1])).status).toBe('ELIMINATED_WO');
    const a = await viewOf(world, roomId, p[0]);
    expect(a.round.safe).toBe(true); // a proteção não se perde
    expect(sameId((await player(p[0])).targetId, p[2])).toBe(true);
    expect((await circleOfAlive(roomId)).closed).toBe(true);
  });
});

describe('fim da partida', () => {
  it('os dois últimos: quem cumpre vence quando o relógio zera', async () => {
    const { roomId, p } = await startGame(world, 3);
    const third = await knockOut(world, roomId, p[0]);
    const [x, y] = await circleOrder(roomId);
    await fulfil(world, roomId, x._id);
    expect((await room(roomId)).status).toBe('ACTIVE'); // o outro ainda pode cumprir
    const r = await endRound(world, roomId);
    expect(r).toMatchObject({ status: 'FINISHED', winReason: 'LAST_STANDING' });
    expect(sameId(r.winnerId, x._id)).toBe(true);
    expect(await EliminationAttempt.countDocuments({ roomId, open: true })).toBe(0);

    // O pódio é dos 3 últimos sobreviventes, na ordem em que caíram.
    const { dossier } = await viewOf(world, roomId, third);
    expect(dossier.ranking.map((q) => q.id)).toEqual([x._id, y._id, third].map(String));
    expect(dossier.ranking[0].points).toBe(pointsOf(await player(x._id)));
    expect(dossier.timeline.filter((e) => e.type === 'ROUND').map((e) => e.loserName)).toEqual([(await player(third)).realName, y.realName]);
  });

  it('com mais gente, só os 3 últimos entram no pódio', async () => {
    const { roomId } = await startGame(world, 5);
    const out = [];
    while ((await room(roomId)).status === 'ACTIVE') out.push(await knockOut(world, roomId, (await circleOrder(roomId))[0]._id));
    expect(out).toHaveLength(4);
    const { dossier } = await viewOf(world, roomId, out[0]);
    expect(dossier.ranking.map((q) => q.placement)).toEqual([1, 2, 3]);
    expect(dossier.ranking.slice(1).map((q) => q.id)).toEqual([out[3], out[2]].map(String));
    expect(dossier.ghosts.map((q) => q.id)).toEqual([out[1], out[0]].map(String));
  });
});

describe('previsão no lobby', () => {
  it('conta as rodadas e avisa quando não cabe no tempo', async () => {
    const { player: host, room: r } = await world.engine.createRoom({ realName: 'Rui', whatsapp: '65966660001' });
    for (let i = 2; i <= 10; i += 1) await world.engine.joinRoom(r.code, { realName: `Rui ${i}`, whatsapp: `659666600${String(i).padStart(2, '0')}` });
    const set = (patch) => world.engine.updateSettings(host._id, patch);
    const forecast = async () => (await viewOf(world, r._id, host._id)).room.forecast;
    const inHours = (h) => new Date(+world.clock() + h * HOUR);
    await set({ endsAt: inHours(10), sleepWindowEnabled: false });
    expect(await forecast()).toMatchObject({ rounds: 9, tight: false });
    await set({ lives: 3, endsAt: inHours(3) });
    expect(await forecast()).toMatchObject({ rounds: 27, tight: true });
  });
});
