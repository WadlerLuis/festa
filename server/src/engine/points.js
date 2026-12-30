import { RULES } from './constants.js';

/** Quanto vale uma missão cumprida. O valor é fixado na marcação, pela ordem na rodada. */
export const missionPoints = (attempt) => attempt.points ?? RULES.POINTS.KILL;

/**
 * Saldo de pontos, que pode ficar negativo. Derivar dos contadores (em vez de somar
 * a cada evento) impede que uma acusação reprocessada depois de uma queda conte
 * duas vezes.
 */
export const pointsOf = (player) =>
  player.microDone * RULES.POINTS.MICRO +
  (player.killPoints ?? player.kills * RULES.POINTS.KILL) +
  (player.caught ?? 0) * RULES.POINTS.CAUGHT -
  (player.pointsSpent ?? 0);
