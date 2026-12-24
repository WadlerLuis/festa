import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seededRng } from '../src/engine/random.js';
import { EliminationAttempt, Player, WhatsappMessage } from '../src/models/index.js';
import { MIN, circleOfAlive, createWorld, room, startGame, viewOf } from './helpers.js';

let world;
beforeAll(async () => {
  world = await createWorld('t_simulation');
});
afterAll(() => world.close());

describe('partidas inteiras simuladas', () => {
  it.each([1, 2, 3, 4])('semente %i: círculo sempre fechado e exatamente 1 vencedor', async (seed) => {
    const rng = seededRng(seed * 101);
    const { roomId, p } = await startGame(world, 9, { settings: { hours: 6, sleepWindowEnabled: seed % 2 === 0 } });
    const attemptOf = (query) => EliminationAttempt.findOne({ ...query, open: true }).lean();
    let r = await room(roomId);
    for (let step = 0; r.status === 'ACTIVE'; step += 1) {
      expect(step).toBeLessThan(400);
      for (const x of p) {
        const dice = rng.int(100);
        const asVictim = await attemptOf({ victimId: x });
        const asHunter = await attemptOf({ hunterId: x });
        const e = world.engine;
        const tryAct = (action) => action.catch((err) => expect(err.name).toBe('GameError'));
        if (asVictim?.state === 'AWAITING_VICTIM_RESPONSE') {
          if (dice < 70) await tryAct(e.respond(x, dice < 30 ? 'ACCEPT' : 'CONTEST'));
        } else if (asVictim?.state === 'DISPUTE_AWAITING_VICTIM_VERDICT') await tryAct(e.verdict(x, dice < 50 ? 'CONCEDE' : 'OATH'));
        else if (asHunter?.state === 'DISPUTE_AWAITING_HUNTER_PROOF') await tryAct(dice < 60 ? e.submitProof(x, 'Foi perto da piscina ontem') : e.retreat(x));
        else if (dice < 25) await tryAct(e.claimKill(x));
        else if (dice === 99) await tryAct(e.leave(x));
        else if (dice > 90) await tryAct(e.swapMission(x));
      }
      world.clock.advance(rng.int(12) * MIN);
      await world.engine.tick(roomId);
      if (step % 7 === 0) await world.restart();
      r = await room(roomId);
      if (r.status === 'ACTIVE') expect((await circleOfAlive(roomId)).closed).toBe(true);
    }
    const all = await Player.find({ roomId }).lean();
    expect(all.filter((x) => x.status === 'ALIVE').map((x) => String(x._id))).toEqual([String(r.winnerId)]);
    // Ranking: só quem chegou vivo ao fim, em sequência a partir do 1º.
    const survivors = all.filter((x) => x.status === 'ALIVE' || x.eliminationReason === 'TIEBREAK').length;
    const placements = all.filter((x) => x.placement).map((x) => x.placement).sort((a, b) => a - b);
    expect(placements).toEqual(Array.from({ length: survivors }, (_, i) => i + 1));
    expect(r.finishedAt <= r.endsAt).toBe(true);
    expect(await EliminationAttempt.countDocuments({ roomId, $or: [{ open: true }, { settled: false }] })).toBe(0);

    const { dossier, screen } = await viewOf(world, roomId, p[0]);
    expect(screen).toBe('DOSSIER');
    expect(dossier.timeline).toHaveLength(8);
    expect(dossier.ranking[0].name).toBe(dossier.winnerName);
    expect(dossier.ranking.length + dossier.ghosts.length).toBe(9);
    expect(await WhatsappMessage.countDocuments({ roomId, kind: 'FINISHED' })).toBe(9);
  }, 60_000);
});
