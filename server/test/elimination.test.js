import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EliminationAttempt, OathLog, Player } from '../src/models/index.js';
import { HOUR, MIN, attemptBy, createWorld, messagesTo, noticesTo, player, room, sameId, startGame, strike, viewOf, withoutTarget } from './helpers.js';

let world;
beforeAll(async () => {
  world = await createWorld('t_elimination');
});
afterAll(() => world.close());

const PROOF = 'Foi na cozinha, perto da geladeira';

describe('missão cumprida', () => {
  it('delay → alerta → aceitar: o caçador pontua, a vítima perde 1 ponto e continua viva', async () => {
    const { roomId, p } = await startGame(world, 4);
    const [A, B] = p;
    const before = await player(A);
    await world.engine.claimKill(A);

    let attempt = await attemptBy(A);
    const delay = attempt.triggerAt - world.clock();
    expect(attempt.state).toBe('PENDING_DELAY');
    expect(delay).toBeGreaterThanOrEqual(3 * MIN);
    expect(delay).toBeLessThanOrEqual(5 * MIN);

    // Antes do disparo, a vítima não recebe nenhum sinal.
    await world.engine.tick(roomId);
    expect((await viewOf(world, roomId, B)).accused).toBeNull();
    expect(await noticesTo(B, 'VICTIM_ALERT')).toHaveLength(0);

    world.clock.advance(delay);
    await world.engine.tick(roomId);
    attempt = await attemptBy(A);
    expect(attempt.state).toBe('AWAITING_VICTIM_RESPONSE');
    expect((await viewOf(world, roomId, B)).screen).toBe('VICTIM_ALERT');

    await world.engine.respond(B, 'ACCEPT');
    const [a, b] = [await player(A), await player(B)];
    expect(b).toMatchObject({ status: 'ALIVE', caught: 1, livesLeft: 1 });
    expect((await viewOf(world, roomId, B)).me.points).toBe(-1);
    expect((await noticesTo(B, 'CAUGHT'))[0].title).toContain('perdeu 1 ponto');
    // Outra missão, contra outra pessoa.
    expect(sameId(a.targetId, B)).toBe(false);
    expect(a.mission.key).not.toBe(before.mission.key);
    expect(a.kills).toBe(1);
    const view = await viewOf(world, roomId, A);
    expect(view.me.points).toBe(4);
    expect(await noticesTo(A, 'MISSION_DONE')).toHaveLength(1);
    expect(await withoutTarget(roomId)).toEqual([]);
  });

  it('a vítima nunca recebe nada que identifique o caçador', async () => {
    const { roomId, p, names } = await startGame(world, 5);
    const [A, B] = p;
    const leaks = async () => {
      const view = await viewOf(world, roomId, B);
      // O anfitrião recebe a lista de participantes para poder remover alguém; o resto não pode citar o caçador.
      const { players, ...restOfRoom } = view.room;
      // A micro-missão cita um colega sorteado, que pode ser qualquer um: não é pista.
      const { micro, ...rest } = view;
      const text = JSON.stringify({ ...rest, room: restOfRoom }) + JSON.stringify(await messagesTo(B));
      return text.match(new RegExp(`.{0,80}(${names[0]}\\b|${A}).{0,20}`))?.[0] ?? null;
    };
    await strike(world, roomId, A);
    expect(await leaks()).toBeNull();
    await world.engine.respond(B, 'CONTEST');
    expect(await leaks()).toBeNull();
    await world.engine.submitProof(A, PROOF);
    expect(await leaks()).toBeNull();
    expect((await viewOf(world, roomId, B)).accused.proofText).toBe(PROOF);
    await world.engine.verdict(B, 'CONCEDE');
    expect(await leaks()).toBeNull();
  });

  it('sem resposta em 30 min, confirma sozinha', async () => {
    const { roomId, p } = await startGame(world, 4);
    await strike(world, roomId, p[0]);
    world.clock.advance(29 * MIN);
    await world.engine.tick(roomId);
    expect((await attemptBy(p[0])).state).toBe('AWAITING_VICTIM_RESPONSE');
    world.clock.advance(2 * MIN);
    await world.engine.tick(roomId);
    expect((await attemptBy(p[0])).state).toBe('CONFIRMED');
    expect(await player(p[1])).toMatchObject({ status: 'ALIVE', caught: 1 });
    expect((await noticesTo(p[1], 'CAUGHT'))[0].text).toContain('O tempo de resposta acabou');
  });

  it('cliques repetidos marcam a missão uma vez só', async () => {
    const { p } = await startGame(world, 4);
    const { text } = (await player(p[0])).mission;
    const results = await Promise.allSettled([1, 2, 3].map(() => world.engine.claimKill(p[0], text)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await EliminationAttempt.countDocuments({ hunterId: p[0] })).toBe(1);
  });

  it('a mesma missão não vale duas vezes se o servidor cair logo depois de marcar', async () => {
    const { roomId, p } = await startGame(world, 5);
    const before = await player(p[0]);
    await world.engine.claimKill(p[0]);
    // O que fica no banco se a marcação foi gravada e a próxima missão não.
    const rollback = () => Player.updateOne({ _id: p[0] }, { $set: { mission: before.mission, targetId: before.targetId } });
    await rollback();
    await world.engine.claimKill(p[0], before.mission.text); // a pessoa toca de novo
    expect(await EliminationAttempt.countDocuments({ hunterId: p[0] })).toBe(1);
    expect((await player(p[0])).mission.key).not.toBe(before.mission.key);
    await rollback();
    await world.restart();
    await world.engine.tick(roomId);
    expect((await player(p[0])).mission.key).not.toBe(before.mission.key);
  });

  it('até 3 missões podem esperar resposta, cada uma com uma pessoa', async () => {
    const { roomId, p } = await startGame(world, 6);
    for (let i = 0; i < 3; i += 1) await world.engine.claimKill(p[0]);
    await expect(world.engine.claimKill(p[0])).rejects.toMatchObject({ code: 'TOO_MANY_OPEN' });
    const claims = await EliminationAttempt.find({ hunterId: p[0] }).lean();
    expect(new Set(claims.map((a) => String(a.victimId))).size).toBe(3);
    const { waiting } = await viewOf(world, roomId, p[0]);
    expect(waiting).toHaveLength(3);
    // O valor não aparece antes da hora: diria se mais alguém já marcou.
    expect(JSON.stringify(waiting)).not.toContain('points');
    world.clock.advance(6 * MIN);
    await world.engine.tick(roomId);
    await world.engine.respond(claims[1].victimId, 'ACCEPT');
    await world.engine.claimKill(p[0]);
  });

  it('duas acusações contra a mesma pessoa são respondidas uma de cada vez', async () => {
    const { roomId, p } = await startGame(world, 5);
    const [A, B, C] = p;
    await Player.updateOne({ _id: C }, { $set: { targetId: B } });
    await world.engine.claimKill(A);
    await strike(world, roomId, C);
    const first = (await viewOf(world, roomId, B)).accused.missionText;
    await world.engine.respond(B, 'ACCEPT', first);
    // Um segundo toque atrasado não responde pela outra acusação.
    await expect(world.engine.respond(B, 'ACCEPT', first)).rejects.toMatchObject({ code: 'STALE_STATE' });
    const view = await viewOf(world, roomId, B);
    expect(view.screen).toBe('VICTIM_ALERT');
    expect(view.accused.missionText).not.toBe(first);
    await world.engine.respond(B, 'ACCEPT', view.accused.missionText);
    // Pego duas vezes na mesma rodada, perde 1 ponto só.
    expect((await viewOf(world, roomId, B)).me).toMatchObject({ points: -1, score: { caught: 1 } });
    expect(await EliminationAttempt.countDocuments({ roomId, state: 'CONFIRMED' })).toBe(2);
  });

  it('quem está sendo acusado responde antes de atacar', async () => {
    const { roomId, p } = await startGame(world, 4);
    await strike(world, roomId, p[0]);
    await expect(world.engine.claimKill(p[1])).rejects.toMatchObject({ code: 'ANSWER_FIRST' });
  });

  it('quem marca primeiro não perde o ponto, mesmo que a confirmação demore mais', async () => {
    const { roomId, p } = await startGame(world, 5);
    const [A, B, C] = p;
    await world.engine.claimKill(B); // B marcou antes de ser pego por A
    world.clock.advance(MIN);
    await strike(world, roomId, A);
    await world.engine.respond(B, 'ACCEPT');
    expect((await viewOf(world, roomId, B)).me.points).toBe(-1);
    // A caçada de B não é anulada por ter sido pego.
    await world.engine.respond(C, 'ACCEPT');
    const b = await viewOf(world, roomId, B);
    expect(b.me.points).toBe(4); // foi a primeira da rodada
    expect((await noticesTo(B, 'MISSION_DONE'))[0].text).toContain('voltou');
    expect(await player(C)).toMatchObject({ status: 'ALIVE', caught: 1 });
  });

  it('quem marca depois de ser marcado ganha os pontos, mas perde 1', async () => {
    const { roomId, p } = await startGame(world, 5);
    const [A, B, C] = p;
    await world.engine.claimKill(A);
    world.clock.advance(MIN);
    world.clock.advance(5 * MIN);
    await world.engine.tick(roomId);
    await world.engine.respond(B, 'ACCEPT');
    await strike(world, roomId, B);
    await world.engine.respond(C, 'ACCEPT');
    const b = await viewOf(world, roomId, B);
    expect(b.me.points).toBe(2); // +3 pela segunda da rodada, −1 por ter sido pego
  });

  it('quem já marcou a sua não perde nada ao ser pego', async () => {
    const { roomId, p } = await startGame(world, 5);
    const [A, B, C] = p;
    await strike(world, roomId, B);
    await world.engine.respond(C, 'ACCEPT');
    await strike(world, roomId, A);
    await world.engine.respond(B, 'ACCEPT');
    expect((await viewOf(world, roomId, B)).me.points).toBe(4);
    expect((await noticesTo(B, 'CAUGHT'))[0].title).toContain('não perdeu ponto');
  });
});

describe('escudo do Médico', () => {
  it('bloqueia a primeira tentativa, avisa o caçador e não protege a segunda', async () => {
    const { roomId, p } = await startGame(world, 4, { roles: { 1: ['MEDIC', 1] } });
    const [A, B] = p;
    await strike(world, roomId, A);
    expect((await attemptBy(A)).state).toBe('BLOCKED_BY_SHIELD');
    let b = await player(B);
    expect(b.status).toBe('ALIVE');
    expect(b.abilityCharges).toBe(0);
    expect(await noticesTo(B, 'VICTIM_ALERT')).toHaveLength(0);
    expect(await noticesTo(A, 'SHIELD')).toHaveLength(1);
    expect((await viewOf(world, roomId, A)).me.points).toBe(0);

    await Player.updateOne({ _id: A }, { $set: { targetId: B } });
    await strike(world, roomId, A);
    expect((await attemptBy(A)).state).toBe('AWAITING_VICTIM_RESPONSE');
    await world.engine.respond(B, 'ACCEPT');
    b = await player(B);
    expect(b.caught).toBe(1);
  });
});

describe('contestação com recuo', () => {
  it('caçador recua: a missão não vale, e a vítima segue viva sem saber quem foi', async () => {
    const { roomId, p, names } = await startGame(world, 4);
    const [A, B] = p;
    await strike(world, roomId, A);
    await world.engine.respond(B, 'CONTEST');
    expect((await attemptBy(A)).state).toBe('DISPUTE_AWAITING_HUNTER_PROOF');
    expect((await viewOf(world, roomId, A)).screen).toBe('HUNTER_PROOF');
    expect((await viewOf(world, roomId, B)).screen).toBe('DASHBOARD');
    expect(await noticesTo(A, 'PROOF_REQUESTED')).toHaveLength(1);

    expect((await viewOf(world, roomId, A)).proof.targetName).toBe(names[1]);
    const current = (await player(A)).mission.key;
    await world.engine.retreat(A);
    expect((await attemptBy(A)).state).toBe('CANCELLED_BY_HUNTER');
    // A missão atual, com outra pessoa, continua.
    expect(await player(A)).toMatchObject({ kills: 0, mission: { key: current } });
    const b = await player(B);
    expect(b.status).toBe('ALIVE');
    expect(b.oathsRemaining).toBe(1);
    expect(JSON.stringify(b.notices)).not.toContain(names[0]);
  });

  it('caçador que não responde a tempo recua automaticamente', async () => {
    const { roomId, p } = await startGame(world, 4);
    await strike(world, roomId, p[0]);
    await world.engine.respond(p[1], 'CONTEST');
    world.clock.advance(31 * MIN);
    await world.engine.tick(roomId);
    expect((await attemptBy(p[0])).state).toBe('CANCELLED_BY_HUNTER');
    expect((await player(p[1])).status).toBe('ALIVE');
  });
});

describe('contestação com Juramento', () => {
  it('anula a missão, gasta o Juramento e grava o OathLog', async () => {
    const { roomId, p, names } = await startGame(world, 4);
    const [A, B] = p;
    const { mission } = await player(A);
    await strike(world, roomId, A);
    await world.engine.respond(B, 'CONTEST');
    await world.engine.submitProof(A, `  ${PROOF}  `);
    expect((await viewOf(world, roomId, B)).screen).toBe('VICTIM_VERDICT');
    await world.engine.verdict(B, 'OATH');

    expect((await attemptBy(A)).state).toBe('OVERTURNED_BY_OATH');
    const [a, b] = [await player(A), await player(B)];
    expect(b.status).toBe('ALIVE');
    expect(b.oathsRemaining).toBe(0);
    expect(a.kills).toBe(0);
    const logs = await OathLog.find({ roomId }).lean();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      hunterName: names[0],
      victimName: names[1],
      missionText: mission.text,
      hunterProofText: PROOF,
      timestamp: world.clock(),
    });

    // Segunda contestação: sem Juramento, só resta aceitar.
    await Player.updateOne({ _id: A }, { $set: { targetId: B } });
    await strike(world, roomId, A);
    await world.engine.respond(B, 'CONTEST');
    await world.engine.submitProof(A, PROOF);
    await expect(world.engine.verdict(B, 'OATH')).rejects.toMatchObject({ code: 'NO_OATHS' });
    await world.engine.verdict(B, 'CONCEDE');
    expect((await player(B)).caught).toBe(1);
  });

  it('valida a prova', async () => {
    const { roomId, p } = await startGame(world, 4);
    await Player.updateOne({ _id: p[0] }, { $set: { realName: 'João Pedro' } });
    await strike(world, roomId, p[0]);
    await world.engine.respond(p[1], 'CONTEST');
    await expect(world.engine.submitProof(p[0], 'curta')).rejects.toMatchObject({ code: 'INVALID_PROOF' });
    await expect(world.engine.submitProof(p[0], 'x'.repeat(161))).rejects.toMatchObject({ code: 'INVALID_PROOF' });
    await expect(world.engine.submitProof(p[0], 'Eu, joao, te vi na sala')).rejects.toMatchObject({ code: 'PROOF_REVEALS_NAME' });
    await world.engine.submitProof(p[0], 'x'.repeat(160));
  });

  it('só o papel certo age em cada estado', async () => {
    const { roomId, p } = await startGame(world, 4);
    await strike(world, roomId, p[0]);
    for (const wrong of [
      () => world.engine.respond(p[0], 'ACCEPT'),
      () => world.engine.respond(p[2], 'ACCEPT'),
      () => world.engine.submitProof(p[0], PROOF),
      () => world.engine.retreat(p[0]),
      () => world.engine.verdict(p[1], 'OATH'),
    ]) {
      await expect(wrong()).rejects.toMatchObject({ code: 'STALE_STATE' });
    }
    await expect(world.engine.respond(p[1], 'QUALQUER')).rejects.toMatchObject({ code: 'INVALID_ACTION' });
    expect((await attemptBy(p[0])).state).toBe('AWAITING_VICTIM_RESPONSE');
  });
});

describe('W.O.', () => {
  it('quem caçava o desistente recebe outro alvo e um aviso', async () => {
    const { roomId, p } = await startGame(world, 4);
    const [A, B] = p;
    const before = await player(A);
    await world.engine.leave(B);
    const [a, b] = [await player(A), await player(B)];
    expect(b.status).toBe('ELIMINATED_WO');
    expect(a.mission.key).not.toBe(before.mission.key);
    expect(a.kills).toBe(0);
    const [notice] = await noticesTo(A, 'NEW_TARGET');
    expect(notice.title).toContain('saiu do jogo');
    expect(await withoutTarget(roomId)).toEqual([]);
  });

  it('quem cumpriu não perde os pontos porque o alvo foi embora; as marcações de quem saiu caem', async () => {
    const { roomId, p } = await startGame(world, 5);
    const [A, B, C] = p;
    await world.engine.claimKill(A);
    await strike(world, roomId, B);
    await world.engine.leave(B);
    expect((await attemptBy(A)).state).toBe('CONFIRMED');
    expect((await viewOf(world, roomId, A)).me).toMatchObject({ points: 4, kills: 1 });
    expect((await attemptBy(B)).state).toBe('VOIDED');
    expect((await viewOf(world, roomId, C)).screen).toBe('DASHBOARD');
    expect(await withoutTarget(roomId)).toEqual([]);
  });

  it('remoção pelo anfitrião tem o mesmo efeito; outros jogadores não podem remover', async () => {
    const { roomId, hostId, p } = await startGame(world, 4);
    const victim = p.find((x) => !sameId(x, hostId));
    const other = p.find((x) => !sameId(x, hostId) && !sameId(x, victim));
    await expect(world.engine.kick(other, victim)).rejects.toMatchObject({ code: 'NOT_HOST' });
    await world.engine.kick(hostId, victim);
    expect((await player(victim)).status).toBe('ELIMINATED_WO');
    expect(await withoutTarget(roomId)).toEqual([]);
  });

  it('saídas em sequência terminam com 1 vencedor', async () => {
    const { roomId, p } = await startGame(world, 4);
    for (const x of p.slice(1)) await world.engine.leave(x);
    const r = await room(roomId);
    expect(r.status).toBe('FINISHED');
    expect(sameId(r.winnerId, p[0])).toBe(true);
    expect(r.winReason).toBe('LAST_STANDING');
  });
});

describe('soneca', () => {
  it('o prazo da vítima para às 2h e volta às 8h', async () => {
    world.clock.set('2026-12-25T01:40:00-04:00');
    const { roomId, p } = await startGame(world, 4, {
      settings: { sleepWindowEnabled: true, sleepStartHour: 2, sleepEndHour: 8 },
    });
    await world.engine.claimKill(p[0]);
    world.clock.set('2026-12-25T01:50:00-04:00');
    await world.engine.tick(roomId);
    expect((await attemptBy(p[0])).deadlineAt).toEqual(new Date('2026-12-25T08:20:00-04:00'));
    world.clock.set('2026-12-25T07:59:00-04:00');
    await world.engine.tick(roomId);
    expect((await player(p[1])).caught).toBe(0);
    // Missões continuam valendo na madrugada.
    await world.engine.claimKill(p[2]);
    world.clock.set('2026-12-25T08:21:00-04:00');
    await world.engine.tick(roomId);
    expect((await player(p[1])).caught).toBe(1);
    world.clock.advance(HOUR);
  });
});
