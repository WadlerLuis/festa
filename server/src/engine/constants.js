const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
export { SEC, MIN, HOUR };

export const ROOM_STATUS = Object.freeze({ LOBBY: 'LOBBY', ACTIVE: 'ACTIVE', FINISHED: 'FINISHED' });

export const PLAYER_STATUS = Object.freeze({
  ALIVE: 'ALIVE',
  GHOST: 'GHOST',
  ELIMINATED_WO: 'ELIMINATED_WO',
});

export const PHASE = Object.freeze({
  WARMUP: 'WARMUP',
  ACCELERATION: 'ACCELERATION',
  SUDDEN_DEATH: 'SUDDEN_DEATH',
});

export const PHASE_LABEL = Object.freeze({
  WARMUP: 'Aquecimento',
  ACCELERATION: 'Aceleração',
  SUDDEN_DEATH: 'Morte Súbita',
});

export const ROLE = Object.freeze({
  SURVIVOR: 'SURVIVOR',
  MEDIC: 'MEDIC',
  DETECTIVE: 'DETECTIVE',
  SABOTEUR: 'SABOTEUR',
});

export const MISSION_CATEGORY = Object.freeze({
  WARMUP: 'WARMUP',
  ACCELERATION: 'ACCELERATION',
  SUDDEN_DEATH: 'SUDDEN_DEATH',
  MICRO: 'MICRO',
  HAUNTING: 'HAUNTING',
});

export const ELIMINATION_REASON = Object.freeze({
  MISSION: 'MISSION',
  WO: 'WO',
  TIEBREAK: 'TIEBREAK',
});

/** Cortes de fase, em fração do tempo total da partida. */
export const PHASE_CUTS = Object.freeze({ ACCELERATION: 0.5, SUDDEN_DEATH: 0.85 });

export const RULES = Object.freeze({
  MIN_PLAYERS: 3,
  MAX_PLAYERS: 60,
  // O anfitrião escolhe a data e a hora do fim, dentro destes limites.
  MIN_DURATION_MS: 1 * HOUR,
  MAX_DURATION_MS: 72 * HOUR,
  DEFAULT_DURATION_MS: 32 * HOUR,
  OATHS_PER_PLAYER: 1,
  // Cargas do poder de cada papel. Valem até a próxima troca de papéis.
  ABILITY_CHARGES: { SURVIVOR: 2, MEDIC: 1, DETECTIVE: 1, SABOTEUR: 2 },
  // Troca de papéis: intervalo proporcional à partida, entre 20 min e 4 h.
  ROLES_INTERVAL_FRACTION: 1 / 6,
  ROLES_INTERVAL_MIN_MS: 20 * MIN,
  ROLES_INTERVAL_MAX_MS: 4 * HOUR,
  MICRO_PER_SWAP: 2,

  PROOF_MIN: 10,
  PROOF_MAX: 160,

  // Cooldown depois de uma eliminação confirmada, por fase.
  KILL_COOLDOWN_MS: { WARMUP: 15 * MIN, ACCELERATION: 5 * MIN, SUDDEN_DEATH: 0 },
  SHIELD_COOLDOWN_MS: 20 * MIN,
  RETREAT_COOLDOWN_MS: 30 * MIN,
  OATH_COOLDOWN_MS: 20 * MIN,

  SUDDEN_DEATH_DELAY_SEC: [30, 60],

  // Desempate: reta final com eliminação rápida e votação.
  TIEBREAK_BEFORE_END_MS: 30 * MIN,
  TIEBREAK_DELAY_SEC: [5, 10],
  TIEBREAK_RESPONSE_MS: 3 * MIN,
  TIEBREAK_COOLDOWN_CAP_MS: 1 * MIN,
  VOTING_CLOSES_BEFORE_END_MS: 1 * MIN,

  // "Marcado": sem eliminar ninguém por 20% da partida (mínimo de 10 min).
  MARK_AFTER_FRACTION: 0.2,
  MARK_AFTER_MIN_MS: 10 * MIN,

  // Micro-missões: intervalo proporcional à partida, entre 5 e 60 min.
  MICRO_INTERVAL_FRACTION: 1 / 32,
  MICRO_INTERVAL_MIN_MS: 5 * MIN,
  MICRO_INTERVAL_MAX_MS: 60 * MIN,

  // Avisos por WhatsApp vão para todos de uma vez, então são agrupados: no
  // máximo um a cada 15 min, ou metade do prazo de resposta, se for menor.
  BROADCAST_INTERVAL_MS: 15 * MIN,
});

export const SETTINGS_DEFAULTS = Object.freeze({
  sleepWindowEnabled: true,
  sleepStartHour: 2,
  sleepEndHour: 8,
  eliminationDelayMinSec: 180,
  eliminationDelayMaxSec: 600,
  responseTimeoutMin: 30,
  whatsappNewMissions: true,
});

export const SETTINGS_LIMITS = Object.freeze({
  sleepStartHour: [0, 23],
  sleepEndHour: [0, 23],
  eliminationDelayMinSec: [5, 3600],
  eliminationDelayMaxSec: [5, 3600],
  responseTimeoutMin: [2, 120],
});
