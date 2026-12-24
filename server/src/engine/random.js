import { randomInt } from 'node:crypto';

/** Gerador padrão. Nos testes entra um gerador com semente. */
export const cryptoRng = { int: (maxExclusive) => (maxExclusive <= 1 ? 0 : randomInt(maxExclusive)) };

/** Gerador determinístico (mulberry32), para partidas reproduzíveis. */
export function seededRng(seed) {
  let a = seed >>> 0;
  return {
    int(maxExclusive) {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * maxExclusive);
    },
  };
}

export const pick = (rng, list) => list[rng.int(list.length)];

export const between = (rng, min, max) => min + rng.int(max - min + 1);

export function shuffle(rng, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
