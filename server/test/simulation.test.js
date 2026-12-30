import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seededRng } from '../src/engine/random.js';
import { EliminationAttempt, Player, WhatsappMessage } from '../src/models/index.js';
import { MIN, createWorld, room, startGame, viewOf, withoutTarget } from './helpers.js';

let world;
beforeAll(async () => {
  world = await createWorld('t_simulation');
});
afterAll(() => world.close());

describe('partidas inteiras simuladas', () => {
  it.each([1, 2, 3, 4, 5, 6])('semente %i: todos com alvo, no máximo 1 saída por rodada e exatamente 1 vencedor', async (seed) => {
    const rng = seededRng(seed * 101);
    const { roomId, p } = await startGame(world, 9, { settings: { hours: 6, lives: 1 + (seed % 3), sleepWindowEnabled: seed % 2 === 0 } });
    // Pode haver várias em aberto: olha a que está em um destes estados.
    const attemptOf = (query, ...states) => EliminationAttempt.findOne({ ...query, open: true, state: { $in: states } }).lean();
    let r = await room(roomId);
    for (let step = 0; r.status === 'ACTIVE'; step += 1) {
      expect(step).toBeLessThan(400);
      for (const x of p) {
        const dice = rng.int(100);
        const asVictim = await attemptOf({ victimId: x }, 'AWAITING_VICTIM_RESPONSE', 'DISPUTE_AWAITING_VICTIM_VERDICT');
        const asHunter = await attemptOf({ hunterId: x }, 'DISPUTE_AWAITING_HUNTER_PROOF');
        const e = world.engine;
        const tryAct = (action) => action.catch((err) => expect(err.name).toBe('GameError'));
        if (asVictim?.state === 'AWAITING_VICTIM_RESPONSE') {
          if (dice < 70) await tryAct(e.respond(x, dice < 30 ? 'ACCEPT' : 'CONTEST'));
        } else if (asVictim?.state === 'DISPUTE_AWAITING_VICTIM_VERDICT') await tryAct(e.verdict(x, dice < 50 ? 'CONCEDE' : 'OATH'));
        else if (asHunter?.state === 'DISPUTE_AWAITING_HUNTER_PROOF') await tryAct(dice < 60 ? e.submitProof(x, 'Foi perto da piscina ontem') : e.retreat(x));
        else if (dice < 25) await tryAct(e.claimKill(x));
        else if (dice === 99) await tryAct(e.leave(x));
        else if (dice > 90) await tryAct(e.swapMission(x));
        else if (dice > 80) await tryAct(e.completeMicro(x));
        else if (r.voteCandidates.length) await tryAct(e.vote(x, r.voteCandidates[dice % r.voteCandidates.length]));
        else if (dice > 70) await tryAct(e.redeem(x, dice % 2 ? 'TIP' : 'SWAP'));
      }
      // O servidor real confere a cada 5 s, então nunca pula a hora da apuração.
      const next = new Date(+world.clock() + rng.int(12) * MIN);
      world.clock.set(world.clock() < r.votingEndsAt && next > r.votingEndsAt ? r.votingEndsAt : next);
      await world.engine.tick(roomId);
      if (step % 7 === 0) await world.restart();
      r = await room(roomId);
      // No máximo uma vida por rodada.
      const lost = (await Player.find({ roomId }).lean()).flatMap((x) => x.lostRounds);
      expect(new Set(lost).size).toBe(lost.length);
      expect(lost.length).toBeLessThanOrEqual(r.rounds.length);
      if (r.status === 'ACTIVE') expect(await withoutTarget(roomId)).toEqual([]);
    }
    const all = await Player.find({ roomId }).lean();
    expect(all.filter((x) => x.status === 'ALIVE').map((x) => String(x._id))).toEqual([String(r.winnerId)]);
    for (const x of all) {
      // O placar bate com o que ficou registrado, missão por missão.
      const done = await EliminationAttempt.find({ hunterId: x._id, state: 'CONFIRMED' }).lean();
      expect(x.kills).toBe(done.length);
      expect(x.killPoints ?? 0).toBe(done.reduce((sum, q) => sum + q.points, 0));
      expect(x.lostRounds.length).toBeLessThanOrEqual(r.settings.lives);
    }
    // Ranking: quem chegou vivo ao fim, completado até 3 com os últimos a cair.
    const survivors = all.filter((x) => x.status === 'ALIVE' || x.eliminationReason === 'TIEBREAK').length;
    const fallen = all.filter((x) => x.eliminationReason === 'ROUND').length;
    const ranked = Math.max(survivors, Math.min(3, survivors + fallen));
    const placements = all.filter((x) => x.placement).map((x) => x.placement).sort((q, w) => q - w);
    expect(placements).toEqual(Array.from({ length: ranked }, (_, i) => i + 1));
    expect(r.finishedAt <= r.endsAt).toBe(true);
    expect(await EliminationAttempt.countDocuments({ roomId, $or: [{ open: true }, { settled: false }] })).toBe(0);

    const { dossier, screen } = await viewOf(world, roomId, p[0]);
    expect(screen).toBe('DOSSIER');
    // Uma saída por pessoa, menos a de quem venceu.
    expect(dossier.timeline.filter((x) => ['WO', 'TIEBREAK'].includes(x.type) || x.out)).toHaveLength(8);
    expect(dossier.ranking[0].name).toBe(dossier.winnerName);
    expect(dossier.ranking.length + dossier.ghosts.length).toBe(9);
    expect(await WhatsappMessage.countDocuments({ roomId, kind: 'FINISHED' })).toBe(9);
  }, 60_000);
});
