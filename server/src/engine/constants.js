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
  // Menos pontos no fim de uma rodada, sem mais vidas.
  ROUND: 'ROUND',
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
  // Rodadas. O relógio de cada uma é calculado para a partida acabar perto da
  // hora marcada (ver roundLength em time.js). Aqui ficam só os limites.
  ROUND_MIN_MS: 5 * MIN,
  // Folga para as acusações que ainda estão em aberto quando o relógio zera.
  ROUND_CLOSING_MS: 4 * MIN,
  ROUND_CLOSING_RESPONSE_MS: 5 * MIN,
  // Palpite de quanto uma pessoa leva para cumprir uma missão. As rodadas vão
  // mostrando o ritmo de verdade. ROUND_ALERT_MS é o tempo médio até o aviso.
  ROUND_EFFORT_GUESS_MS: 1 * HOUR,
  ROUND_ALERT_MS: 4 * MIN,

  // Pontos: a primeira missão da rodada vale mais que a segunda, e a segunda mais
  // que as outras. Ser pego antes de marcar a sua tira 1, uma vez por rodada.
  POINTS: { MICRO: 1, KILL_BY_ORDER: [4, 3], KILL: 2, CAUGHT: -1 },
  REWARD_COST: { TIP: 2, SWAP: 2 },

  PROOF_MIN: 10,
  PROOF_MAX: 160,

  // Quem marca uma missão já recebe a próxima. O limite segura quem marcaria
  // várias de mentira antes de alguém poder contestar.
  MAX_OPEN_CLAIMS: 3,

  // Missões que mudam de surpresa: por período de papéis, perto de metade dos
  // vivos passa por uma. É o mesmo tanto de sustos que os Sabotadores conseguem
  // dar, para ninguém saber se foi o jogo ou uma pessoa.
  SURPRISES_PER_PLAYER: 0.5,
  SURPRISE_INTERVAL_MIN_MS: 3 * MIN,

  // Fim por tempo. Na reta final, respostas rápidas. Depois as missões param, as
  // últimas são conferidas e, se houver empate em primeiro, a festa vota.
  TIEBREAK_BEFORE_END_MS: 30 * MIN,
  TIEBREAK_RESPONSE_MS: 3 * MIN,
  PLAY_ENDS_BEFORE_MS: 6 * MIN,
  DECIDE_BEFORE_END_MS: 4 * MIN,
  VOTING_CLOSES_BEFORE_END_MS: 1 * MIN,

  // "Marcado": sem pegar ninguém por 20% da partida (mínimo de 10 min).
  MARK_AFTER_FRACTION: 0.2,
  MARK_AFTER_MIN_MS: 10 * MIN,

  // Micro-missões: intervalo proporcional à partida, entre 5 e 60 min.
  MICRO_INTERVAL_FRACTION: 1 / 32,
  MICRO_INTERVAL_MIN_MS: 5 * MIN,
  MICRO_INTERVAL_MAX_MS: 60 * MIN,

  // Avisos por WhatsApp vão para todos de uma vez, então são agrupados: no
  // máximo um a cada 15 min, ou menos quando o prazo de resposta ou a rodada são curtos.
  BROADCAST_INTERVAL_MS: 15 * MIN,
  // Quantos avisos gerais ficam guardados no app.
  MAX_BULLETINS: 30,
});

export const SETTINGS_DEFAULTS = Object.freeze({
  lives: 1,
  sleepWindowEnabled: true,
  sleepStartHour: 2,
  sleepEndHour: 8,
  eliminationDelayMinSec: 180,
  eliminationDelayMaxSec: 300,
  responseTimeoutMin: 30,
  whatsappNewMissions: true,
});

export const SETTINGS_LIMITS = Object.freeze({
  lives: [1, 3],
  sleepStartHour: [0, 23],
  sleepEndHour: [0, 23],
  eliminationDelayMinSec: [5, 3600],
  eliminationDelayMaxSec: [5, 3600],
  responseTimeoutMin: [2, 120],
});
