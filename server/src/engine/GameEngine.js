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
import { pointsOf } from './points.js';
import { fold, normalizeName, normalizeWhatsapp } from './normalize.js';
import { between, cryptoRng, pick } from './random.js';
import { RoomContext, id } from './RoomContext.js';
import { buildCircle, dealRoles } from './setup.js';
import { addAwakeTime, awakeBetween, buildSchedule, defaultEnd, isSleeping, phaseAt, roundLength } from './time.js';

const newRoomCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 5);
const newToken = () => nanoid(32);
const { ALIVE, GHOST, ELIMINATED_WO } = PLAYER_STATUS;

const plus = (date, ms) => new Date(date.getTime() + ms);
const earliest = (a, b) => (a && a < b ? a : b);
const latest = (a, b) => (a && a > b ? a : b);
// Num aviso que ainda não saiu, o texto mais importante e mais novo fica.
const BROADCAST_RANK = { NEWS: 0, ROLES: 1, CLOCK: 2, ROUND: 2 };

export class GameEngine {
  #mutex = new KeyedMutex();
  #missions = new Map();
  #tips = new Map();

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
    this.#tips = new Map(all.map((m) => [m.key, m.tip]));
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
        // Antes do sorteio, um nome bem diferente costuma ser outra pessoa usando o
        // número de alguém da família. Sem esta recusa, as duas abririam a mesma conta.
        const firstName = (name) => fold(name).split(/\s+/)[0];
        if (room.status === ROOM_STATUS.LOBBY && realName && firstName(realName) !== firstName(existing.realName)) {
          throw new GameError(
            'WHATSAPP_TAKEN',
            `Este WhatsApp já está na sala como "${existing.realName}". Se é você, entre com esse nome. Se não, use outro número.`,
          );
        }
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
      room.nextSurpriseAt = this.#nextSurpriseAt(ctx);
      const roles = dealRoles(this.rng, ctx.players.map(id));
      for (const p of ctx.players) {
        p.status = ALIVE;
        this.#giveRole(ctx, p, roles.get(id(p)));
        p.swapCharges = 0;
        p.livesLeft = room.settings.lives;
        p.oathsRemaining = RULES.OATHS_PER_PLAYER;
        ctx.notify(p, `start:${id(room)}`, MSG.gameStarted());
      }
      this.#startRound(ctx);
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

  #rolesIntervalMs({ room }) {
    return Math.min(
      RULES.ROLES_INTERVAL_MAX_MS,
      Math.max(RULES.ROLES_INTERVAL_MIN_MS, (room.endsAt - room.startedAt) * RULES.ROLES_INTERVAL_FRACTION),
    );
  }

  /** Nunca cai na soneca. Na reta final, cada um fica com o papel que tem. */
  #nextRolesAt(ctx) {
    const { room, now } = ctx;
    const next = addAwakeTime(plus(now, this.#rolesIntervalMs(ctx)), 0, room.settings, room.timezone);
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
   * intervalo mínimo e a soneca. Vários pedidos próximos viram um aviso só. Com
   * `deadlineAt`, sai no máximo na metade do prazo que alguém tem para agir.
   */
  #requestBroadcast(ctx, kind = 'NEWS', deadlineAt = null) {
    const { room, now } = ctx;
    if (!room.broadcastKind || BROADCAST_RANK[kind] >= BROADCAST_RANK[room.broadcastKind]) room.broadcastKind = kind;
    let at = latest(room.lastBroadcastAt && plus(room.lastBroadcastAt, RULES.BROADCAST_INTERVAL_MS), now);
    if (deadlineAt) at = earliest(at, plus(now, Math.max(0, deadlineAt - now) / 2));
    if (!room.tiebreakActive) at = addAwakeTime(at, 0, room.settings, room.timezone);
    room.broadcastDueAt = earliest(room.broadcastDueAt, at);
  }

  /** O mesmo aviso fica no app: quem não receber a mensagem encontra tudo lá. */
  #broadcastNow(ctx, kind, key = kind) {
    ctx.broadcast(kind, `broadcast:${key}`);
    ctx.room.bulletins.push({ kind, at: ctx.now });
    if (ctx.room.bulletins.length > RULES.MAX_BULLETINS) ctx.room.bulletins.shift();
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

  /* ============================================================== Rodadas */

  /** Rodada nova: alvo novo e missão nova para todos, e nenhum relógio correndo. */
  #startRound(ctx) {
    const { room, now } = ctx;
    const alive = ctx.alive();
    const circle = buildCircle(this.rng, alive.map(id), new Map(alive.map((p) => [id(p), id(p.targetId)])));
    Object.assign(room, {
      round: room.round + 1,
      roundStartedAt: now,
      roundClockAt: undefined,
      roundEndsAt: undefined,
      roundClockOn: false,
    });
    for (const p of alive) {
      p.targetId = circle.get(id(p));
      p.cooldownUntil = undefined;
      p.cooldownReason = undefined;
      this.#assignMission(ctx, p);
    }
  }

  #roundOver({ room, now }) {
    return Boolean(room.roundEndsAt) && room.roundEndsAt <= now;
  }

  /** Quanto dura o relógio desta rodada (ver roundLength). */
  #roundMs(ctx, clockAt) {
    const { room } = ctx;
    const lives = ctx.alive().map((p) => p.livesLeft);
    const losses = Math.max(1, lives.reduce((a, b) => a + b, 0) - Math.max(...lives));
    // O alvo é sobrar só um antes de precisar de votação.
    const goal = plus(clockAt, 20 * MIN) < room.tiebreakAt ? room.tiebreakAt : room.votingEndsAt;
    const left = room.tiebreakActive ? goal - clockAt : awakeBetween(clockAt, goal, room.settings, room.timezone);
    return roundLength({ left, losses, alive: lives.length, past: room.rounds });
  }

  /**
   * O relógio nasce com a primeira missão marcada na rodada, mas só começa junto
   * com o aviso à vítima. Se começasse na hora da marcação, todos saberiam o
   * minuto exato da cena, e o atraso secreto não serviria para nada.
   */
  #updateClock(ctx) {
    const { room, now } = ctx;
    if (room.roundClockOn) return;
    const [first] = ctx.attempts.filter((a) => a.round === room.round).map((a) => a.triggerAt).sort((a, b) => a - b);
    if (first && (!room.roundClockAt || first < room.roundClockAt)) {
      const ms = this.#roundMs(ctx, first);
      room.roundClockAt = first;
      room.roundEndsAt = room.tiebreakActive ? plus(first, ms) : addAwakeTime(first, ms, room.settings, room.timezone);
    }
    if (!room.roundClockAt || room.roundClockAt > now) return;
    room.roundClockOn = true;
    for (const p of ctx.alive()) ctx.notify(p, `clock:${room.round}`, MSG.clockStarted());
    ctx.log('CLOCK', `clock:${room.round}`, LOG.clock(room.round));
    this.#requestBroadcast(ctx, 'CLOCK', plus(now, (room.roundEndsAt - room.roundClockAt) / 2));
  }

  /**
   * Fecha a rodada quando o relógio zera e não há acusação em aberto, ou antes, se
   * todos já cumpriram. No máximo uma pessoa perde uma vida: a de menos pontos
   * entre as que não cumpriram a missão. Empate se resolve por sorteio.
   */
  async #closeRound(ctx) {
    const { room, now } = ctx;
    if (ctx.attempts.some((a) => a.open)) return;
    const exposed = ctx.alive().filter((p) => p.safeRound !== room.round);
    if (!this.#roundOver(ctx) && exposed.length) return;

    // Se o servidor caiu depois de gravar quem perdeu, é essa pessoa, e mais ninguém.
    let loser = ctx.players.find((p) => p.lostRounds.includes(room.round));
    if (!loser && exposed.length) {
      const lowest = Math.min(...exposed.map(pointsOf));
      loser = pick(this.rng, exposed.filter((p) => pointsOf(p) === lowest));
      loser.lostRounds.push(room.round);
      loser.livesLeft = Math.max(0, room.settings.lives - loser.lostRounds.length);
      if (!loser.livesLeft) this.#markEliminated(loser, GHOST, ELIMINATION_REASON.ROUND, now);
      ctx.notify(loser, `lost:${room.round}`, loser.livesLeft ? MSG.lifeLost(loser.livesLeft) : MSG.eliminated());
    }
    const ended = room.round;
    const outcome = !loser ? 'NONE' : loser.status === ALIVE ? 'LIFE' : 'OUT';
    room.rounds.push({
      number: ended,
      endedAt: now,
      waitMs: awakeBetween(room.roundStartedAt, room.roundClockAt ?? now, room.settings, room.timezone),
      alive: ctx.alive().length + (outcome === 'OUT' ? 1 : 0),
      loserId: loser?._id,
      out: outcome === 'OUT',
    });
    ctx.log('ROUND', `round:${ended}`, LOG.roundEnded(ended, outcome));
    await this.#checkVictory(ctx);
    if (room.status !== ROOM_STATUS.ACTIVE) return;
    this.#startRound(ctx);
    for (const p of ctx.alive()) ctx.notify(p, `round:${room.round}`, MSG.roundStarted(room.round, outcome));
    this.#requestBroadcast(ctx, 'ROUND');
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

  /* As surpresas e o Alarme do Sabotador passam os dois por aqui: para quem
   * recebe, não há como saber se foi o jogo ou uma pessoa. Por isso nenhum dos
   * dois gera aviso por WhatsApp. */
  #canShake(ctx, player) {
    return player.status === ALIVE && Boolean(player.mission) && !ctx.attemptByHunter(player) && !this.#roundOver(ctx);
  }

  #shakeMission(ctx, player) {
    this.#assignMission(ctx, player);
    ctx.notify(player, `mission:${id(player)}:${player.missionHistory.length}`, NEW_MISSION);
  }

  #nextSurpriseAt(ctx) {
    const { room, now } = ctx;
    const people = Math.max(1, ctx.alive().length * RULES.SURPRISES_PER_PLAYER);
    const base = Math.max(RULES.SURPRISE_INTERVAL_MIN_MS, this.#rolesIntervalMs(ctx) / people);
    return addAwakeTime(now, between(this.rng, Math.round(base * 0.5), Math.round(base * 1.5)), room.settings, room.timezone);
  }

  /** De tempos em tempos, o jogo troca a missão de alguém sem aviso prévio. */
  #surprise(ctx) {
    const { room, now } = ctx;
    if (!room.nextSurpriseAt || room.nextSurpriseAt > now) return;
    room.nextSurpriseAt = this.#nextSurpriseAt(ctx);
    const candidates = ctx.alive().filter((p) => this.#canShake(ctx, p));
    if (candidates.length) this.#shakeMission(ctx, pick(this.rng, candidates));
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
        this.#requestBroadcast(ctx, 'NEWS', attempt.deadlineAt);
        break;

      case ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF:
        ctx.notify(hunter, key, MSG.proofRequested());
        this.#requestBroadcast(ctx, 'NEWS', attempt.deadlineAt);
        ctx.log('CONTESTED', key, LOG.contested());
        break;

      case ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT:
        ctx.notify(victim, key, MSG.verdictRequested());
        this.#requestBroadcast(ctx, 'NEWS', attempt.deadlineAt);
        break;

      case ATTEMPT.CONFIRMED: {
        const before = { victim: victim.caught, hunter: hunter.caught };
        await this.#recount(ctx, victim);
        await this.#recount(ctx, hunter);
        hunter.safeRound = Math.max(hunter.safeRound, attempt.round);
        hunter.lastKillAt = resolvedAt;
        hunter.markedAt = undefined;
        hunter.markHintUsed = false;
        this.#setCooldown(ctx, hunter, RULES.KILL_COOLDOWN_MS[ctx.room.phase], 'KILL', resolvedAt);
        // O alvo é o mesmo até o fim da rodada, mas já viu esta missão: o caçador recebe outra.
        if (!this.#roundOver(ctx) && hunter.mission?.assignedAt < resolvedAt) this.#assignMission(ctx, hunter);
        const byTimeout = attempt.history.at(-1)?.event === EVENT.VICTIM_TIMEOUT;
        const safe = victim.safeRound === attempt.round;
        ctx.notify(victim, key, MSG.caught({ lostPoint: victim.caught > before.victim, safe, byTimeout }));
        ctx.notify(hunter, `${key}:hunter`, MSG.missionDone(hunter.caught < before.hunter));
        ctx.log('DONE', key, LOG.missionDone());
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

  /**
   * Missões cumpridas e vezes em que foi pego. Contar no banco, em vez de somar, é
   * o que deixa o efeito idempotente. Quem marcou a própria missão antes de ser
   * marcado não perde ponto, mesmo que a confirmação dele chegue depois.
   */
  async #recount(ctx, player) {
    const confirmed = await EliminationAttempt.find({
      roomId: ctx.room._id,
      state: ATTEMPT.CONFIRMED,
      $or: [{ hunterId: player._id }, { victimId: player._id }],
    })
      .select('hunterId victimId round claimedAt')
      .lean();
    const done = confirmed.filter((a) => id(a.hunterId) === id(player));
    const wasFaster = (hit) => done.some((d) => d.round === hit.round && d.claimedAt <= hit.claimedAt);
    player.kills = done.length;
    player.caught = confirmed.filter((a) => id(a.victimId) === id(player) && !wasFaster(a)).length;
  }

  #setCooldown(ctx, player, ms, reason, from = ctx.now) {
    const { tiebreakActive, roundClockAt, roundEndsAt } = ctx.room;
    const limits = [ms, (roundEndsAt - roundClockAt) * RULES.COOLDOWN_ROUND_FRACTION];
    if (tiebreakActive) limits.push(RULES.TIEBREAK_COOLDOWN_CAP_MS);
    const effective = Math.min(...limits.filter((x) => !Number.isNaN(x)));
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
   * corrente. No meio de uma rodada, só o W.O. tira alguém. Derivar do estado (em
   * vez de editar ponteiros na hora) também resolve a recuperação de uma queda.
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
      ctx.notify(p, `target:${id(p)}:${id(next)}`, MSG.newTargetByWO());
      this.#requestBroadcast(ctx);
    }
  }

  /** Tempo sorteado entre a marcação e o aviso à vítima. Igual em todas as fases. */
  #delayMs(ctx) {
    const { eliminationDelayMinSec, eliminationDelayMaxSec } = ctx.room.settings;
    return between(this.rng, eliminationDelayMinSec * SEC, eliminationDelayMaxSec * SEC);
  }

  /**
   * Prazo de resposta já descontando a soneca. No desempate, curto e corrido. Ele
   * não passa do fim da rodada: depois do relógio, a sala inteira está esperando,
   * então cada um tem só alguns minutos.
   */
  #responseDeadline(ctx) {
    const { room, now } = ctx;
    if (room.tiebreakActive) return plus(now, RULES.TIEBREAK_RESPONSE_MS);
    const awake = (ms) => addAwakeTime(now, ms, room.settings, room.timezone);
    return earliest(awake(room.settings.responseTimeoutMin * MIN), latest(room.roundEndsAt, awake(RULES.ROUND_CLOSING_RESPONSE_MS)));
  }

  #requireAlive(ctx, me) {
    this.#requireStatus(ctx, ROOM_STATUS.ACTIVE);
    if (me.status !== ALIVE) throw new GameError('NOT_ALIVE', 'Só jogadores vivos podem fazer isso.');
  }

  /** "Cumpri a Missão!" */
  /** `seen` é o texto da missão que a pessoa confirmou na tela. */
  async claimKill(playerId, seen) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const against = ctx.attemptByVictim(me);
      if ([ATTEMPT.AWAITING_VICTIM_RESPONSE, ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT].includes(against?.state)) {
        throw new GameError('ANSWER_FIRST', 'Responda primeiro à acusação contra você.');
      }
      if (ctx.attemptByHunter(me)) throw new GameError('ATTEMPT_OPEN', 'Você já marcou uma missão. Espere a resposta.');
      if (this.#roundOver(ctx)) throw new GameError('ROUND_OVER', 'O tempo da rodada acabou. A próxima já vai começar.');
      if (me.cooldownUntil && me.cooldownUntil > ctx.now) {
        throw new GameError('COOLDOWN', 'Você ainda está em cooldown.');
      }
      if (!me.mission) throw new GameError('NO_MISSION', 'Você está sem missão no momento.');
      // Trocada de surpresa enquanto a confirmação estava aberta: marcaria a missão errada.
      if (seen !== undefined && seen !== me.mission.text) {
        throw new GameError('MISSION_CHANGED', 'Sua missão acabou de mudar. Confira a nova antes de marcar.');
      }
      const attempt = await EliminationAttempt.create({
        roomId: ctx.room._id,
        hunterId: me._id,
        victimId: me.targetId,
        round: ctx.room.round,
        claimedAt: ctx.now,
        missionKey: me.mission.key,
        missionText: me.mission.text,
        state: ATTEMPT.PENDING_DELAY,
        settled: true,
        triggerAt: plus(ctx.now, this.#delayMs(ctx)),
        history: [{ state: ATTEMPT.PENDING_DELAY, event: 'CLAIM', at: ctx.now }],
      });
      ctx.replaceAttempt(attempt);
      this.#updateClock(ctx);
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
    });
  }

  /* ========================================================== Habilidades */

  async swapMission(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireAlive(ctx, me);
      if (ctx.attemptByHunter(me)) throw new GameError('ATTEMPT_OPEN', 'Espere a resposta da missão que você marcou.');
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
        `Nesta rodada, o nome do seu caçador começa com a letra "${hunter.realName[0].toUpperCase()}".`,
        hunter.kills
          ? `Seu caçador desta rodada já cumpriu ${hunter.kills === 1 ? '1 missão' : `${hunter.kills} missões`}.`
          : 'Seu caçador desta rodada ainda não cumpriu nenhuma missão.',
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
        `Nesta rodada, seu alvo caça alguém com a letra "${next.realName[0].toUpperCase()}".`,
      ]);
      return this.#addHint(ctx, me, 'MARK', `Dica sobre ${target.realName}`, clue);
    });
  }

  /**
   * Alarme do Sabotador: troca a missão do escolhido, com o mesmo aviso, só no app,
   * de quando o próprio jogo troca de surpresa. Se não houver o que trocar (é
   * fantasma ou já marcou a missão), a carga é gasta do mesmo jeito: recusar
   * contaria ao Sabotador a situação da pessoa.
   */
  async alarm(playerId, targetPlayerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireAlive(ctx, me);
      this.#requireAbility(me, ROLE.SABOTEUR);
      const target = ctx.player(targetPlayerId);
      if (!target || target === me || target.status === ELIMINATED_WO) {
        throw new GameError('INVALID_TARGET', 'Escolha outro jogador.', 400);
      }
      me.abilityCharges -= 1;
      if (this.#canShake(ctx, target)) this.#shakeMission(ctx, target);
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

  /** Duas gravações para a sala inteira: uma por pessoa prenderia a sala por segundos. */
  async #dispatchMicros(ctx) {
    const micros = ctx.alive().map((player) => {
      const colleague = pick(this.rng, ctx.players.filter((p) => p !== player && p.status !== ELIMINATED_WO));
      const drawn = this.#draw(ctx, player, MISSION_CATEGORY.MICRO, player.missionHistory);
      player.missionHistory.push(drawn.key);
      return {
        roomId: ctx.room._id,
        playerId: player._id,
        colleagueId: colleague._id,
        key: drawn.key,
        text: drawn.text.replaceAll('{NOME}', () => colleague.realName),
        expiresAt: ctx.room.nextMicroAt,
      };
    });
    await MicroMission.updateMany({ roomId: ctx.room._id, status: 'ACTIVE' }, { $set: { status: 'EXPIRED' } });
    for (const micro of await MicroMission.insertMany(micros)) {
      ctx.notify(ctx.player(micro.playerId), `micro:${id(micro)}`, NEW_MISSION);
    }
  }

  async completeMicro(playerId) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const micro = await MicroMission.findOneAndUpdate(
        { playerId: me._id, status: 'ACTIVE' },
        { $set: { status: 'DONE', doneAt: ctx.now } },
      );
      if (!micro) throw new GameError('NO_MICRO', 'Essa micro-missão já expirou.');
      // Contar, em vez de somar, devolve o ponto se uma gravação anterior falhou.
      me.microDone = await MicroMission.countDocuments({ playerId: me._id, status: 'DONE' });
      return { points: pointsOf(me) };
    });
  }

  /** Troca pontos por uma recompensa: TIP (dica do que evitar) ou SWAP (troca de missão). */
  async redeem(playerId, reward) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requireAlive(ctx, me);
      if (!Object.hasOwn(RULES.REWARD_COST, String(reward))) throw new GameError('INVALID_ACTION', 'Ação inválida.', 400);
      const cost = RULES.REWARD_COST[reward];
      if (pointsOf(me) < cost) throw new GameError('NO_POINTS', `Você precisa de ${cost} pontos.`);
      // Sem dica para dar, #giveTip recusa antes de qualquer ponto ser gasto.
      const result = reward === 'TIP' ? this.#giveTip(ctx, me) : { swapCharges: (me.swapCharges += 1) };
      me.pointsSpent += cost;
      return result;
    });
  }

  /** O tema da missão que o caçador tem agora. Não diz a missão nem nada sobre ele. */
  #giveTip(ctx, me) {
    const hunter = ctx.hunterOf(me);
    const tip = this.#tips.get(hunter?.mission?.key);
    if (!tip) throw new GameError('NO_TIP', 'Não há dica disponível agora. Seus pontos continuam guardados.');
    const about = `${id(hunter)}:${hunter.mission.key}:${hunter.mission.assignedAt.getTime()}`;
    if (me.lastTipAbout === about) throw new GameError('TIP_STILL_VALID', 'Sua última dica ainda vale. Guarde os pontos.');
    me.lastTipAbout = about;
    return this.#addHint(ctx, me, 'TIP', 'Dica do que evitar', tip);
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
    this.#ensureHost(ctx);
    this.#relink(ctx);
    await this.#checkVictory(ctx);
  }

  /**
   * Sem anfitrião, ninguém mais poderia remover quem foi embora. O posto passa para
   * quem entrou primeiro, vivo ou fantasma: assim ele não conta nada sobre ninguém.
   */
  #ensureHost(ctx) {
    const { room } = ctx;
    const host = ctx.player(room.hostPlayerId);
    if (host && host.status !== ELIMINATED_WO) return;
    const next = ctx.players.find((p) => p.status !== ELIMINATED_WO);
    if (!next) return;
    room.hostPlayerId = next._id;
    ctx.notify(next, `host:${id(next)}`, MSG.newHost());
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

  /** Votos, depois pontos, vidas restantes, missões cumpridas e ordem de entrada. */
  async #finishByVote(ctx) {
    const votes = await Vote.find({ roomId: ctx.room._id }).lean();
    const tally = new Map();
    for (const v of votes) tally.set(id(v.candidateId), (tally.get(id(v.candidateId)) ?? 0) + 1);
    const ranking = ctx.alive().sort(
      (a, b) =>
        (tally.get(id(b)) ?? 0) - (tally.get(id(a)) ?? 0) ||
        pointsOf(b) - pointsOf(a) ||
        b.livesLeft - a.livesLeft ||
        b.kills - a.kills ||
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

    // Quem chegou vivo ao fim, na ordem da votação. Se foram menos de 3, os últimos
    // a cair completam o pódio: ele é dos 3 últimos sobreviventes.
    const leftBy = (reason) =>
      ctx.players.filter((p) => p.eliminationReason === reason).sort((a, b) => b.eliminatedAt - a.eliminatedAt);
    const survivors = leftBy(ELIMINATION_REASON.TIEBREAK);
    const fallen = leftBy(ELIMINATION_REASON.ROUND).slice(0, Math.max(0, 2 - survivors.length));
    [winner, ...survivors, ...fallen].forEach((p, i) => {
      p.placement = i + 1;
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
      this.#ensureHost(ctx);
      this.#relink(ctx);

      // 2. Fases, desempate e troca de papéis.
      await this.#advancePhase(ctx);
      await this.#openTiebreak(ctx);
      this.#rotateRoles(ctx);

      // 3. Relógio da rodada, prazos das tentativas (do mais antigo para o mais novo)
      // e, se for a hora, o fim da rodada.
      this.#updateClock(ctx);
      await this.#processDueAttempts(ctx);
      await this.#closeRound(ctx);
      await this.#checkVictory(ctx);
      if (room.status !== ROOM_STATUS.ACTIVE) return;

      // 4. Fim da votação: garante exatamente 1 vencedor antes de zerar o relógio.
      if (ctx.now >= room.votingEndsAt) {
        await this.#finishByVote(ctx);
        return;
      }

      // 5. Missões liberadas por cooldown, surpresas, marcação e micro-missões.
      for (const p of ctx.alive()) {
        if (!p.mission && p.missionDueAt && p.missionDueAt <= ctx.now) {
          this.#shakeMission(ctx, p);
          this.#requestBroadcast(ctx);
        }
      }
      this.#surprise(ctx);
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
    // Encurta os prazos de resposta que estavam no ritmo antigo.
    const deadline = plus(now, RULES.TIEBREAK_RESPONSE_MS);
    for (const a of ctx.attempts.filter((x) => x.open && x.state !== ATTEMPT.PENDING_DELAY)) {
      const set = { deadlineAt: earliest(a.deadlineAt, deadline) };
      ctx.replaceAttempt(await EliminationAttempt.findByIdAndUpdate(a._id, { $set: set }, { returnDocument: 'after' }));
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
    // Só conta o tempo acordado: senão, todos acordariam Marcados.
    const awake = (from, to) => awakeBetween(from, to, room.settings, room.timezone);
    const limit = Math.max(RULES.MARK_AFTER_MIN_MS, awake(room.startedAt, room.endsAt) * RULES.MARK_AFTER_FRACTION);
    let marked = 0;
    for (const p of ctx.alive()) {
      if (p.markedAt || awake(p.lastKillAt ?? room.startedAt, now) < limit) continue;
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
      // A micro-missão atual continua valendo até lá, e a contagem dela também.
      await MicroMission.updateMany({ roomId: room._id, status: 'ACTIVE' }, { $set: { expiresAt: room.nextMicroAt } });
      return;
    }
    room.nextMicroAt = plus(now, this.#microIntervalMs(ctx));
    await this.#dispatchMicros(ctx);
    if (room.settings.whatsappNewMissions) this.#requestBroadcast(ctx);
  }
}
