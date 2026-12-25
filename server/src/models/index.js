import mongoose from 'mongoose';
import { ATTEMPT } from '../engine/attemptMachine.js';
import {
  ELIMINATION_REASON,
  MISSION_CATEGORY,
  PHASE,
  PLAYER_STATUS,
  ROLE,
  ROOM_STATUS,
  RULES,
  SETTINGS_DEFAULTS,
} from '../engine/constants.js';

const { Schema } = mongoose;
const { ObjectId } = Schema.Types;
const values = Object.values;

/* ------------------------------------------------------------------ Sala */
const settingsSchema = new Schema(
  {
    endsAt: { type: Date, required: true },
    lives: { type: Number, default: SETTINGS_DEFAULTS.lives },
    sleepWindowEnabled: { type: Boolean, default: SETTINGS_DEFAULTS.sleepWindowEnabled },
    sleepStartHour: { type: Number, default: SETTINGS_DEFAULTS.sleepStartHour },
    sleepEndHour: { type: Number, default: SETTINGS_DEFAULTS.sleepEndHour },
    eliminationDelayMinSec: { type: Number, default: SETTINGS_DEFAULTS.eliminationDelayMinSec },
    eliminationDelayMaxSec: { type: Number, default: SETTINGS_DEFAULTS.eliminationDelayMaxSec },
    responseTimeoutMin: { type: Number, default: SETTINGS_DEFAULTS.responseTimeoutMin },
    whatsappNewMissions: { type: Boolean, default: SETTINGS_DEFAULTS.whatsappNewMissions },
  },
  { _id: false },
);

const roomSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    status: { type: String, enum: values(ROOM_STATUS), default: ROOM_STATUS.LOBBY, index: true },
    hostPlayerId: { type: ObjectId, ref: 'Player' },
    settings: { type: settingsSchema, required: true },
    timezone: { type: String, required: true },

    phase: { type: String, enum: values(PHASE), default: PHASE.WARMUP },
    // Marcos da partida: todos gravados no início, nenhum timer vive em memória.
    startedAt: Date,
    accelerationAt: Date,
    suddenDeathAt: Date,
    tiebreakAt: Date,
    votingEndsAt: Date,
    endsAt: Date,
    tiebreakActive: { type: Boolean, default: false },

    // Rodada atual. O relógio só ganha hora depois da primeira missão marcada, e
    // só aparece para os jogadores a partir de clockAt.
    round: { type: Number, default: 0 },
    roundStartedAt: Date,
    roundClockAt: Date,
    roundEndsAt: Date,
    roundClockOn: { type: Boolean, default: false },
    // Rodadas encerradas. `loserId` fica vazio quando ninguém perdeu nada.
    rounds: {
      type: [{ _id: false, number: Number, endedAt: Date, waitMs: Number, alive: Number, loserId: { type: ObjectId, ref: 'Player' }, out: Boolean }],
      default: [],
    },

    // As micro-missões chegam em ondas, iguais para todos.
    nextMicroAt: Date,
    // Próxima missão que o jogo troca de surpresa.
    nextSurpriseAt: Date,
    // Próxima troca de papéis. Vazio quando não haverá mais nenhuma.
    nextRolesAt: Date,
    // Próximo aviso geral por WhatsApp (se houver um pedido) e o último enviado.
    // Avisos gerais que já saíram. Ficam no app, para quem não recebeu a mensagem.
    bulletins: { type: [{ _id: false, kind: String, at: Date }], default: [] },
    broadcastDueAt: Date,
    broadcastKind: String,
    lastBroadcastAt: Date,

    finishedAt: Date,
    winnerId: { type: ObjectId, ref: 'Player' },
    winReason: { type: String, enum: ['LAST_STANDING', 'TIEBREAK_VOTE'] },
  },
  { timestamps: true },
);

/* --------------------------------------------------------------- Jogador */
const currentMissionSchema = new Schema(
  { key: String, text: String, category: String, freeSwap: Boolean, assignedAt: Date },
  { _id: false },
);
const noteSchema = new Schema({ id: String, kind: String, title: String, text: String, at: Date }, { _id: false });

const playerSchema = new Schema(
  {
    roomId: { type: ObjectId, ref: 'Room', required: true },
    token: { type: String, required: true, unique: true },
    realName: { type: String, required: true },
    whatsapp: { type: String, required: true },
    status: { type: String, enum: values(PLAYER_STATUS), default: PLAYER_STATUS.ALIVE },
    onboardedAt: Date,

    role: { type: String, enum: values(ROLE) },
    roleSince: Date,
    // Cargas do poder do papel atual. As trocas compradas com pontos ficam à
    // parte, porque não se perdem quando o papel muda.
    abilityCharges: { type: Number, default: 0 },
    swapCharges: { type: Number, default: 0 },
    oathsRemaining: { type: Number, default: RULES.OATHS_PER_PLAYER },

    // Quem morre mantém o targetId: é por ele que o círculo se refecha.
    targetId: { type: ObjectId, ref: 'Player' },
    mission: currentMissionSchema,
    missionDueAt: Date,
    missionHistory: { type: [String], default: [] },
    cooldownUntil: Date,
    cooldownReason: String,

    livesLeft: { type: Number, default: 0 },
    // Rodadas em que esta pessoa perdeu uma vida.
    lostRounds: { type: [Number], default: [] },
    // Última rodada em que cumpriu a missão: nela, não pode perder vida.
    safeRound: { type: Number, default: 0 },
    // Missões cumpridas, com confirmação, e vezes em que foi pego desprotegido.
    kills: { type: Number, default: 0 },
    caught: { type: Number, default: 0 },
    lastKillAt: Date,
    markedAt: Date,
    markHintUsed: { type: Boolean, default: false },
    hints: { type: [noteSchema], default: [] },

    microDone: { type: Number, default: 0 },
    // Os pontos ganhos são calculados (ver engine/points.js); só o gasto é gravado.
    pointsSpent: { type: Number, default: 0 },
    // A missão de que fala a última dica comprada. Nunca sai do servidor.
    lastTipAbout: String,
    haunting: currentMissionSchema,
    hauntingHistory: { type: [String], default: [] },

    notices: { type: [noteSchema], default: [] },

    eliminatedAt: Date,
    eliminationReason: { type: String, enum: values(ELIMINATION_REASON) },
    // Quem chegou vivo ao fim. Se foram menos de 3, os últimos a cair completam o
    // pódio. Os outros fantasmas ficam fora do ranking.
    placement: Number,
  },
  { timestamps: true },
);
playerSchema.index({ roomId: 1, whatsapp: 1 }, { unique: true });

/* ------------------------------------------------ Tentativa de eliminação */
const attemptSchema = new Schema(
  {
    roomId: { type: ObjectId, ref: 'Room', required: true, index: true },
    hunterId: { type: ObjectId, ref: 'Player', required: true },
    victimId: { type: ObjectId, ref: 'Player', required: true },
    round: { type: Number, required: true },
    claimedAt: { type: Date, required: true },
    missionKey: String,
    missionText: { type: String, required: true },
    state: { type: String, enum: values(ATTEMPT), default: ATTEMPT.PENDING_DELAY },
    open: { type: Boolean, default: true },
    // Um estado final só vira "settled" depois que todos os efeitos (pontos,
    // proteção, cooldown, avisos) foram gravados. O scheduler retoma os pendentes.
    settled: { type: Boolean, default: false },
    triggerAt: { type: Date, required: true },
    deadlineAt: Date,
    disputed: { type: Boolean, default: false },
    hunterProofText: String,
    resolvedAt: Date,
    history: [{ _id: false, state: String, event: String, at: Date }],
  },
  { timestamps: true },
);
// O banco garante no máximo uma tentativa aberta por caçador e por vítima.
attemptSchema.index({ hunterId: 1 }, { unique: true, partialFilterExpression: { open: true }, name: 'one_open_per_hunter' });
attemptSchema.index({ victimId: 1 }, { unique: true, partialFilterExpression: { open: true }, name: 'one_open_per_victim' });
attemptSchema.index({ roomId: 1, settled: 1 });
attemptSchema.index({ roomId: 1, round: 1 });

/* ------------------------------------------------------------- Juramentos */
const oathLogSchema = new Schema({
  roomId: { type: ObjectId, ref: 'Room', required: true, index: true },
  attemptId: { type: ObjectId, ref: 'EliminationAttempt', required: true, unique: true },
  hunterId: { type: ObjectId, ref: 'Player' },
  victimId: { type: ObjectId, ref: 'Player' },
  hunterName: { type: String, required: true },
  victimName: { type: String, required: true },
  missionText: { type: String, required: true },
  hunterProofText: { type: String, required: true },
  timestamp: { type: Date, required: true },
});

/* ---------------------------------------------------------------- Missões */
const missionSchema = new Schema({
  key: { type: String, required: true, unique: true },
  category: { type: String, enum: values(MISSION_CATEGORY), required: true, index: true },
  text: { type: String, required: true },
  // O que a vítima lê ao comprar uma dica. Só as missões de eliminação têm.
  tip: String,
  // Pode ser trocada sem gastar carga (missões com álcool).
  freeSwap: { type: Boolean, default: false },
  active: { type: Boolean, default: true },
});

const microMissionSchema = new Schema(
  {
    roomId: { type: ObjectId, ref: 'Room', required: true, index: true },
    playerId: { type: ObjectId, ref: 'Player', required: true, index: true },
    colleagueId: { type: ObjectId, ref: 'Player' },
    key: String,
    text: { type: String, required: true },
    status: { type: String, enum: ['ACTIVE', 'DONE', 'EXPIRED'], default: 'ACTIVE' },
    expiresAt: Date,
    doneAt: Date,
  },
  { timestamps: true },
);

/* ------------------------------------------------- Log da sala e votação */
const gameEventSchema = new Schema({
  roomId: { type: ObjectId, ref: 'Room', required: true },
  type: { type: String, required: true },
  text: { type: String, required: true },
  at: { type: Date, required: true },
  dedupeKey: { type: String, required: true, unique: true },
});
gameEventSchema.index({ roomId: 1, at: -1 });

const voteSchema = new Schema(
  {
    roomId: { type: ObjectId, ref: 'Room', required: true },
    voterId: { type: ObjectId, ref: 'Player', required: true },
    candidateId: { type: ObjectId, ref: 'Player', required: true },
  },
  { timestamps: true },
);
voteSchema.index({ roomId: 1, voterId: 1 }, { unique: true });

/* ------------------------------------------------- Fila de WhatsApp */
const whatsappMessageSchema = new Schema(
  {
    roomId: { type: ObjectId, ref: 'Room' },
    playerId: { type: ObjectId, ref: 'Player' },
    toName: String,
    to: { type: String, required: true },
    kind: { type: String, required: true },
    body: { type: String, required: true },
    // Igual para a sala inteira: junta as cópias de um mesmo aviso.
    wave: String,
    status: { type: String, enum: ['QUEUED', 'SENT', 'MOCKED', 'FAILED', 'EXPIRED'], default: 'QUEUED' },
    tries: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    lastError: String,
    // Por que falhou: NUMBER, CONFIG, DOWN ou REFUSED (ver services/whatsapp.js).
    reason: String,
    sentAt: Date,
    dedupeKey: { type: String, required: true, unique: true },
  },
  { timestamps: true },
);
whatsappMessageSchema.index({ status: 1, nextAttemptAt: 1 });
whatsappMessageSchema.index({ roomId: 1, _id: -1 });
whatsappMessageSchema.index({ wave: 1 });

/* ------------------------------------------------ Notificações no celular */
const pushDeviceSchema = new Schema({
  endpoint: { type: String, required: true, unique: true },
  playerId: { type: ObjectId, ref: 'Player', required: true, index: true },
  roomId: { type: ObjectId, ref: 'Room', required: true, index: true },
  keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
  // Renovado sempre que o app abre. Aparelho parado há 30 dias sai sozinho.
  seenAt: { type: Date, required: true, expires: 30 * 24 * 60 * 60 },
});

/** Chaves que o próprio servidor cria (hoje, só a das notificações). */
const appSecretSchema = new Schema({ _id: String, publicKey: String, privateKey: String });

export const Room = mongoose.model('Room', roomSchema);
export const Player = mongoose.model('Player', playerSchema);
export const EliminationAttempt = mongoose.model('EliminationAttempt', attemptSchema);
export const OathLog = mongoose.model('OathLog', oathLogSchema);
export const Mission = mongoose.model('Mission', missionSchema);
export const MicroMission = mongoose.model('MicroMission', microMissionSchema);
export const GameEvent = mongoose.model('GameEvent', gameEventSchema);
export const Vote = mongoose.model('Vote', voteSchema);
export const WhatsappMessage = mongoose.model('WhatsappMessage', whatsappMessageSchema);
export const PushDevice = mongoose.model('PushDevice', pushDeviceSchema);
export const AppSecret = mongoose.model('AppSecret', appSecretSchema);
