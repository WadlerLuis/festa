/**
 * Motor do jogo: única fonte da verdade. Todo comando de jogador e todo tick do
 * scheduler passa por `#withRoom`, que serializa as operações da sala, aplica as
 * regras e grava o resultado. O frontend só recebe o estado já projetado.
 */
import { customAlphabet, nanoid } from 'nanoid';
import { EliminationAttempt, MicroMission, Mission, OathLog, Player, Room, Vote } from '../models/index.js';
import { ATTEMPT, EVENT, isOpen, nextState } from './attemptMachine.js';
import {
  ELIMINATION_REASON,
  MIN,
  MISSION_CATEGORY,
  PHASE,
  PLAYER_STATUS,
  ROLE,
  ROOM_STATUS,
  RULES,
  SEC,
  SETTINGS_DEFAULTS,
  SETTINGS_LIMITS,
} from './constants.js';
import { GameError } from './errors.js';
import { LOG, MSG, NEW_MISSION } from './messages.js';
import { KeyedMutex } from './mutex.js';
import { fold, normalizeName, normalizeWhatsapp } from './normalize.js';
import { between, cryptoRng, pick } from './random.js';
import { RoomContext, id } from './RoomContext.js';
import { buildCircle, dealRoles } from './setup.js';
import { addAwakeTime, buildSchedule, defaultEnd, isSleeping, phaseAt } from './time.js';

const newRoomCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 5);
const newToken = () => nanoid(32);
const { ALIVE, GHOST, ELIMINATED_WO } = PLAYER_STATUS;

const plus = (date, ms) => new Date(date.getTime() + ms);
const earliest = (a, b) => (a && a < b ? a : b);

export class GameEngine {
  #mutex = new KeyedMutex();
  #missions = new Map();

  /**
   * @param {object} deps
   * @param {{enqueue: Function}} deps.messenger fila de WhatsApp (só avisos para a sala toda)
   * @param {() => Date} [deps.clock]
   * @param {{int: (n: number) => number}} [deps.rng]
   * @param {(roomId: string) => void} [deps.onRoomChanged]
   * @param {string} [deps.timezone]
   */
  constructor({ messenger, clock = () => new Date(), rng = cryptoRng, onRoomChanged = () => {}, timezone = 'America/Cuiaba' }) {
    this.messenger = messenger;
    this.clock = clock;
    this.rng = rng;
    this.onRoomChanged = onRoomChanged;
    this.timezone = timezone;
  }

  async loadMissions() {
    const all = await Mission.find({ active: true }).sort({ key: 1 }).lean();
    this.#missions = Map.groupBy(all, (m) => m.category);
    for (const category of Object.values(MISSION_CATEGORY)) {
      if (!this.#missions.get(category)?.length) throw new Error(`Sem missões na categoria ${category}`);
    }
  }

  async #withRoom(roomId, fn) {
    return this.#mutex.run(String(roomId), async () => {
      const ctx = await RoomContext.load(roomId, this.clock());
      const result = await fn(ctx);
      if (await ctx.flush(this.messenger)) this.onRoomChanged(String(roomId));
      return result;
    });
  }

  async #asPlayer(playerId, fn) {
    const found = await Player.findById(playerId).select('roomId').lean();
    if (!found) throw new GameError('PLAYER_NOT_FOUND', 'Sua sessão não existe mais.', 401);
    return this.#withRoom(found.roomId, (ctx) => fn(ctx, ctx.requirePlayer(playerId)));
  }

  /* ================================================================ Lobby */

  async createRoom({ realName, whatsapp }) {
    const name = normalizeName(realName);
    const phone = normalizeWhatsapp(whatsapp);
    let room;
    for (let i = 0; !room; i += 1) {
      try {
        room = await Room.create({
          code: newRoomCode(),
          timezone: this.timezone,
          settings: { ...SETTINGS_DEFAULTS, endsAt: defaultEnd(this.clock()) },
        });
      } catch (err) {
        if (err?.code !== 11000 || i >= 5) throw err;
      }
    }
    return this.#withRoom(room._id, async (ctx) => {
      const host = await this.#addPlayer(ctx, name, phone);
      return { player: host, room: ctx.room };
    });
  }

  /**
   * Entra na sala. O mesmo WhatsApp na mesma sala sempre cai no jogador que já
   * existe (`restored`), em qualquer momento da partida.
   */
  async joinRoom(code, { realName, whatsapp }) {
    const phone = normalizeWhatsapp(whatsapp);
    const found = await Room.findOne({ code: String(code ?? '').trim().toUpperCase() }).select('_id').lean();
    if (!found) throw new GameError('ROOM_NOT_FOUND', 'Não achamos essa sala. Confira o código.', 404);

    return this.#withRoom(found._id, async (ctx) => {
      const { room } = ctx;
      const existing = ctx.players.find((p) => p.whatsapp === phone);
      if (existing) {
        ctx.notify(existing, `session:${nanoid(8)}`, MSG.sessionReopened());
        return { player: existing, room, restored: true };
      }
      const name = normalizeName(realName);
      if (room.status !== ROOM_STATUS.LOBBY) {
        throw new GameError('GAME_ALREADY_STARTED', 'Essa partida já começou. Só quem já estava na sala pode voltar.');
      }
      if (ctx.players.length >= RULES.MAX_PLAYERS) throw new GameError('ROOM_FULL', 'A sala está cheia.');
      if (ctx.players.some((p) => fold(p.realName) === fold(name))) {
        throw new GameError('NAME_TAKEN', `Já tem alguém como "${name}" na sala. Inclua o sobrenome.`);
      }
      return { player: await this.#addPlayer(ctx, name, phone), room, restored: false };
    });
  }

  async #addPlayer(ctx, realName, whatsapp) {
    const player = await Player.create({ roomId: ctx.room._id, token: newToken(), realName, whatsapp });
    ctx.players.push(player);
    ctx.byId.set(id(player), player);
    ctx.dirty = true;
    // Criador da sala, ou primeiro a chegar numa sala que ficou vazia.
    if (!ctx.player(ctx.room.hostPlayerId)) ctx.room.hostPlayerId = player._id;
    ctx.notify(player, `welcome:${id(player)}`, MSG.welcome(ctx.room.code));
    return player;
  }

  #requireHost(ctx, player) {
    if (id(ctx.room.hostPlayerId) !== id(player)) {
      throw new GameError('NOT_HOST', 'Só o anfitrião pode fazer isso.', 403);
    }
  }

  #requireStatus(ctx, status) {
    if (ctx.room.status !== status) {
      throw new GameError('WRONG_ROOM_STATUS', 'Isso não está disponível neste momento da partida.');
    }
  }

  async updateSettings(playerId, patch) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireHost(ctx, me);
      this.#requireStatus(ctx, ROOM_STATUS.LOBBY);
      const next = { ...ctx.room.settings.toObject() };
      for (const [key, [min, max]] of Object.entries(SETTINGS_LIMITS)) {
        if (patch?.[key] === undefined) continue;
        const value = Number(patch[key]);
        if (!Number.isInteger(value) || value < min || value > max) {
          throw new GameError('INVALID_SETTINGS', `Valor fora do limite (${min} a ${max}).`, 400);
        }
        next[key] = value;
      }
      if (patch?.endsAt !== undefined) {
        next.endsAt = new Date(patch.endsAt);
        this.#requireValidEnd(ctx, next.endsAt);
      }
      for (const key of ['sleepWindowEnabled', 'whatsappNewMissions']) {
        if (typeof patch?.[key] === 'boolean') next[key] = patch[key];
      }
      if (next.eliminationDelayMinSec > next.eliminationDelayMaxSec) {
        throw new GameError('INVALID_SETTINGS', 'O delay mínimo não pode ser maior que o máximo.', 400);
      }
      ctx.room.settings = next;
    });
  }

  #requireValidEnd(ctx, endsAt) {
    const duration = endsAt - ctx.now;
    if (!(duration >= RULES.MIN_DURATION_MS && duration <= RULES.MAX_DURATION_MS)) {
      throw new GameError('INVALID_END', 'O fim do jogo precisa ficar entre 1 hora e 72 horas a partir de agora.', 400);
    }
  }

  async start(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireHost(ctx, me);
      this.#requireStatus(ctx, ROOM_STATUS.LOBBY);
      if (ctx.players.length < RULES.MIN_PLAYERS) {
        throw new GameError('NOT_ENOUGH_PLAYERS', `São necessários pelo menos ${RULES.MIN_PLAYERS} jogadores.`);
      }
      const { room, now } = ctx;
      // O lobby pode ter ficado aberto por horas desde que o fim foi escolhido.
      this.#requireValidEnd(ctx, room.settings.endsAt);
      Object.assign(room, buildSchedule(now, room.settings.endsAt), {
        phase: PHASE.WARMUP,
        tiebreakActive: false,
        // A primeira micro-missão chega cedo, para ensinar a mecânica.
        nextMicroAt: plus(now, between(this.rng, 2 * MIN, 8 * MIN)),
      });
      room.nextRolesAt = this.#nextRolesAt(ctx);
      const ids = ctx.players.map(id);
      const circle = buildCircle(this.rng, ids);
      const roles = dealRoles(this.rng, ids);
      for (const p of ctx.players) {
        p.status = ALIVE;
        this.#giveRole(ctx, p, roles.get(id(p)));
        p.swapCharges = 0;
        p.oathsRemaining = RULES.OATHS_PER_PLAYER;
        p.targetId = circle.get(id(p));
        this.#assignMission(ctx, p);
        ctx.notify(p, `start:${id(room)}`, MSG.gameStarted());
      }
      room.status = ROOM_STATUS.ACTIVE;
      this.#broadcastNow(ctx, 'STARTED');
      ctx.log('STARTED', 'started', LOG.started(ctx.players.length));
    });
  }

  async markOnboarded(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      if (ctx.room.status === ROOM_STATUS.ACTIVE && !me.onboardedAt) me.onboardedAt = ctx.now;
    });
  }

  /* =============================================================== Papéis */

  #giveRole(ctx, player, role) {
    player.role = role;
    player.roleSince = ctx.now;
    player.abilityCharges = RULES.ABILITY_CHARGES[role];
  }

  /** Nunca cai na soneca. Na reta final, cada um fica com o papel que tem. */
  #nextRolesAt(ctx) {
    const { room, now } = ctx;
    const interval = Math.min(
      RULES.ROLES_INTERVAL_MAX_MS,
      Math.max(RULES.ROLES_INTERVAL_MIN_MS, (room.endsAt - room.startedAt) * RULES.ROLES_INTERVAL_FRACTION),
    );
    const next = addAwakeTime(plus(now, interval), 0, room.settings, room.timezone);
    return next < room.tiebreakAt ? next : undefined;
  }

  /** Sorteia de novo os papéis dos vivos. O poder que não foi usado se perde. */
  #rotateRoles(ctx) {
    const { room, now } = ctx;
    if (!room.nextRolesAt || room.nextRolesAt > now) return;
    if (room.tiebreakActive) {
      room.nextRolesAt = undefined;
      return;
    }
    const key = `roles:${room.nextRolesAt.getTime()}`;
    const alive = ctx.alive();
    const roles = dealRoles(this.rng, alive.map(id), new Map(alive.map((p) => [id(p), p.role])));
    for (const p of alive) {
      this.#giveRole(ctx, p, roles.get(id(p)));
      ctx.notify(p, key, MSG.rolesChanged());
    }
    room.nextRolesAt = this.#nextRolesAt(ctx);
    ctx.log('ROLES', key, LOG.roles());
    this.#requestBroadcast(ctx, 'ROLES');
  }

  /* ============================================================= WhatsApp */

  /**
   * Pede um aviso geral. Ele sai no próximo tick, ou mais tarde para respeitar o
   * intervalo mínimo e a soneca. Vários pedidos próximos viram um aviso só, e a
   * troca de papéis, que é pública, tem preferência no texto.
   */
  #requestBroadcast(ctx, kind = 'NEWS') {
    const { room, now } = ctx;
    if (!room.broadcastKind || kind === 'ROLES') room.broadcastKind = kind;
    if (room.broadcastDueAt) return;
    const interval = Math.min(
      RULES.BROADCAST_INTERVAL_MS,
      (room.tiebreakActive ? RULES.TIEBREAK_RESPONSE_MS : room.settings.responseTimeoutMin * MIN) / 2,
    );
    const earliestAt = room.lastBroadcastAt ? plus(room.lastBroadcastAt, interval) : now;
    const at = earliestAt > now ? earliestAt : now;
    room.broadcastDueAt = room.tiebreakActive ? at : addAwakeTime(at, 0, room.settings, room.timezone);
  }

  #broadcastNow(ctx, kind, key = kind) {
    ctx.broadcast(kind, `broadcast:${key}`);
    ctx.room.lastBroadcastAt = ctx.now;
    ctx.room.broadcastDueAt = undefined;
    ctx.room.broadcastKind = undefined;
  }

  #sendDueBroadcast(ctx) {
    const { broadcastDueAt, broadcastKind } = ctx.room;
    if (broadcastDueAt && broadcastDueAt <= ctx.now) {
      this.#broadcastNow(ctx, broadcastKind, `${broadcastKind}:${broadcastDueAt.getTime()}`);
    }
  }

  /* ============================================================== Missões */

  /** Sorteia para `player` uma missão que ele ainda não teve. */
  #draw(ctx, player, category, history, inUse = new Set()) {
    const pool = this.#missions.get(category);
    const seen = new Set(history);
    const recent = new Set(history.slice(-Math.min(5, pool.length - 1)));
    const fresh = pool.filter((m) => !seen.has(m.key));
    const notRecent = pool.filter((m) => !recent.has(m.key));
    const options = fresh.length ? fresh : notRecent;
    const exclusive = options.filter((m) => !inUse.has(m.key));
    const m = pick(this.rng, exclusive.length ? exclusive : options);
    return { key: m.key, text: m.text, category, freeSwap: m.freeSwap, assignedAt: ctx.now };
  }

  #assignMission(ctx, player) {
    const inUse = new Set(ctx.alive().map((p) => p.mission?.key).filter(Boolean));
    player.mission = this.#draw(ctx, player, ctx.room.phase, player.missionHistory, inUse);
    player.missionHistory.push(player.mission.key);
    player.missionDueAt = undefined;
  }

  /* ============================================ Tentativas de eliminação */

  async #transition(ctx, attempt, event, patch = {}) {
    const to = nextState(attempt.state, event);
    const open = isOpen(to);
    const updated = await EliminationAttempt.findOneAndUpdate(
      { _id: attempt._id, state: attempt.state },
      {
        $set: { deadlineAt: null, ...patch, state: to, open, settled: false, ...(open ? {} : { resolvedAt: ctx.now }) },
        $push: { history: { state: to, event, at: ctx.now } },
      },
      { returnDocument: 'after' },
    );
    if (!updated) throw new GameError('STALE_STATE', 'Essa ação não está mais disponível.');
    ctx.replaceAttempt(updated);
    await this.#applyEffects(ctx, updated);
    return updated;
  }

  /**
   * Efeitos de cada estado. Precisa ser idempotente: depois de uma queda, o tick
   * chama de novo para toda tentativa com settled=false.
   */
  async #applyEffects(ctx, attempt) {
    const hunter = ctx.player(attempt.hunterId);
    const victim = ctx.player(attempt.victimId);
    const key = `attempt:${id(attempt)}:${attempt.state}`;
    const resolvedAt = attempt.resolvedAt ?? ctx.now;
    ctx.applied.add(attempt);

    switch (attempt.state) {
      case ATTEMPT.AWAITING_VICTIM_RESPONSE:
        ctx.notify(victim, key, MSG.victimAlert(attempt.missionText));
        this.#requestBroadcast(ctx);
        break;

      case ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF:
        ctx.notify(hunter, key, MSG.proofRequested());
        this.#requestBroadcast(ctx);
        ctx.log('CONTESTED', key, LOG.contested());
        break;

      case ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT:
        ctx.notify(victim, key, MSG.verdictRequested());
        this.#requestBroadcast(ctx);
        break;

      case ATTEMPT.CONFIRMED: {
        if (victim.status === ALIVE) {
          this.#markEliminated(victim, GHOST, ELIMINATION_REASON.MISSION, resolvedAt);
          victim.eliminatedBy = hunter._id;
        }
        hunter.kills = await EliminationAttempt.countDocuments({ hunterId: hunter._id, state: ATTEMPT.CONFIRMED });
        hunter.lastKillAt = resolvedAt;
        hunter.markedAt = undefined;
        hunter.markHintUsed = false;
        this.#setCooldown(ctx, hunter, RULES.KILL_COOLDOWN_MS[ctx.room.phase], 'KILL', resolvedAt);
        const byTimeout = attempt.history.at(-1)?.event === EVENT.VICTIM_TIMEOUT;
        ctx.notify(victim, key, MSG.eliminated(byTimeout));
        ctx.log('KILLED', key, LOG.killed());
        await this.#voidAttemptsOf(ctx, victim);
        this.#relink(ctx);
        break;
      }

      case ATTEMPT.BLOCKED_BY_SHIELD:
        // Refeito depois de uma queda, não pode gastar o poder de um papel mais novo.
        if (victim.roleSince <= resolvedAt) victim.abilityCharges = 0;
        this.#setCooldown(ctx, hunter, RULES.SHIELD_COOLDOWN_MS, 'SHIELD', resolvedAt);
        ctx.notify(hunter, key, MSG.shieldBlockedHunter());
        ctx.notify(victim, key, MSG.shieldUsed());
        ctx.log('SHIELD', key, LOG.shielded());
        break;

      case ATTEMPT.CANCELLED_BY_HUNTER:
        this.#dropMissionUntilCooldown(ctx, hunter, RULES.RETREAT_COOLDOWN_MS, 'RETREAT', resolvedAt);
        ctx.notify(hunter, key, MSG.retreated());
        ctx.notify(victim, key, MSG.survivedByRetreat());
        ctx.log('RETREATED', key, LOG.retreated());
        break;

      case ATTEMPT.OVERTURNED_BY_OATH:
        victim.oathsRemaining = 0;
        this.#dropMissionUntilCooldown(ctx, hunter, RULES.OATH_COOLDOWN_MS, 'OATH', resolvedAt);
        await OathLog.updateOne(
          { attemptId: attempt._id },
          {
            $setOnInsert: {
              roomId: ctx.room._id,
              hunterId: hunter._id,
              victimId: victim._id,
              hunterName: hunter.realName,
              victimName: victim.realName,
              missionText: attempt.missionText,
              hunterProofText: attempt.hunterProofText,
              timestamp: resolvedAt,
            },
          },
          { upsert: true },
        );
        ctx.notify(hunter, key, MSG.oathAgainstYou());
        ctx.log('OATH', key, LOG.oath());
        break;

      case ATTEMPT.VOIDED: {
        // Só avisa a vítima se ela chegou a ver a acusação e continua no jogo.
        const victimKnew = attempt.history.some((h) => h.state === ATTEMPT.AWAITING_VICTIM_RESPONSE);
        if (victimKnew && victim.status === ALIVE && ctx.room.status === ROOM_STATUS.ACTIVE) {
          ctx.notify(victim, key, MSG.survivedByVoid());
        }
        break;
      }

      default:
        break;
    }
  }

  #setCooldown(ctx, player, ms, reason, from = ctx.now) {
    const effective = ctx.room.tiebreakActive ? Math.min(ms, RULES.TIEBREAK_COOLDOWN_CAP_MS) : ms;
    if (effective <= 0) return;
    player.cooldownUntil = plus(from, effective);
    player.cooldownReason = reason;
  }

  /** A missão queimou (a vítima já a viu): a próxima só chega no fim do cooldown. */
  #dropMissionUntilCooldown(ctx, hunter, ms, reason, from) {
    this.#setCooldown(ctx, hunter, ms, reason, from);
    hunter.mission = undefined;
    hunter.missionDueAt = hunter.cooldownUntil;
  }

  #markEliminated(player, status, reason, at) {
    Object.assign(player, {
      status,
      eliminationReason: reason,
      eliminatedAt: at,
      mission: undefined,
      missionDueAt: undefined,
      cooldownUntil: undefined,
      cooldownReason: undefined,
      markedAt: undefined,
    });
  }

  async #voidAttemptsOf(ctx, player) {
    const mine = ctx.attempts.filter(
      (a) => a.open && (id(a.hunterId) === id(player) || id(a.victimId) === id(player)),
    );
    for (const attempt of mine) await this.#transition(ctx, attempt, EVENT.VOID);
  }

  /**
   * Refecha o círculo: quem caça alguém fora do jogo herda o próximo vivo da
   * corrente. Derivar do estado (em vez de editar ponteiros na hora) faz a
   * herança funcionar igual para morte, W.O. e recuperação de queda.
   */
  #relink(ctx) {
    const alive = ctx.alive();
    if (alive.length < 2) return;
    for (const p of alive) {
      const lost = ctx.player(p.targetId);
      let next = lost;
      for (let i = 0; next && next.status !== ALIVE && i < ctx.players.length; i += 1) next = ctx.player(next.targetId);
      if (!next || next === lost || next === p) continue;
      p.targetId = next._id;
      this.#assignMission(ctx, p);
      const byKill = id(lost.eliminatedBy) === id(p);
      ctx.notify(p, `target:${id(p)}:${id(next)}`, byKill ? MSG.newTargetByKill() : MSG.newTargetByWO());
      this.#requestBroadcast(ctx);
    }
  }

  #delayMs(ctx) {
    const { settings, phase, tiebreakActive } = ctx.room;
    let min = settings.eliminationDelayMinSec;
    let max = settings.eliminationDelayMaxSec;
    if (phase === PHASE.SUDDEN_DEATH) {
      const [lo, hi] = tiebreakActive ? RULES.TIEBREAK_DELAY_SEC : RULES.SUDDEN_DEATH_DELAY_SEC;
      min = Math.min(min, lo);
      max = Math.min(max, hi);
    }
    return between(this.rng, min * SEC, max * SEC);
  }

  /** Prazo de resposta já descontando a soneca. No desempate, curto e corrido. */
  #responseDeadline(ctx) {
    const { room, now } = ctx;
    if (room.tiebreakActive) return plus(now, RULES.TIEBREAK_RESPONSE_MS);
    return addAwakeTime(now, room.settings.responseTimeoutMin * MIN, room.settings, room.timezone);
  }

  #requireAlive(ctx, me) {
    this.#requireStatus(ctx, ROOM_STATUS.ACTIVE);
    if (me.status !== ALIVE) throw new GameError('NOT_ALIVE', 'Só jogadores vivos podem fazer isso.');
  }

  /** "Cumpri a Missão!" */
  async claimKill(playerId) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const against = ctx.attemptByVictim(me);
      if ([ATTEMPT.AWAITING_VICTIM_RESPONSE, ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT].includes(against?.state)) {
        throw new GameError('ANSWER_FIRST', 'Responda primeiro à acusação contra você.');
      }
      if (ctx.attemptByHunter(me)) throw new GameError('ATTEMPT_OPEN', 'Você já tem uma eliminação em andamento.');
      if (me.cooldownUntil && me.cooldownUntil > ctx.now) {
        throw new GameError('COOLDOWN', 'Você ainda está em cooldown.');
      }
      if (!me.mission) throw new GameError('NO_MISSION', 'Você está sem missão no momento.');
      const attempt = await EliminationAttempt.create({
        roomId: ctx.room._id,
        hunterId: me._id,
        victimId: me.targetId,
        missionKey: me.mission.key,
        missionText: me.mission.text,
        state: ATTEMPT.PENDING_DELAY,
        settled: true,
        triggerAt: plus(ctx.now, this.#delayMs(ctx)),
        history: [{ state: ATTEMPT.PENDING_DELAY, event: 'CLAIM', at: ctx.now }],
      });
      ctx.replaceAttempt(attempt);
    });
  }

  #requireAttempt(attempt, state) {
    if (attempt?.state !== state) throw new GameError('STALE_STATE', 'Essa ação não está mais disponível.');
    return attempt;
  }

  /** Vítima: ACCEPT ou CONTEST. */
  async respond(playerId, action) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const attempt = this.#requireAttempt(ctx.attemptByVictim(me), ATTEMPT.AWAITING_VICTIM_RESPONSE);
      if (action === 'ACCEPT') await this.#transition(ctx, attempt, EVENT.VICTIM_ACCEPT);
      else if (action === 'CONTEST') {
        await this.#transition(ctx, attempt, EVENT.VICTIM_CONTEST, {
          disputed: true,
          deadlineAt: this.#responseDeadline(ctx),
        });
      } else throw new GameError('INVALID_ACTION', 'Ação inválida.', 400);
      await this.#checkVictory(ctx);
    });
  }

  /** Caçador: prova em uma frase. */
  async submitProof(playerId, text) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const attempt = this.#requireAttempt(ctx.attemptByHunter(me), ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF);
      const proof = String(text ?? '').replace(/\s+/g, ' ').trim();
      if (proof.length < RULES.PROOF_MIN || proof.length > RULES.PROOF_MAX) {
        throw new GameError('INVALID_PROOF', `A prova precisa ter de ${RULES.PROOF_MIN} a ${RULES.PROOF_MAX} letras.`, 400);
      }
      const words = fold(proof).split(/[^a-z0-9]+/);
      const firstName = fold(me.realName).split(' ')[0];
      if (firstName.length > 2 && words.includes(firstName)) {
        throw new GameError('PROOF_REVEALS_NAME', 'Sua prova tem o seu nome. Escreva sem se entregar.', 400);
      }
      await this.#transition(ctx, attempt, EVENT.HUNTER_PROOF, {
        hunterProofText: proof,
        deadlineAt: this.#responseDeadline(ctx),
      });
    });
  }

  async retreat(playerId) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const attempt = this.#requireAttempt(ctx.attemptByHunter(me), ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF);
      await this.#transition(ctx, attempt, EVENT.HUNTER_RETREAT);
    });
  }

  /** Vítima, depois da prova: CONCEDE ou OATH. */
  async verdict(playerId, action) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const attempt = this.#requireAttempt(ctx.attemptByVictim(me), ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT);
      if (action === 'CONCEDE') await this.#transition(ctx, attempt, EVENT.VICTIM_CONCEDE);
      else if (action === 'OATH') {
        if (me.oathsRemaining <= 0) throw new GameError('NO_OATHS', 'Você já usou o seu Juramento.');
        await this.#transition(ctx, attempt, EVENT.VICTIM_OATH);
      } else throw new GameError('INVALID_ACTION', 'Ação inválida.', 400);
      await this.#checkVictory(ctx);
    });
  }

  /* ========================================================== Habilidades */

  async swapMission(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireAlive(ctx, me);
      if (ctx.attemptByHunter(me)) throw new GameError('ATTEMPT_OPEN', 'Espere a eliminação em andamento terminar.');
      if (!me.mission) throw new GameError('NO_MISSION', 'Você está sem missão no momento.');
      if (!me.mission.freeSwap) {
        // Primeiro as do Sobrevivente, que se perdem quando o papel muda.
        if (me.role === ROLE.SURVIVOR && me.abilityCharges > 0) me.abilityCharges -= 1;
        else if (me.swapCharges > 0) me.swapCharges -= 1;
        else throw new GameError('NO_CHARGES', 'Você não tem cargas de Trocar Missão.');
      }
      this.#assignMission(ctx, me);
    });
  }

  #requireAbility(me, role) {
    if (me.role !== role) throw new GameError('WRONG_ROLE', 'Seu papel não tem essa habilidade.', 403);
    if (me.abilityCharges <= 0) throw new GameError('NO_CHARGES', 'Você já usou todas as cargas.');
  }

  #addHint(ctx, player, kind, title, text) {
    const hint = { id: nanoid(10), kind, title, text, at: ctx.now };
    player.hints.push(hint);
    return { title, text };
  }

  /** Detetive: uma pista real sobre quem está caçando você. */
  async useRadar(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireAlive(ctx, me);
      this.#requireAbility(me, ROLE.DETECTIVE);
      const hunter = ctx.hunterOf(me);
      if (!hunter) throw new GameError('NO_HUNTER', 'Ninguém está te caçando agora.');
      me.abilityCharges -= 1;
      const clue = pick(this.rng, [
        `O nome do seu caçador começa com a letra "${hunter.realName[0].toUpperCase()}".`,
        hunter.kills === 1
          ? 'Seu caçador já eliminou 1 pessoa.'
          : `Seu caçador ${hunter.kills ? `já eliminou ${hunter.kills} pessoas` : 'ainda não eliminou ninguém'}.`,
      ]);
      return this.#addHint(ctx, me, 'RADAR', 'Radar', clue);
    });
  }

  /** Dica gratuita sobre um alvo Marcado. */
  async useMarkHint(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireAlive(ctx, me);
      const target = ctx.player(me.targetId);
      if (!target?.markedAt || target.markHintUsed) throw new GameError('NO_HINT', 'Não há dica disponível agora.');
      target.markHintUsed = true;
      const next = ctx.player(target.targetId);
      const roleName = { SURVIVOR: 'Sobrevivente', MEDIC: 'Médico', DETECTIVE: 'Detetive', SABOTEUR: 'Sabotador' }[target.role];
      const shield = target.role === ROLE.MEDIC ? (target.abilityCharges > 0 ? ', com o escudo ativo' : ', já sem escudo') : '';
      const clue = pick(this.rng, [
        `Até a próxima troca de papéis, seu alvo é ${roleName}${shield}.`,
        target.oathsRemaining > 0 ? 'Seu alvo ainda tem um Juramento guardado.' : 'Seu alvo já gastou o Juramento.',
        `Seu alvo está caçando alguém com a letra "${next.realName[0].toUpperCase()}".`,
      ]);
      return this.#addHint(ctx, me, 'MARK', `Dica sobre ${target.realName}`, clue);
    });
  }

  /**
   * Sabotador: dispara no app um aviso idêntico ao de uma micro-missão real, e
   * pede um aviso geral por WhatsApp, que assusta a sala inteira. Se o
   * escolhido já for fantasma, a carga é gasta do mesmo jeito: recusar
   * entregaria quem já morreu.
   */
  async falseAlarm(playerId, targetPlayerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireAlive(ctx, me);
      this.#requireAbility(me, ROLE.SABOTEUR);
      const target = ctx.player(targetPlayerId);
      if (!target || target === me || target.status === ELIMINATED_WO) {
        throw new GameError('INVALID_TARGET', 'Escolha outro jogador.', 400);
      }
      me.abilityCharges -= 1;
      ctx.notify(target, `alarm:${nanoid(10)}`, NEW_MISSION);
      this.#requestBroadcast(ctx);
    });
  }

  /* ======================================================= Micro-missões */

  #microIntervalMs(ctx) {
    const duration = ctx.room.endsAt - ctx.room.startedAt;
    const base = Math.min(
      RULES.MICRO_INTERVAL_MAX_MS,
      Math.max(RULES.MICRO_INTERVAL_MIN_MS, duration * RULES.MICRO_INTERVAL_FRACTION),
    );
    return between(this.rng, Math.round(base * 0.75), Math.round(base * 1.25));
  }

  async #dispatchMicro(ctx, player) {
    const colleagues = ctx.players.filter((p) => p !== player && p.status !== ELIMINATED_WO);
    if (!colleagues.length) return;
    const colleague = pick(this.rng, colleagues);
    const drawn = this.#draw(ctx, player, MISSION_CATEGORY.MICRO, player.missionHistory);
    player.missionHistory.push(drawn.key);
    await MicroMission.updateMany({ playerId: player._id, status: 'ACTIVE' }, { $set: { status: 'EXPIRED' } });
    const micro = await MicroMission.create({
      roomId: ctx.room._id,
      playerId: player._id,
      colleagueId: colleague._id,
      key: drawn.key,
      text: drawn.text.replaceAll('{NOME}', colleague.realName),
      expiresAt: ctx.room.nextMicroAt,
    });
    ctx.notify(player, `micro:${id(micro)}`, NEW_MISSION);
  }

  async completeMicro(playerId) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const micro = await MicroMission.findOneAndUpdate(
        { playerId: me._id, status: 'ACTIVE' },
        { $set: { status: 'DONE', doneAt: ctx.now } },
      );
      if (!micro) throw new GameError('NO_MICRO', 'Essa micro-missão já expirou.');
      me.microDone += 1;
      const earned = me.microDone % RULES.MICRO_PER_SWAP === 0;
      if (earned) me.swapCharges += 1;
      return { earnedSwap: earned };
    });
  }

  async haunt(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireStatus(ctx, ROOM_STATUS.ACTIVE);
      if (me.status === ALIVE) throw new GameError('NOT_GHOST', 'Só fantasmas podem assombrar.');
      me.haunting = this.#draw(ctx, me, MISSION_CATEGORY.HAUNTING, me.hauntingHistory);
      me.hauntingHistory.push(me.haunting.key);
    });
  }

  /* ================================================== Saída e desempate */

  async leave(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => this.#remove(ctx, me));
  }

  async kick(hostId, targetPlayerId) {
    return this.#asPlayer(hostId, (ctx, me) => {
      this.#requireHost(ctx, me);
      const target = ctx.requirePlayer(targetPlayerId);
      if (target === me) throw new GameError('INVALID_TARGET', 'Use "Sair do Jogo" para sair.', 400);
      return this.#remove(ctx, target);
    });
  }

  async #remove(ctx, player) {
    const { room } = ctx;
    if (room.status === ROOM_STATUS.LOBBY) {
      await Player.deleteOne({ _id: player._id });
      ctx.players = ctx.players.filter((p) => p !== player);
      ctx.byId.delete(id(player));
      ctx.messages = ctx.messages.filter((m) => m.player !== player);
      ctx.dirty = true;
      if (id(room.hostPlayerId) === id(player) && ctx.players.length) room.hostPlayerId = ctx.players[0]._id;
      return;
    }
    // Quem já está fora continua como está, sem erro: um erro contaria ao
    // anfitrião (que também joga) quem já morreu.
    if (room.status !== ROOM_STATUS.ACTIVE || player.status !== ALIVE) return;
    await this.#voidAttemptsOf(ctx, player);
    this.#markEliminated(player, ELIMINATED_WO, ELIMINATION_REASON.WO, ctx.now);
    ctx.log('WO', `wo:${id(player)}`, LOG.wo());
    this.#relink(ctx);
    await this.#checkVictory(ctx);
  }

  async vote(playerId, candidateId) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireStatus(ctx, ROOM_STATUS.ACTIVE);
      if (!ctx.room.tiebreakActive) throw new GameError('VOTING_CLOSED', 'A votação ainda não abriu.');
      if (me.status === ELIMINATED_WO) throw new GameError('CANNOT_VOTE', 'Quem saiu do jogo não vota.', 403);
      const candidate = ctx.player(candidateId);
      if (candidate?.status !== ALIVE) throw new GameError('INVALID_TARGET', 'Vote em alguém que ainda está vivo.', 400);
      if (candidate === me) throw new GameError('INVALID_TARGET', 'Não vale votar em si mesmo.', 400);
      await Vote.updateOne(
        { roomId: ctx.room._id, voterId: me._id },
        { $set: { candidateId: candidate._id } },
        { upsert: true },
      );
      ctx.dirty = true;
    });
  }

  /** Votos, depois eliminações, depois Juramento guardado, depois ordem de entrada. */
  async #finishByVote(ctx) {
    const votes = await Vote.find({ roomId: ctx.room._id }).lean();
    const tally = new Map();
    for (const v of votes) tally.set(id(v.candidateId), (tally.get(id(v.candidateId)) ?? 0) + 1);
    const ranking = ctx.alive().sort(
      (a, b) =>
        (tally.get(id(b)) ?? 0) - (tally.get(id(a)) ?? 0) ||
        b.kills - a.kills ||
        b.oathsRemaining - a.oathsRemaining ||
        (id(a) < id(b) ? -1 : 1),
    );
    const [winner, ...others] = ranking;
    // 1 ms de diferença preserva a ordem do ranking na colocação final.
    others.forEach((p, i) =>
      this.#markEliminated(p, GHOST, ELIMINATION_REASON.TIEBREAK, new Date(ctx.now.getTime() - i)),
    );
    await this.#finish(ctx, winner, 'TIEBREAK_VOTE');
  }

  async #checkVictory(ctx) {
    if (ctx.room.status !== ROOM_STATUS.ACTIVE) return;
    const alive = ctx.alive();
    if (alive.length === 1) await this.#finish(ctx, alive[0], 'LAST_STANDING');
  }

  async #finish(ctx, winner, reason) {
    const { room } = ctx;
    room.status = ROOM_STATUS.FINISHED;
    room.finishedAt = ctx.now;
    room.winnerId = winner._id;
    room.winReason = reason;
    for (const attempt of ctx.attempts.filter((a) => a.open)) await this.#transition(ctx, attempt, EVENT.VOID);
    await MicroMission.updateMany({ roomId: room._id, status: 'ACTIVE' }, { $set: { status: 'EXPIRED' } });

    // Só entra no ranking quem chegou vivo ao fim, na ordem da votação.
    winner.placement = 1;
    ctx.players
      .filter((p) => p.eliminationReason === ELIMINATION_REASON.TIEBREAK)
      .sort((a, b) => b.eliminatedAt - a.eliminatedAt)
      .forEach((p, i) => {
        p.placement = i + 2;
      });
    ctx.log('FINISHED', 'finished', LOG.finished(winner.realName));
    for (const p of ctx.players) ctx.notify(p, `finished:${id(room)}`, MSG.gameOver(winner.realName));
    this.#broadcastNow(ctx, 'FINISHED');
  }

  /* ============================================================ Scheduler */

  /** Processa todas as salas ativas. Chamado a cada 5 s e uma vez no boot. */
  async tickAll() {
    const rooms = await Room.find({ status: ROOM_STATUS.ACTIVE }).select('_id').lean();
    const results = await Promise.allSettled(rooms.map((r) => this.tick(r._id)));
    for (const r of results) if (r.status === 'rejected') console.error('[scheduler] falha em uma sala:', r.reason);
  }

  async tick(roomId) {
    return this.#withRoom(roomId, async (ctx) => {
      const { room } = ctx;
      if (room.status !== ROOM_STATUS.ACTIVE) return;

      // 1. Recuperação: termina o que uma queda deixou pela metade.
      for (const a of ctx.attempts.filter((x) => !x.settled)) await this.#applyEffects(ctx, a);
      this.#relink(ctx);

      // 2. Fases, desempate e troca de papéis.
      await this.#advancePhase(ctx);
      await this.#openTiebreak(ctx);
      this.#rotateRoles(ctx);

      // 3. Prazos das tentativas, do mais antigo para o mais novo.
      await this.#processDueAttempts(ctx);
      await this.#checkVictory(ctx);
      if (room.status !== ROOM_STATUS.ACTIVE) return;

      // 4. Fim da votação: garante exatamente 1 vencedor antes de zerar o relógio.
      if (ctx.now >= room.votingEndsAt) {
        await this.#finishByVote(ctx);
        return;
      }

      // 5. Missões liberadas por cooldown, marcação e micro-missões.
      for (const p of ctx.alive()) {
        if (!p.mission && p.missionDueAt && p.missionDueAt <= ctx.now) {
          this.#assignMission(ctx, p);
          ctx.notify(p, `mission:${id(p)}:${p.missionHistory.length}`, NEW_MISSION);
          this.#requestBroadcast(ctx);
        }
      }
      this.#markIdlePlayers(ctx);
      await this.#dispatchDueMicros(ctx);
      this.#sendDueBroadcast(ctx);
    });
  }

  async #advancePhase(ctx) {
    const { room } = ctx;
    const phase = phaseAt(ctx.now, room);
    if (phase === room.phase) return;
    room.phase = phase;
    ctx.log('PHASE', `phase:${phase}`, LOG.phase(phase));
    for (const p of ctx.alive()) {
      if (p.mission && !ctx.attemptByHunter(p)) this.#assignMission(ctx, p);
      ctx.notify(p, `phase:${phase}`, MSG.newPhase(phase));
    }
    this.#requestBroadcast(ctx);
  }

  async #openTiebreak(ctx) {
    const { room, now } = ctx;
    if (room.tiebreakActive || now < room.tiebreakAt || ctx.alive().length < 2) return;
    room.tiebreakActive = true;
    // Encurta tudo que estava em andamento no ritmo antigo.
    const trigger = plus(now, RULES.TIEBREAK_DELAY_SEC[1] * SEC);
    const deadline = plus(now, RULES.TIEBREAK_RESPONSE_MS);
    for (const a of ctx.attempts.filter((x) => x.open)) {
      const set =
        a.state === ATTEMPT.PENDING_DELAY
          ? { triggerAt: earliest(a.triggerAt, trigger) }
          : { deadlineAt: earliest(a.deadlineAt, deadline) };
      const updated = await EliminationAttempt.findByIdAndUpdate(a._id, { $set: set }, { returnDocument: 'after' });
      ctx.replaceAttempt(updated);
    }
    const cap = plus(now, RULES.TIEBREAK_COOLDOWN_CAP_MS);
    for (const p of ctx.alive()) {
      if (p.cooldownUntil > cap) p.cooldownUntil = cap;
      if (p.missionDueAt > cap) p.missionDueAt = cap;
    }
    ctx.log('TIEBREAK', 'tiebreak', LOG.tiebreak());
    for (const p of ctx.players) {
      if (p.status !== ELIMINATED_WO) ctx.notify(p, `tiebreak:${id(room)}`, MSG.tiebreak());
    }
    this.#broadcastNow(ctx, 'FINAL_STRETCH');
  }

  async #processDueAttempts(ctx) {
    const dueAt = (a) => (a.state === ATTEMPT.PENDING_DELAY ? a.triggerAt : a.deadlineAt);
    const due = ctx.attempts
      .filter((a) => a.open && dueAt(a) && dueAt(a) <= ctx.now)
      .sort((a, b) => dueAt(a) - dueAt(b))
      .map(id);
    for (const attemptId of due) {
      // Relê do contexto: resolver a tentativa anterior pode ter anulado esta.
      const a = ctx.attempt(attemptId);
      if (!a.open) continue;
      switch (a.state) {
        case ATTEMPT.PENDING_DELAY: {
          const victim = ctx.player(a.victimId);
          const shielded = victim.role === ROLE.MEDIC && victim.abilityCharges > 0;
          if (shielded) await this.#transition(ctx, a, EVENT.TRIGGER_SHIELDED);
          else await this.#transition(ctx, a, EVENT.TRIGGER, { deadlineAt: this.#responseDeadline(ctx) });
          break;
        }
        case ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF:
          await this.#transition(ctx, a, EVENT.HUNTER_TIMEOUT);
          break;
        default:
          await this.#transition(ctx, a, EVENT.VICTIM_TIMEOUT);
      }
    }
  }

  #markIdlePlayers(ctx) {
    const { room, now } = ctx;
    if (room.phase === PHASE.WARMUP) return;
    const limit = Math.max(RULES.MARK_AFTER_MIN_MS, (room.endsAt - room.startedAt) * RULES.MARK_AFTER_FRACTION);
    let marked = 0;
    for (const p of ctx.alive()) {
      if (p.markedAt || now - (p.lastKillAt ?? room.startedAt) < limit) continue;
      p.markedAt = now;
      p.markHintUsed = false;
      const key = `mark:${id(p)}:${p.kills}`;
      const hunter = ctx.hunterOf(p);
      if (hunter) ctx.notify(hunter, `${key}:hunter`, MSG.targetMarked());
      ctx.notify(p, key, MSG.youAreMarked());
      marked += 1;
    }
    if (marked) ctx.log('MARKED', `marked:${now.getTime()}`, LOG.marked(marked));
  }

  /** Uma onda de micro-missões: todos os vivos recebem a sua no mesmo instante. */
  async #dispatchDueMicros(ctx) {
    const { room, now } = ctx;
    if (!room.nextMicroAt || room.nextMicroAt > now) return;
    // Ninguém é acordado por uma micro-missão: na soneca, a onda fica para depois.
    if (isSleeping(now, room.settings, room.timezone)) {
      room.nextMicroAt = addAwakeTime(now, between(this.rng, MIN, 20 * MIN), room.settings, room.timezone);
      return;
    }
    room.nextMicroAt = plus(now, this.#microIntervalMs(ctx));
    for (const p of ctx.alive()) await this.#dispatchMicro(ctx, p);
    if (room.settings.whatsappNewMissions) this.#requestBroadcast(ctx);
  }
}
