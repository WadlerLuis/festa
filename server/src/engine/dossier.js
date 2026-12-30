/** Dossiê Final: só existe depois do fim da partida, quando não há mais segredo. */
import { ATTEMPT } from './attemptMachine.js';
import { ELIMINATION_REASON } from './constants.js';
import { missionPoints, pointsOf } from './points.js';

const id = (x) => (x ? String(x._id ?? x) : null);

const OUTCOME = {
  [ATTEMPT.CONFIRMED]: 'CONCEDED',
  [ATTEMPT.CANCELLED_BY_HUNTER]: 'RETREATED',
  [ATTEMPT.OVERTURNED_BY_OATH]: 'OATH',
  [ATTEMPT.VOIDED]: 'VOIDED',
};

/** Maior valor positivo de `score`; em empate, quem vem antes em `players`. */
function best(players, score) {
  const ranked = players
    .map((p) => ({ p, value: score(p) }))
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value);
  return ranked[0] ?? null;
}

/** `role` é o último papel que a pessoa teve. */
const summary = (p) => ({ id: id(p), name: p.realName, role: p.role, kills: p.kills, micros: p.microDone, points: pointsOf(p) });

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function buildDossier({ room, players, attempts, oaths }) {
  const byId = new Map(players.map((p) => [id(p), p]));
  const name = (x) => byId.get(id(x))?.realName ?? 'Desconhecido';
  // O ranking é de quem chegou vivo ao fim, com pelo menos os 3 últimos
  // sobreviventes. Os outros aparecem à parte.
  const ranking = players.filter((p) => p.placement).sort((a, b) => a.placement - b.placement);
  const ghosts = players.filter((p) => !p.placement).sort((a, b) => b.eliminatedAt - a.eliminatedAt);
  const everyone = [...ranking, ...ghosts];

  const missions = attempts
    .filter((a) => a.state === ATTEMPT.CONFIRMED)
    .map((a) => ({
      type: 'MISSION',
      at: a.resolvedAt,
      round: a.round,
      hunterName: name(a.hunterId),
      victimName: name(a.victimId),
      missionText: a.missionText,
      points: missionPoints(a),
      disputed: a.disputed,
    }));
  const rounds = room.rounds.map((r) => ({
    type: 'ROUND',
    at: r.endedAt,
    round: r.number,
    loserName: r.loserId ? name(r.loserId) : null,
    out: r.out,
  }));
  const exits = players
    .filter((p) => [ELIMINATION_REASON.WO, ELIMINATION_REASON.TIEBREAK].includes(p.eliminationReason))
    .map((p) => ({ type: p.eliminationReason, at: p.eliminatedAt, victimName: p.realName }));
  const timeline = [...missions, ...rounds, ...exits].sort((a, b) => a.at - b.at);

  // Os juramentos vêm do OathLog; as outras contestações, das tentativas.
  const wall = [
    ...oaths.map((o) => ({
      outcome: 'OATH',
      at: o.timestamp,
      hunterName: o.hunterName,
      victimName: o.victimName,
      missionText: o.missionText,
      hunterProofText: o.hunterProofText,
    })),
    ...attempts
      .filter((a) => a.disputed && a.state !== ATTEMPT.OVERTURNED_BY_OATH)
      .map((a) => ({
        outcome: OUTCOME[a.state] ?? 'VOIDED',
        at: a.resolvedAt,
        hunterName: name(a.hunterId),
        victimName: name(a.victimId),
        missionText: a.missionText,
        hunterProofText: a.hunterProofText ?? null,
      })),
  ].sort((a, b) => a.at - b.at);

  const escapes = new Map();
  for (const a of attempts) {
    if ([ATTEMPT.BLOCKED_BY_SHIELD, ATTEMPT.CANCELLED_BY_HUNTER, ATTEMPT.OVERTURNED_BY_OATH].includes(a.state)) {
      escapes.set(id(a.victimId), (escapes.get(id(a.victimId)) ?? 0) + 1);
    }
  }

  const badges = [];
  const add = (key, title, found, reason) => found && badges.push({ key, title, name: found.p.realName, reason: reason(found.value) });
  add('HUNTER', 'Caçador Implacável', best(everyone, (p) => p.kills), (n) => `Cumpriu ${plural(n, 'missão', 'missões')}`);
  add('LUCKY', 'Sobrevivente Sortudo', best(everyone, (p) => escapes.get(id(p)) ?? 0), (n) => `Escapou ${plural(n, 'vez', 'vezes')}`);
  add('CAMOUFLAGE', 'Rei da Camuflagem', best(everyone, (p) => p.microDone), (n) => plural(n, 'missão secundária', 'missões secundárias'));

  return {
    winnerName: name(room.winnerId),
    winReason: room.winReason,
    startedAt: room.startedAt,
    finishedAt: room.finishedAt,
    ranking: ranking.map((p) => ({ ...summary(p), placement: p.placement })),
    ghosts: ghosts.map((p) => ({ ...summary(p), left: p.eliminationReason === ELIMINATION_REASON.WO })),
    timeline,
    wall,
    badges,
  };
}
