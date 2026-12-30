import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ATTEMPT, EVENT, nextState } from '../src/engine/attemptMachine.js';
import { EliminationAttempt, GameEvent, MicroMission, Player, Room, WhatsappMessage } from '../src/models/index.js';
import { HOUR, MIN, attemptBy, createWorld, endRound, knockOut, noticesTo, player, room, sameId, startGame, strike, viewOf, withoutTarget } from './helpers.js';

let world;
beforeAll(async () => {
  world = await createWorld('t_lifecycle');
});
afterAll(() => world.close());

/** Salta para uma fração da partida. */
const jumpTo = async (roomId, fraction) => {
  const r = await room(roomId);
  world.clock.set(new Date(r.startedAt.getTime() + (r.endsAt - r.startedAt) * fraction));
  await world.engine.tick(roomId);
};

describe('lobby', () => {
  it('mesmo WhatsApp volta para o mesmo jogador, até com a partida em andamento', async () => {
    const { player: host, room: r } = await world.engine.createRoom({ realName: 'Ana', whatsapp: '65 98888-0001' });
    const first = await world.engine.joinRoom(r.code, { realName: 'Beto', whatsapp: '65988880002' });
    const again = await world.engine.joinRoom(r.code.toLowerCase(), { realName: 'Beto Lima', whatsapp: '+55 (65) 98888-0002' });
    expect(again.restored).toBe(true);
    expect(again.player.token).toBe(first.player.token);
    await expect(world.engine.joinRoom(r.code, { realName: 'BETO', whatsapp: '65988880003' })).rejects.toMatchObject({ code: 'NAME_TAKEN' });
    await expect(world.engine.start(host._id)).rejects.toMatchObject({ code: 'NOT_ENOUGH_PLAYERS' });
    await expect(world.engine.start(first.player._id)).rejects.toMatchObject({ code: 'NOT_HOST' });
    await world.engine.joinRoom(r.code, { realName: 'Caio', whatsapp: '65988880003' });
    await world.engine.start(host._id);
    expect((await world.engine.joinRoom(r.code, { whatsapp: '65988880002' })).player.token).toBe(first.player.token);
    await expect(world.engine.joinRoom(r.code, { realName: 'Dani', whatsapp: '65988880004' })).rejects.toMatchObject({ code: 'GAME_ALREADY_STARTED' });
  });

  it('valida as configurações e passa o posto quando o anfitrião sai', async () => {
    const { player: host, room: r } = await world.engine.createRoom({ realName: 'Eva', whatsapp: '65988880011' });
    const { player: guest } = await world.engine.joinRoom(r.code, { realName: 'Fabi', whatsapp: '65988880012' });
    expect((await room(r._id)).settings.lives).toBe(1);
    for (const bad of [{ lives: 0 }, { lives: 4 }, { sleepStartHour: 24 }, { eliminationDelayMinSec: 700 }, { responseTimeoutMin: 1.5 }]) {
      await expect(world.engine.updateSettings(host._id, bad)).rejects.toMatchObject({ code: 'INVALID_SETTINGS' });
    }
    await expect(world.engine.updateSettings(guest._id, { responseTimeoutMin: 5 })).rejects.toMatchObject({ code: 'NOT_HOST' });
    await world.engine.leave(host._id);
    await world.engine.updateSettings(guest._id, { responseTimeoutMin: 5 });
    expect((await room(r._id)).settings.responseTimeoutMin).toBe(5);
  });

  it('termina na data e hora escolhidas, entre 1 h e 72 h do início', async () => {
    const { player: host, room: r } = await world.engine.createRoom({ realName: 'Gil', whatsapp: '65988880021' });
    for (const [i, name] of ['Hana', 'Ivo'].entries()) await world.engine.joinRoom(r.code, { realName: name, whatsapp: `6598888003${i}` });
    const inHours = (h) => new Date(world.clock().getTime() + h * HOUR);
    for (const bad of [inHours(0.9), inHours(72.1), inHours(-3), 'amanhã', null]) {
      await expect(world.engine.updateSettings(host._id, { endsAt: bad })).rejects.toMatchObject({ code: 'INVALID_END' });
    }
    const end = inHours(5.25);
    await world.engine.updateSettings(host._id, { endsAt: end.toISOString() });
    // O lobby ficou aberto tempo demais: o anfitrião precisa escolher outro fim.
    world.clock.advance(4.5 * HOUR);
    await expect(world.engine.start(host._id)).rejects.toMatchObject({ code: 'INVALID_END' });
    world.clock.advance(-2 * HOUR);
    await world.engine.start(host._id);
    expect((await room(r._id)).endsAt).toEqual(end);
  });
});

describe('fases e marcação', () => {
  it('troca missões por fase, marca parados e dá dica ao caçador', async () => {
    const { roomId, p } = await startGame(world, 4);
    await jumpTo(roomId, 0.49);
    expect((await room(roomId)).phase).toBe('WARMUP');
    expect((await player(p[0])).markedAt).toBeUndefined();
    await jumpTo(roomId, 0.5);
    expect((await room(roomId)).phase).toBe('ACCELERATION');
    const a = await player(p[0]);
    expect(a.mission.category).toBe('ACCELERATION');
    expect(a.markedAt).toBeTruthy();
    expect((await viewOf(world, roomId, p[0])).target.hintAvailable).toBe(true);
    const hint = await world.engine.useMarkHint(p[0]);
    expect(hint.text).toMatch(/alvo/);
    await expect(world.engine.useMarkHint(p[0])).rejects.toMatchObject({ code: 'NO_HINT' });

    await jumpTo(roomId, 0.86);
    expect((await room(roomId)).phase).toBe('SUDDEN_DEATH');
    await world.engine.claimKill(p[0]);
    // O tempo até o aviso é o mesmo em todas as fases.
    const delay = (await attemptBy(p[0])).triggerAt - world.clock();
    expect(delay).toBeGreaterThanOrEqual(3 * MIN);
    expect(delay).toBeLessThanOrEqual(5 * MIN);
  });
});

describe('fim por tempo', () => {
  /** Chega à hora em que as missões param, com estes pontos (missões secundárias). */
  const timeUp = async (points, count = 5) => {
    const { roomId, p } = await startGame(world, count);
    for (const [i, microDone] of points.entries()) await Player.updateOne({ _id: p[i] }, { $set: { microDone } });
    const { playEndsAt } = (await viewOf(world, roomId, p[0])).room;
    return { roomId, p, end: async () => { world.clock.set(playEndsAt); await world.engine.tick(roomId); } };
  };

  it('a reta final abre a 30 min do fim e encurta as respostas', async () => {
    const { roomId, p } = await startGame(world, 5);
    const r = await room(roomId);
    world.clock.set(r.endsAt.getTime() - 40 * MIN);
    await world.engine.tick(roomId);
    await strike(world, roomId, p[0]);
    expect((await room(roomId)).tiebreakActive).toBe(true);
    expect((await attemptBy(p[0])).deadlineAt - world.clock()).toBeLessThanOrEqual(3 * MIN);
    const view = await viewOf(world, roomId, p[2]);
    expect(view.room.finalStretch).toBe(true);
    expect(view.vote).toBeUndefined(); // nada de votação antes de haver empate
  });

  it('quando o tempo acaba, vence quem tem mais pontos, sem votação nenhuma', async () => {
    const { roomId, p, end } = await timeUp([1, 5, 3, 4]);
    await end();
    const done = await room(roomId);
    expect(done).toMatchObject({ status: 'FINISHED', winReason: 'POINTS' });
    expect(done.finishedAt < done.endsAt).toBe(true);
    const { dossier } = await viewOf(world, roomId, p[0]);
    expect(dossier.ranking.map((q) => q.id)).toEqual([p[1], p[3], p[2], p[0], p[4]].map(String));
  });

  it('missão marcada no fim, ainda sem resposta, conta no placar final', async () => {
    const { roomId, p, end } = await timeUp([0, 3, 3]);
    world.clock.set((await room(roomId)).endsAt.getTime() - 7 * MIN);
    await world.engine.claimKill(p[0]); // 1 min antes de o tempo acabar
    await end();
    // O alvo é avisado na hora e ainda pode responder.
    const pending = await viewOf(world, roomId, (await attemptBy(p[0])).victimId);
    expect(pending.screen).toBe('VICTIM_ALERT');
    expect(pending.room.closing).toBe(true);
    await expect(world.engine.claimKill(p[2])).rejects.toMatchObject({ code: 'GAME_CLOSING' });
    await expect(world.engine.completeMicro(p[2])).rejects.toMatchObject({ code: 'GAME_CLOSING' });
    world.clock.advance(2 * MIN);
    await world.engine.tick(roomId);
    const done = await room(roomId);
    expect(done).toMatchObject({ status: 'FINISHED', winReason: 'POINTS' });
    expect(sameId(done.winnerId, p[0])).toBe(true);
    expect((await viewOf(world, roomId, p[0])).dossier.ranking[0]).toMatchObject({ kills: 1, points: 4 });
  });

  it('empate em primeiro: a festa vota só entre os empatados, e quem disputa não vota', async () => {
    const { roomId, p, end } = await timeUp([5, 5, 1, 0]);
    const [A, B, C, D, E] = p;
    await expect(world.engine.vote(C, A)).rejects.toMatchObject({ code: 'VOTING_CLOSED' });
    await end();
    expect((await room(roomId)).status).toBe('ACTIVE');
    for (const x of p) expect((await viewOf(world, roomId, x)).screen).toBe('VOTE');
    const { vote } = await viewOf(world, roomId, C);
    expect(vote.candidates.map((c) => c.id).sort()).toEqual([A, B].map(String).sort());
    expect(vote).toMatchObject({ canVote: true, voters: 3, votesCast: 0 });
    expect((await viewOf(world, roomId, A)).vote.canVote).toBe(false);
    await expect(world.engine.vote(A, B)).rejects.toMatchObject({ code: 'CANNOT_VOTE' });
    await expect(world.engine.vote(C, D)).rejects.toMatchObject({ code: 'INVALID_TARGET' });

    await world.engine.vote(C, A);
    await world.engine.vote(C, B); // dá para mudar
    await world.engine.vote(D, B);
    await world.restart();
    await world.engine.tick(roomId);
    expect((await room(roomId)).status).toBe('ACTIVE'); // falta 1 voto
    expect((await viewOf(world, roomId, C)).vote).toMatchObject({ myVote: String(B), votesCast: 2 });
    await world.engine.vote(E, A);
    await world.engine.tick(roomId); // todos votaram: não precisa esperar
    const done = await room(roomId);
    expect(done).toMatchObject({ status: 'FINISHED', winReason: 'TIEBREAK_VOTE' });
    expect(sameId(done.winnerId, B)).toBe(true);
    expect((await viewOf(world, roomId, C)).dossier.ranking.map((q) => q.id).slice(0, 3)).toEqual([B, A, C].map(String));
  });

  it('se ninguém votar, o jogo termina mesmo assim, antes da hora marcada', async () => {
    const { roomId, end } = await timeUp([5, 5]);
    await end();
    world.clock.set((await room(roomId)).votingEndsAt);
    await world.engine.tick(roomId);
    const done = await room(roomId);
    expect(done.status).toBe('FINISHED');
    expect(done.finishedAt < done.endsAt).toBe(true);
  });

  it('se todos empatarem, não sobra ninguém para votar: decide quem cumpriu mais', async () => {
    const { roomId, p, end } = await timeUp([2, 2, 0], 3);
    await Player.updateOne({ _id: p[2] }, { $set: { kills: 1, killPoints: 2 } });
    await end();
    const done = await room(roomId);
    expect(done).toMatchObject({ status: 'FINISHED', winReason: 'POINTS' });
    expect(sameId(done.winnerId, p[2])).toBe(true);
  });

  it('um empatado que sai do jogo deixa a vitória para o outro', async () => {
    const { roomId, p, end } = await timeUp([5, 5]);
    await end();
    await world.engine.leave(p[0]);
    await world.engine.tick(roomId);
    expect(sameId((await room(roomId)).winnerId, p[1])).toBe(true);
  });

  it('fantasmas também votam', async () => {
    const { roomId, p } = await startGame(world, 5);
    const ghost = await knockOut(world, roomId, p[0]);
    const [a, b] = await Player.find({ roomId, status: 'ALIVE' }).lean();
    await Player.updateMany({ _id: { $in: [a._id, b._id] } }, { $set: { microDone: 9, killPoints: 0, caught: 0 } });
    world.clock.set((await viewOf(world, roomId, ghost)).room.playEndsAt);
    await world.engine.tick(roomId);
    expect((await viewOf(world, roomId, ghost)).screen).toBe('VOTE');
    await world.engine.vote(ghost, a._id);
  });

  it('um servidor que volta só depois da hora ainda encontra 1 vencedor', async () => {
    const { roomId, p } = await timeUp([0, 0, 3]);
    await jumpTo(roomId, 1);
    expect(sameId((await room(roomId)).winnerId, p[2])).toBe(true);
  });
});

describe('restart do container', () => {
  it('todos os prazos continuam valendo em um processo novo', async () => {
    const { roomId, p } = await startGame(world, 4);
    await world.engine.claimKill(p[0]);
    await world.restart();
    world.clock.advance(11 * MIN);
    await world.engine.tickAll();
    expect((await attemptBy(p[0])).state).toBe('AWAITING_VICTIM_RESPONSE');
    await world.restart();
    world.clock.advance(31 * MIN);
    await world.engine.tickAll();
    expect((await player(p[1])).caught).toBe(1);
    expect(await withoutTarget(roomId)).toEqual([]);
  });

  it('queda entre gravar CONFIRMED e aplicar os efeitos é concluída no próximo tick, sem duplicar', async () => {
    const { roomId, p } = await startGame(world, 4);
    await strike(world, roomId, p[0]);
    const attempt = await attemptBy(p[0]);
    // Exatamente o que fica no banco se o processo morrer logo após a transição.
    await EliminationAttempt.updateOne(
      { _id: attempt._id },
      {
        $set: { state: nextState(ATTEMPT.AWAITING_VICTIM_RESPONSE, EVENT.VICTIM_ACCEPT), open: false, settled: false, resolvedAt: world.clock() },
        $push: { history: { state: 'CONFIRMED', event: 'VICTIM_ACCEPT', at: world.clock() } },
      },
    );
    await world.restart();
    for (let i = 0; i < 3; i += 1) {
      await world.engine.tick(roomId);
      // Força a reaplicação, como se tivesse caído de novo antes do settled.
      await EliminationAttempt.updateOne({ _id: attempt._id }, { $set: { settled: false } });
    }
    await world.engine.tick(roomId);
    expect(await player(p[1])).toMatchObject({ status: 'ALIVE', caught: 1 });
    expect(await noticesTo(p[1], 'CAUGHT')).toHaveLength(1);
    expect(await player(p[0])).toMatchObject({ kills: 1, killPoints: 4 });
    expect(await noticesTo(p[0], 'MISSION_DONE')).toHaveLength(1);
    expect(await GameEvent.countDocuments({ roomId, type: 'DONE' })).toBe(1);
    expect((await attemptBy(p[0])).settled).toBe(true);
  });
});

describe('troca de papéis', () => {
  it('sorteia de novo os vivos, com poder cheio, e deixa os fantasmas de fora', async () => {
    const { roomId, p } = await startGame(world, 9, { settings: { whatsappNewMissions: false } });
    await Player.updateOne({ _id: p[1] }, { $set: { status: 'GHOST', eliminationReason: 'ROUND' }, $unset: { mission: 1 } });
    await world.engine.tick(roomId); // quem caçava essa pessoa recebe outra
    await Room.updateOne({ _id: roomId }, { $unset: { nextSurpriseAt: 1 } });
    await world.engine.useRadar(p[2]);
    await Player.updateOne({ _id: p[3] }, { $set: { swapCharges: 1 } });
    const before = await Player.find({ roomId }).lean();
    const { nextRolesAt } = await room(roomId);
    expect((await viewOf(world, roomId, p[2])).room.nextRolesAt).toEqual(nextRolesAt);

    world.clock.set(nextRolesAt.getTime() - 1000);
    await world.engine.tick(roomId);
    expect((await player(p[2])).abilityCharges).toBe(0);
    world.clock.set(nextRolesAt);
    await world.engine.tick(roomId);
    await world.engine.tick(roomId); // não sorteia duas vezes

    const after = await Player.find({ roomId }).lean();
    const full = { SURVIVOR: 2, MEDIC: 1, DETECTIVE: 1, SABOTEUR: 2 };
    for (const x of after.filter((y) => y.status === 'ALIVE')) {
      expect(x.abilityCharges).toBe(full[x.role]);
      expect(x.roleSince).toEqual(nextRolesAt);
      expect(x.notices.filter((n) => n.kind === 'ROLES')).toHaveLength(1);
    }
    // Todos eram Detetive, então no máximo 2 dos 8 continuam sendo.
    expect(after.filter((x) => x.status === 'ALIVE' && x.role === 'DETECTIVE')).toHaveLength(2);
    // A troca ganha em micro-missão não se perde, nem o alvo e a missão mudam.
    expect((await player(p[3])).swapCharges).toBe(1);
    const same = (list) => list.map((x) => [String(x._id), String(x.targetId), x.mission?.key]);
    expect(same(after)).toEqual(same(before));

    const ghost = after.find((x) => sameId(x._id, p[1]));
    expect(ghost.role).toBe('DETECTIVE');
    expect(ghost.notices.some((n) => n.kind === 'ROLES')).toBe(false);
    const ghostView = await viewOf(world, roomId, p[1]);
    expect(ghostView.me).toMatchObject({ role: null, abilityCharges: 0 });
    expect(ghostView.room.nextRolesAt).toBeNull();

    expect(await GameEvent.countDocuments({ roomId, type: 'ROLES' })).toBe(1);
    const r = await room(roomId);
    expect(r.nextRolesAt - nextRolesAt).toBe(4 * HOUR);
    // Espera o intervalo mínimo entre avisos.
    // O fantasma também recebe, senão o silêncio dele contaria quem morreu.
    world.clock.advance(15 * MIN);
    await world.engine.tick(roomId);
    const messages = await WhatsappMessage.find({ roomId, kind: 'ROLES' }).lean();
    expect(messages).toHaveLength(9);
    expect(new Set(messages.map((m) => m.body)).size).toBe(1);
  });

  it('não acontece na soneca nem na reta final', async () => {
    world.clock.set('2026-12-26T23:00:00-04:00');
    const { roomId } = await startGame(world, 4, {
      settings: { hours: 24, sleepWindowEnabled: true, sleepStartHour: 2, sleepEndHour: 8 },
    });
    // 23h + 4h cairia às 3h: fica para as 8h, quando a soneca acaba.
    expect((await room(roomId)).nextRolesAt).toEqual(new Date('2026-12-27T08:00:00-04:00'));
    const seen = [];
    for (let r = await room(roomId); r.nextRolesAt; r = await room(roomId)) {
      seen.push(r.nextRolesAt);
      expect(r.nextRolesAt < r.tiebreakAt).toBe(true);
      world.clock.set(r.nextRolesAt);
      await world.engine.tick(roomId);
    }
    expect(seen).toHaveLength(4); // 8h, 12h, 16h e 20h; a de 0h já seria depois do fim
  });

  it('um servidor que volta só na reta final não troca mais os papéis', async () => {
    const { roomId, p } = await startGame(world, 4);
    const { tiebreakAt } = await room(roomId);
    world.clock.set(tiebreakAt);
    await world.engine.tick(roomId);
    expect((await player(p[0])).role).toBe('DETECTIVE');
    expect((await room(roomId)).nextRolesAt).toBeUndefined();
  });

  it('escudo gasto antes de uma queda não consome o poder do papel novo', async () => {
    const { roomId, p } = await startGame(world, 4, { roles: { 1: ['MEDIC', 1] } });
    await strike(world, roomId, p[0]);
    const attempt = await attemptBy(p[0]);
    expect(attempt.state).toBe('BLOCKED_BY_SHIELD');
    expect((await player(p[1])).abilityCharges).toBe(0);
    world.clock.set((await room(roomId)).nextRolesAt);
    await world.engine.tick(roomId);
    const { abilityCharges } = await player(p[1]);
    expect(abilityCharges).toBeGreaterThan(0);
    await EliminationAttempt.updateOne({ _id: attempt._id }, { $set: { settled: false } });
    await world.engine.tick(roomId);
    expect((await player(p[1])).abilityCharges).toBe(abilityCharges);
  });
});

describe('habilidades e micro-missões', () => {
  it('Sobrevivente gasta primeiro as trocas do papel, depois as ganhas', async () => {
    const { roomId, p } = await startGame(world, 4, { roles: { 0: ['SURVIVOR', 2] } });
    await Player.updateOne({ _id: p[0] }, { $set: { swapCharges: 1 } });
    // Sem isso, a missão com troca grátis poderia ser sorteada e mudar a conta.
    const left = async () => {
      await Player.updateOne({ _id: p[0] }, { $set: { 'mission.freeSwap': false } });
      const { abilityCharges, swapCharges } = await player(p[0]);
      return [abilityCharges, swapCharges, (await viewOf(world, roomId, p[0])).me.swapCharges];
    };
    expect(await left()).toEqual([2, 1, 3]);
    for (const expected of [[1, 1, 2], [0, 1, 1], [0, 0, 0]]) {
      await world.engine.swapMission(p[0]);
      expect(await left()).toEqual(expected);
    }
    await expect(world.engine.swapMission(p[0])).rejects.toMatchObject({ code: 'NO_CHARGES' });
  });

  it('trocar missão gasta carga e nunca repete', async () => {
    const { p } = await startGame(world, 4);
    await Player.updateOne({ _id: p[0] }, { $set: { swapCharges: 2 } });
    const keys = [(await player(p[0])).mission.key];
    for (let i = 0; i < 2; i += 1) {
      await world.engine.swapMission(p[0]);
      keys.push((await player(p[0])).mission.key);
    }
    expect(new Set(keys).size).toBe(3);
    await expect(world.engine.swapMission(p[0])).rejects.toMatchObject({ code: 'NO_CHARGES' });
  });

  it('missão com álcool pode ser trocada sem carga', async () => {
    const { roomId, p } = await startGame(world, 4);
    await Player.updateOne({ _id: p[0] }, { $set: { mission: { key: 'warmup-26', text: 'Beba um gole…', category: 'WARMUP', freeSwap: true }, swapCharges: 0 } });
    expect((await viewOf(world, roomId, p[0])).mission.freeSwap).toBe(true);
    await world.engine.swapMission(p[0]);
    const after = await player(p[0]);
    expect(after.mission.key).not.toBe('warmup-26');
    expect(after.swapCharges).toBe(0);
    await expect(world.engine.swapMission(p[0])).rejects.toMatchObject({ code: 'NO_CHARGES' });
  });

  it('radar dá uma pista verdadeira, uma vez só', async () => {
    const { p, names } = await startGame(world, 4);
    const { text } = await world.engine.useRadar(p[1]);
    expect(text.includes(`"${names[0][0]}"`) || text.includes('ainda não cumpriu nenhuma')).toBe(true);
    await expect(world.engine.useRadar(p[1])).rejects.toMatchObject({ code: 'NO_CHARGES' });
  });

  it('o Alarme troca a missão de verdade, igual a uma surpresa do jogo e sem WhatsApp', async () => {
    const { roomId, p, names } = await startGame(world, 5, { roles: { 0: ['SABOTEUR', 2] }, settings: { whatsappNewMissions: false } });
    await world.engine.tick(roomId);
    const sent = await WhatsappMessage.countDocuments({ roomId });
    const before = await player(p[2]);
    await world.engine.alarm(p[0], p[2]);
    const alarmed = await player(p[2]);
    expect(alarmed.mission.key).not.toBe(before.mission.key);
    expect(sameId(alarmed.targetId, before.targetId)).toBe(false);

    // Agora o próprio jogo troca a missão de alguém.
    const missions = async () => new Map((await Player.find({ roomId }).lean()).map((x) => [String(x._id), x.mission.key]));
    const old = await missions();
    await Room.updateOne({ _id: roomId }, { $set: { nextSurpriseAt: world.clock() } });
    await world.engine.tick(roomId);
    const changed = [...(await missions())].filter(([k, v]) => old.get(k) !== v);
    expect(changed).toHaveLength(1);

    const shape = ({ kind, title, text, id }) => ({ kind, title, text, idLength: id.length });
    const last = async (x) => shape((await viewOf(world, roomId, x)).notices.at(-1));
    expect(await last(p[2])).toEqual(await last(changed[0][0]));
    expect(JSON.stringify((await viewOf(world, roomId, p[2])).notices)).not.toContain(names[0]);
    // Nem a surpresa nem o Alarme passam pelo WhatsApp de quem organiza.
    world.clock.advance(20 * MIN);
    await Room.updateOne({ _id: roomId }, { $unset: { nextSurpriseAt: 1 } });
    await world.engine.tick(roomId);
    expect(await WhatsappMessage.countDocuments({ roomId })).toBe(sent);
    expect((await room(roomId)).broadcastDueAt).toBeUndefined();

    await world.engine.alarm(p[0], p[2]);
    await expect(world.engine.alarm(p[0], p[2])).rejects.toMatchObject({ code: 'NO_CHARGES' });
    await expect(world.engine.alarm(p[1], p[2])).rejects.toMatchObject({ code: 'WRONG_ROLE' });
  });

  it('missão nova é sempre com outra pessoa: na troca, no Alarme e na surpresa', async () => {
    const { roomId, p } = await startGame(world, 4, { roles: { 0: ['SABOTEUR', 2], 1: ['SURVIVOR', 2] } });
    const target = async (x) => String((await player(x)).targetId);
    const changes = async (x, action) => {
      const before = await target(x);
      await action();
      expect(await target(x)).not.toBe(before);
    };
    await changes(p[1], () => world.engine.swapMission(p[1]));
    await changes(p[2], () => world.engine.alarm(p[0], p[2]));
    await changes(p[3], () => world.engine.claimKill(p[3]));
    expect(await withoutTarget(roomId)).toEqual([]);
  });

  it('com gente nova para caçar, ninguém repete o alvo', async () => {
    const { p } = await startGame(world, 9);
    for (let i = 0; i < 7; i += 1) {
      await Player.updateOne({ _id: p[0] }, { $set: { swapCharges: 1, 'mission.freeSwap': false } });
      await world.engine.swapMission(p[0]);
    }
    const { targetHistory } = await player(p[0]);
    expect(targetHistory).toHaveLength(8);
    expect(new Set(targetHistory).size).toBe(8);
  });

  it('surpresas continuam chegando durante a partida, mas nunca na soneca', async () => {
    world.clock.set('2026-12-27T20:00:00-04:00');
    const { roomId } = await startGame(world, 6, { settings: { hours: 20, sleepWindowEnabled: true, sleepStartHour: 2, sleepEndHour: 8 } });
    const at = [];
    for (let r = await room(roomId); at.length < 8; r = await room(roomId)) {
      at.push(r.nextSurpriseAt);
      world.clock.set(r.nextSurpriseAt);
      await world.engine.tick(roomId);
    }
    for (const x of at) {
      const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Cuiaba', hour: 'numeric', hourCycle: 'h23' }).format(x));
      expect(hour >= 2 && hour < 8).toBe(false);
    }
    expect(new Set(at.map(Number)).size).toBe(8);
  });

  it('o ponto da missão secundária volta sozinho se o banco falhar na hora de gravar', async () => {
    const { roomId, p } = await startGame(world, 4);
    world.clock.set((await room(roomId)).nextMicroAt);
    await world.engine.tick(roomId);
    await world.engine.completeMicro(p[0]);
    await Player.updateOne({ _id: p[0] }, { $set: { microDone: 0 } }); // a gravação que se perdeu
    await world.engine.tick(roomId);
    expect((await viewOf(world, roomId, p[0])).me.points).toBe(1);
  });

  it('cada missão secundária vale 1 ponto, e 2 pontos compram uma troca de missão', async () => {
    const { roomId, p } = await startGame(world, 4);
    for (let i = 0; i < 2; i += 1) {
      const { nextMicroAt } = await room(roomId);
      world.clock.set(nextMicroAt);
      await world.engine.tick(roomId);
      const { micro } = await viewOf(world, roomId, p[0]);
      expect(micro.text).not.toContain('{NOME}');
      // A da tela já mudou: não vale marcar a nova sem ver.
      await expect(world.engine.completeMicro(p[0], 'outra')).rejects.toMatchObject({ code: 'NO_MICRO' });
      await world.engine.completeMicro(p[0], micro.text);
      await expect(world.engine.completeMicro(p[0])).rejects.toMatchObject({ code: 'NO_MICRO' });
    }
    expect(await MicroMission.countDocuments({ playerId: p[0], status: 'ACTIVE' })).toBe(0);
    expect((await viewOf(world, roomId, p[0])).me.points).toBe(2);
    await world.engine.redeem(p[0], 'SWAP');
    expect((await player(p[0])).swapCharges).toBe(1);
    expect((await viewOf(world, roomId, p[0])).me.points).toBe(0);
    await expect(world.engine.redeem(p[0], 'SWAP')).rejects.toMatchObject({ code: 'NO_POINTS' });
    for (const bad of ['constructor', undefined]) {
      await expect(world.engine.redeem(p[0], bad)).rejects.toMatchObject({ code: 'INVALID_ACTION' });
    }
    // Deixar uma missão secundária passar não tira nada.
    for (let i = 0; i < 2; i += 1) {
      world.clock.set((await room(roomId)).nextMicroAt);
      await world.engine.tick(roomId);
    }
    expect((await viewOf(world, roomId, p[0])).me.points).toBe(0);
  });

  it('a dica do que evitar fala da missão do caçador, sem entregar a missão nem o caçador', async () => {
    const { roomId, p, names } = await startGame(world, 4);
    const setMission = (key) =>
      Player.updateOne({ _id: p[0] }, { $set: { mission: { key, text: 'qualquer', category: 'WARMUP', assignedAt: world.clock() } } });
    await Player.updateOne({ _id: p[1] }, { $set: { microDone: 5 } });
    await setMission('warmup-03'); // WhatsApp
    const { text } = await world.engine.redeem(p[1], 'TIP');
    expect(text).toBe('Cuidado com a tecnologia.');

    // A mesma dica não é cobrada duas vezes.
    await expect(world.engine.redeem(p[1], 'TIP')).rejects.toMatchObject({ code: 'TIP_STILL_VALID' });
    expect((await viewOf(world, roomId, p[1])).me.points).toBe(3);
    world.clock.advance(MIN);
    await setMission('warmup-11'); // selfie
    expect((await world.engine.redeem(p[1], 'TIP')).text).toBe('Cuidado com câmeras e fotos.');

    const view = JSON.stringify(await viewOf(world, roomId, p[1]));
    expect(view).not.toContain('warmup-');
    expect(view).not.toContain('lastTipAbout');
    expect(view).not.toContain(String(p[0]));
    expect(JSON.stringify((await viewOf(world, roomId, p[1])).me.hints)).not.toContain(names[0]);
  });

  it('sem missão contra a vítima, a dica não é vendida', async () => {
    const { roomId, p } = await startGame(world, 4);
    await Player.updateOne({ _id: p[1] }, { $set: { microDone: 2 } });
    await Player.updateMany({ targetId: p[1] }, { $set: { targetId: p[2] } });
    await expect(world.engine.redeem(p[1], 'TIP')).rejects.toMatchObject({ code: 'NO_TIP' });
    expect((await viewOf(world, roomId, p[1])).me.points).toBe(2);
  });

  it('quem cumpre primeiro na rodada ganha mais: 4, 3 e depois 2 pontos', async () => {
    const { roomId, p } = await startGame(world, 6);
    for (const x of p.slice(0, 4)) await world.engine.claimKill(x);
    world.clock.advance(6 * MIN);
    await world.engine.tick(roomId);
    for (const a of await EliminationAttempt.find({ roomId }).lean()) await world.engine.respond(a.victimId, 'ACCEPT', a.missionText);
    const points = async (x) => (await viewOf(world, roomId, x)).me.score.missionPoints;
    expect(await Promise.all(p.slice(0, 5).map(points))).toEqual([4, 3, 2, 2, 0]);
    expect((await noticesTo(p[0], 'MISSION_DONE'))[0].title).toContain('+4');
  });

  it('uma missão que não valeu devolve o lugar na fila', async () => {
    const { roomId, p } = await startGame(world, 5);
    await strike(world, roomId, p[0]);
    await world.engine.respond(p[1], 'CONTEST');
    await world.engine.retreat(p[0]);
    await world.engine.claimKill(p[2]);
    expect((await attemptBy(p[2])).points).toBe(4);
  });

  it('a pontuação conta uma vez só, e fantasma não compra nada', async () => {
    const { roomId, p } = await startGame(world, 4);
    await strike(world, roomId, p[0]);
    const before = await viewOf(world, roomId, p[0]);
    expect(before.me.points).toBe(0);
    expect(before.waiting).toHaveLength(1);
    await world.engine.respond(p[1], 'ACCEPT');
    // Como se o servidor tivesse caído antes de concluir os efeitos.
    await EliminationAttempt.updateOne({ hunterId: p[0] }, { $set: { settled: false } });
    await world.engine.tick(roomId);
    const after = await viewOf(world, roomId, p[0]);
    expect(after.me).toMatchObject({ points: 4, score: { missions: 1, missionPoints: 4, micros: 0, caught: 0, spent: 0 } });
    expect(after.waiting).toEqual([]);
    await endRound(world, roomId);
    await Player.updateOne({ _id: p[1] }, { $set: { microDone: 9 } });
    await expect(world.engine.redeem(p[1], 'TIP')).rejects.toMatchObject({ code: 'NOT_ALIVE' });
  });

  it('a lista de nomes some depois do sorteio, menos para quem precisa escolher alguém', async () => {
    const { roomId, hostId, p } = await startGame(world, 5);
    const [regular, saboteur] = p.filter((x) => !sameId(x, hostId));
    await Player.updateOne({ _id: saboteur }, { $set: { role: 'SABOTEUR', abilityCharges: 1 } });
    const names = async (x) => (await viewOf(world, roomId, x)).room.players.length;
    expect(await names(regular)).toBe(0);
    expect(await names(hostId)).toBe(5);
    expect(await names(saboteur)).toBe(5);
    await world.engine.alarm(saboteur, regular);
    expect(await names(saboteur)).toBe(0);
  });

  it('fantasmas assombram; vivos não', async () => {
    const { roomId, p } = await startGame(world, 4);
    await expect(world.engine.haunt(p[1])).rejects.toMatchObject({ code: 'NOT_GHOST' });
    await knockOut(world, roomId, p[0]);
    expect((await viewOf(world, roomId, p[1])).screen).toBe('GHOST');
    await world.engine.haunt(p[1]);
    const view = await viewOf(world, roomId, p[1]);
    expect(view.ghost.haunting.text).toBeTruthy();
    expect(view.ghost.survivors).toBe(3);
    // Quem está vivo não descobre quem morreu.
    const aliveView = await viewOf(world, roomId, p[2]);
    expect(aliveView.ghost).toBeUndefined();
    expect(JSON.stringify(aliveView.room.players)).not.toMatch(/GHOST|status/);
  });
});
