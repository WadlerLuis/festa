/** Sorteios da partida: círculo de alvos e papéis. */
import { ROLE } from './constants.js';
import { shuffle } from './random.js';

/** Círculo fechado: cada id caça o próximo. Devolve Map(caçador -> alvo). */
export function buildCircle(rng, ids) {
  const order = shuffle(rng, ids);
  return new Map(order.map((id, i) => [id, order[(i + 1) % order.length]]));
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
