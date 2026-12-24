import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ATTEMPT, EVENT, nextState } from '../src/engine/attemptMachine.js';
import { EliminationAttempt, GameEvent, MicroMission, Player, Vote, WhatsappMessage } from '../src/models/index.js';
import { HOUR, MIN, attemptBy, circleOfAlive, createWorld, noticesTo, player, room, sameId, startGame, strike, viewOf } from './helpers.js';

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
    const again = await world.engine.joinRoom(r.code.toLowerCase(), { realName: 'Outro Nome', whatsapp: '+55 (65) 98888-0002' });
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
    for (const bad of [{ sleepStartHour: 24 }, { eliminationDelayMinSec: 700 }, { responseTimeoutMin: 1.5 }]) {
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
    const delay = (await attemptBy(p[0])).triggerAt - world.clock();
    expect(delay).toBeGreaterThanOrEqual(30_000);
    expect(delay).toBeLessThanOrEqual(60_000);
  });
});

describe('desempate', () => {
  it('abre a 30 min do fim, acelera o que estava aberto e termina com 1 vencedor', async () => {
    const { roomId, p } = await startGame(world, 5);
    await strike(world, roomId, p[0]);
    await world.engine.respond(p[1], 'ACCEPT');
    await expect(world.engine.vote(p[1], p[0])).rejects.toMatchObject({ code: 'VOTING_CLOSED' });

    const r = await room(roomId);
    world.clock.set(r.endsAt.getTime() - 31 * MIN);
    await world.engine.tick(roomId);
    expect((await room(roomId)).tiebreakActive).toBe(false);
    await world.engine.claimKill(p[2]);
    world.clock.set(r.endsAt.getTime() - 30 * MIN);
    await world.engine.tick(roomId);
    expect((await room(roomId)).tiebreakActive).toBe(true);
    const running = await attemptBy(p[2]);
    expect((running.deadlineAt ?? running.triggerAt) - world.clock()).toBeLessThanOrEqual(3 * MIN);

    await expect(world.engine.vote(p[3], p[3])).rejects.toMatchObject({ code: 'INVALID_TARGET' });
    await expect(world.engine.vote(p[3], p[1])).rejects.toMatchObject({ code: 'INVALID_TARGET' });
    await world.engine.vote(p[1], p[4]);
    await world.engine.vote(p[1], p[2]); // voto pode mudar
    await world.engine.vote(p[0], p[4]);
    await world.engine.vote(p[2], p[4]);
    expect(await Vote.countDocuments({ roomId })).toBe(3);
    const ghostView = await viewOf(world, roomId, p[1]);
    expect(ghostView.tiebreak.myVote).toBe(String(p[2]));

    world.clock.set(r.votingEndsAt);
    await world.engine.tick(roomId);
    const done = await room(roomId);
    expect(done.status).toBe('FINISHED');
    expect(done.finishedAt < done.endsAt).toBe(true);
    expect(done.winReason).toBe('TIEBREAK_VOTE');
    expect(sameId(done.winnerId, p[4])).toBe(true);
    const all = await Player.find({ roomId }).lean();
    expect(all.filter((x) => x.status === 'ALIVE')).toHaveLength(1);
    // p[1] e p[3] (que não respondeu no prazo) caíram antes do fim: fora do ranking.
    expect(all.filter((x) => x.placement).map((x) => x.placement).sort()).toEqual([1, 2, 3]);
    const { dossier } = await viewOf(world, roomId, p[1]);
    expect(dossier.ranking.map((x) => x.placement)).toEqual([1, 2, 3]);
    expect(dossier.ranking[0].name).toBe(dossier.winnerName);
    expect(dossier.ghosts.map((g) => g.id)).toEqual([String(p[3]), String(p[1])]);
  });

  it('sem votos, vence quem eliminou mais', async () => {
    const { roomId, p } = await startGame(world, 4);
    await strike(world, roomId, p[2]);
    await world.engine.respond(p[3], 'ACCEPT');
    await jumpTo(roomId, 1);
    const done = await room(roomId);
    expect(done.status).toBe('FINISHED');
    expect(sameId(done.winnerId, p[2])).toBe(true);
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
    expect((await player(p[1])).status).toBe('GHOST');
    expect((await circleOfAlive(roomId)).closed).toBe(true);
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
    const a = await player(p[0]);
    expect((await player(p[1])).status).toBe('GHOST');
    expect(sameId(a.targetId, p[2])).toBe(true);
    expect(a.kills).toBe(1);
    expect(await noticesTo(p[0], 'NEW_TARGET')).toHaveLength(1);
    expect(await GameEvent.countDocuments({ roomId, type: 'KILLED' })).toBe(1);
    expect((await attemptBy(p[0])).settled).toBe(true);
  });
});

describe('troca de papéis', () => {
  it('sorteia de novo os vivos, com poder cheio, e deixa os fantasmas de fora', async () => {
    const { roomId, p } = await startGame(world, 9, { settings: { whatsappNewMissions: false } });
    await strike(world, roomId, p[0]);
    await world.engine.respond(p[1], 'ACCEPT');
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
    // Outro aviso saiu 1 s antes da troca, então este espera os 15 min do intervalo.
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
    expect(text.includes(`"${names[0][0]}"`) || text.includes('ainda não eliminou ninguém')).toBe(true);
    await expect(world.engine.useRadar(p[1])).rejects.toMatchObject({ code: 'NO_CHARGES' });
  });

  it('o falso alarme é idêntico a uma micro-missão real', async () => {
    const { roomId, p } = await startGame(world, 4, { roles: { 0: ['SABOTEUR', 2] } });
    await world.engine.falseAlarm(p[0], p[2]);
    const alarmView = (await viewOf(world, roomId, p[2])).notices.at(-1);
    world.clock.advance(9 * MIN);
    await world.engine.tick(roomId);
    const microView = (await viewOf(world, roomId, p[3])).notices.at(-1);
    const shape = ({ kind, title, text, id }) => ({ kind, title, text, idLength: id.length });
    expect(shape(alarmView)).toEqual(shape(microView));
    await world.engine.falseAlarm(p[0], p[2]);
    await expect(world.engine.falseAlarm(p[0], p[2])).rejects.toMatchObject({ code: 'NO_CHARGES' });
    await expect(world.engine.falseAlarm(p[1], p[2])).rejects.toMatchObject({ code: 'WRONG_ROLE' });
  });

  it('duas micro-missões valem uma carga de troca', async () => {
    const { roomId, p } = await startGame(world, 4);
    for (let i = 0; i < 2; i += 1) {
      const { nextMicroAt } = await room(roomId);
      world.clock.set(nextMicroAt);
      await world.engine.tick(roomId);
      const { micro } = await viewOf(world, roomId, p[0]);
      expect(micro.text).not.toContain('{NOME}');
      await world.engine.completeMicro(p[0]);
      await expect(world.engine.completeMicro(p[0])).rejects.toMatchObject({ code: 'NO_MICRO' });
    }
    expect((await player(p[0])).swapCharges).toBe(1);
    expect(await MicroMission.countDocuments({ playerId: p[0], status: 'ACTIVE' })).toBe(0);
  });

  it('a lista de nomes some depois do sorteio, menos para quem precisa escolher alguém', async () => {
    const { roomId, hostId, p } = await startGame(world, 5);
    const [regular, saboteur] = p.filter((x) => !sameId(x, hostId));
    await Player.updateOne({ _id: saboteur }, { $set: { role: 'SABOTEUR', abilityCharges: 1 } });
    const names = async (x) => (await viewOf(world, roomId, x)).room.players.length;
    expect(await names(regular)).toBe(0);
    expect(await names(hostId)).toBe(5);
    expect(await names(saboteur)).toBe(5);
    await world.engine.falseAlarm(saboteur, regular);
    expect(await names(saboteur)).toBe(0);
  });

  it('fantasmas assombram; vivos não', async () => {
    const { roomId, p } = await startGame(world, 4);
    await expect(world.engine.haunt(p[1])).rejects.toMatchObject({ code: 'NOT_GHOST' });
    await strike(world, roomId, p[0]);
    await world.engine.respond(p[1], 'ACCEPT');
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
