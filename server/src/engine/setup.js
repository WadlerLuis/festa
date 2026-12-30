/** Sorteios da partida: círculo de alvos e papéis. */
import { ROLE } from './constants.js';
import { pick, shuffle } from './random.js';

/**
 * Próximo alvo de uma pessoa: nunca o último, se houver outro. Prefere quem ela
 * caçou menos vezes e, entre esses, quem tem menos gente atrás.
 */
export function pickTarget(rng, { candidates, last, times, hunters }) {
  const others = candidates.filter((x) => x !== last);
  let pool = others.length ? others : candidates;
  for (const cost of [times, hunters]) {
    const lowest = Math.min(...pool.map(cost));
    pool = pool.filter((x) => cost(x) === lowest);
  }
  return pick(rng, pool);
}

/**
 * Círculo fechado: cada id caça o próximo. Devolve Map(caçador -> alvo). Com
 * `previous` (id -> alvo anterior), evita repetir alvos sempre que possível, e
 * `times(caçador, alvo)` faz preferir pares que ainda não aconteceram.
 */
export function buildCircle(rng, ids, previous = new Map(), times = () => 0) {
  let best;
  for (let i = 0; i < 40; i += 1) {
    const order = shuffle(rng, ids);
    const circle = new Map(order.map((id, j) => [id, order[(j + 1) % order.length]]));
    const cost = ids.reduce((sum, id) => sum + times(id, circle.get(id)) + (circle.get(id) === previous.get(id) ? 1000 : 0), 0);
    if (!best || cost < best.cost) best = { circle, cost };
    if (!cost) break;
  }
  return best.circle;
}

/**
 * Distribui os papéis com diferença máxima de 1 entre eles. Com `current`
 * (id -> papel atual), ninguém repete o papel que já tinha, sempre que possível.
 */
export function dealRoles(rng, ids, current = new Map()) {
  const roles = shuffle(rng, Object.values(ROLE));
  const dealt = new Map(shuffle(rng, ids).map((id, i) => [id, roles[i % roles.length]]));
  for (const [a, role] of dealt) {
    if (role !== current.get(a)) continue;
    // Troca com alguém para quem os dois papéis sejam novidade.
    const swap = [...dealt].find(([b, other]) => other !== role && current.get(b) !== role);
    if (!swap) continue;
    dealt.set(a, swap[1]);
    dealt.set(swap[0], role);
  }
  return dealt;
}
