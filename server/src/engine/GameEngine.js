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
import { missionPoints, pointsOf } from './points.js';
import { fold, normalizeName, normalizeWhatsapp } from './normalize.js';
import { between, cryptoRng, pick } from './random.js';
import { RoomContext, id } from './RoomContext.js';
import { buildCircle, dealRoles, pickTarget } from './setup.js';
import { addAwakeTime, awakeBetween, buildSchedule, decideAt, defaultEnd, isSleeping, phaseAt, playEndsAt, roundLength } from './time.js';

const newRoomCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 5);
const newToken = () => nanoid(32);
const { ALIVE, GHOST, ELIMINATED_WO } = PLAYER_STATUS;
// A vítima precisa responder antes de fazer outra coisa.
const NEEDS_VICTIM = [ATTEMPT.AWAITING_VICTIM_RESPONSE, ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT];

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
        voteCandidates: [],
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
    const previous = new Map(alive.map((p) => [id(p), id(p.targetId)]));
    const circle = buildCircle(this.rng, alive.map(id), previous, (a, b) => this.#timesHunted(ctx.player(a), b));
    Object.assign(room, {
      round: room.round + 1,
      roundStartedAt: now,
      roundClockAt: undefined,
      roundEndsAt: undefined,
      roundClockOn: false,
    });
    for (const p of alive) {
      const next = circle.get(id(p));
      // Com 3 ou 4 pessoas, às vezes nenhum círculo troca o alvo de todos.
      this.#assignMission(ctx, p, next === previous.get(id(p)) ? this.#pickTarget(ctx, p) : next);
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
    const goal = plus(clockAt, 20 * MIN) < room.tiebreakAt ? room.tiebreakAt : playEndsAt(room);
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
   * Fecha a rodada quando o relógio zera e não há acusação em aberto. Exatamente uma
   * pessoa perde uma vida: a de menos pontos. Empate se resolve por sorteio.
   */
  async #closeRound(ctx) {
    const { room, now } = ctx;
    if (!this.#roundOver(ctx) || ctx.attempts.some((a) => a.open)) return;

    // Se o servidor caiu depois de gravar quem perdeu, é essa pessoa, e mais ninguém.
    let loser = ctx.players.find((p) => p.lostRounds.includes(room.round));
    const alive = ctx.alive();
    if (!loser && alive.length > 1) {
      const lowest = Math.min(...alive.map(pointsOf));
      loser = pick(this.rng, alive.filter((p) => pointsOf(p) === lowest));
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

  /** Missão nova é sempre contra outra pessoa, a não ser que só reste uma. */
  #assignMission(ctx, player, targetId = this.#pickTarget(ctx, player)) {
    const inUse = new Set(ctx.alive().map((p) => p.mission?.key).filter(Boolean));
    player.mission = this.#draw(ctx, player, ctx.room.phase, player.missionHistory, inUse);
    player.missionHistory.push(player.mission.key);
    player.targetId = targetId;
    player.targetHistory.push(String(targetId));
  }

  #timesHunted(player, targetId) {
    return player.targetHistory.filter((x) => x === String(targetId)).length;
  }

  #pickTarget(ctx, player) {
    const alive = ctx.alive();
    return pickTarget(this.rng, {
      candidates: alive.filter((p) => p !== player).map(id),
      last: id(player.targetId),
      times: (x) => this.#timesHunted(player, x),
      hunters: (x) => alive.filter((p) => p !== player && id(p.targetId) === x).length,
    });
  }

  /**
   * Quem marca recebe a próxima missão na mesma hora. Se o servidor caiu entre
   * gravar a marcação e trocar a missão, a troca acontece aqui: senão, daria para
   * marcar a mesma missão duas vezes.
   */
  #alreadyClaimed(ctx, player) {
    return ctx.attempts.some(
      (a) => a.open && id(a.hunterId) === id(player) && player.mission && a.missionKey === player.mission.key && a.claimedAt >= player.mission.assignedAt,
    );
  }

  /* As surpresas e o Alarme do Sabotador passam os dois por aqui: para quem
   * recebe, não há como saber se foi o jogo ou uma pessoa. Por isso nenhum dos
   * dois gera aviso por WhatsApp. */
  #canShake(ctx, player) {
    return player.status === ALIVE && Boolean(player.mission) && !this.#roundOver(ctx) && !this.#closing(ctx);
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
        hunter.lastKillAt = latest(hunter.lastKillAt, resolvedAt);
        hunter.markedAt = undefined;
        hunter.markHintUsed = false;
        const byTimeout = attempt.history.at(-1)?.event === EVENT.VICTIM_TIMEOUT;
        ctx.notify(victim, key, MSG.caught({ lostPoint: victim.caught > before.victim, byTimeout }));
        ctx.notify(hunter, `${key}:hunter`, MSG.missionDone({ points: missionPoints(attempt), pointBack: hunter.caught < before.hunter }));
        ctx.log('DONE', key, LOG.missionDone());
        break;
      }

      case ATTEMPT.BLOCKED_BY_SHIELD:
        // Refeito depois de uma queda, não pode gastar o poder de um papel mais novo.
        if (victim.roleSince <= resolvedAt) victim.abilityCharges = 0;
        ctx.notify(hunter, key, MSG.shieldBlockedHunter());
        ctx.notify(victim, key, MSG.shieldUsed());
        ctx.log('SHIELD', key, LOG.shielded());
        break;

      case ATTEMPT.CANCELLED_BY_HUNTER:
        ctx.notify(hunter, key, MSG.retreated());
        ctx.notify(victim, key, MSG.survivedByRetreat());
        ctx.log('RETREATED', key, LOG.retreated());
        break;

      case ATTEMPT.OVERTURNED_BY_OATH:
        victim.oathsRemaining = 0;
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
   * Missões cumpridas, os pontos delas e as rodadas em que foi pego. Contar no banco,
   * em vez de somar, é o que deixa o efeito idempotente. Quem marcou uma missão antes
   * de ser marcado não perde ponto, mesmo que a confirmação dele chegue depois. E
   * ninguém perde mais de 1 ponto assim na mesma rodada.
   */
  async #recount(ctx, player) {
    const confirmed = await EliminationAttempt.find({
      roomId: ctx.room._id,
      state: ATTEMPT.CONFIRMED,
      $or: [{ hunterId: player._id }, { victimId: player._id }],
    })
      .select('hunterId victimId round claimedAt points')
      .lean();
    const done = confirmed.filter((a) => id(a.hunterId) === id(player));
    const wasFaster = (hit) => done.some((d) => d.round === hit.round && d.claimedAt <= hit.claimedAt);
    player.kills = done.length;
    player.killPoints = done.reduce((sum, a) => sum + missionPoints(a), 0);
    player.caught = new Set(confirmed.filter((a) => id(a.victimId) === id(player) && !wasFaster(a)).map((a) => a.round)).size;
  }

  #markEliminated(player, status, reason, at) {
    Object.assign(player, {
      status,
      eliminationReason: reason,
      eliminatedAt: at,
      mission: undefined,
      markedAt: undefined,
    });
  }

  /**
   * Quem sai leva junto as próprias marcações. As que outros fizeram contra essa
   * pessoa valem, como se ela não tivesse respondido: quem cumpriu não pode perder a
   * missão porque o alvo foi embora. Só a que esperava uma prova é arquivada.
   */
  async #closeAttemptsOf(ctx, player) {
    for (const a of ctx.attempts.filter((x) => x.open)) {
      if (id(a.hunterId) === id(player)) await this.#transition(ctx, a, EVENT.VOID);
      else if (id(a.victimId) !== id(player)) continue;
      else if (a.state === ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF) await this.#transition(ctx, a, EVENT.VOID);
      else await this.#settleNow(ctx, a);
    }
  }

  /**
   * Quem caçava alguém que saiu do jogo recebe outra pessoa. No meio de uma rodada,
   * só o W.O. tira alguém. Derivar do estado (em vez de editar ponteiros na hora)
   * também resolve a recuperação de uma queda.
   */
  #relink(ctx) {
    const alive = ctx.alive();
    if (alive.length < 2) return;
    for (const p of alive) {
      const lost = ctx.player(p.targetId);
      if (lost?.status === ALIVE && lost !== p) continue;
      this.#assignMission(ctx, p);
      ctx.notify(p, `target:${id(p)}:${id(lost)}`, MSG.newTargetByWO());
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
    const last = decideAt(room);
    if (room.tiebreakActive || this.#closing(ctx)) return earliest(plus(now, RULES.TIEBREAK_RESPONSE_MS), last);
    const awake = (ms) => addAwakeTime(now, ms, room.settings, room.timezone);
    return earliest(awake(room.settings.responseTimeoutMin * MIN), latest(room.roundEndsAt, awake(RULES.ROUND_CLOSING_RESPONSE_MS)));
  }

  #requireAlive(ctx, me) {
    this.#requireStatus(ctx, ROOM_STATUS.ACTIVE);
    if (me.status !== ALIVE) throw new GameError('NOT_ALIVE', 'Só jogadores vivos podem fazer isso.');
  }

  /** Depois que o tempo de jogo acaba, só se responde ao que já estava em aberto. */
  #requirePlaying(ctx, me) {
    this.#requireAlive(ctx, me);
    if (this.#closing(ctx)) throw new GameError('GAME_CLOSING', 'O tempo acabou! Estamos conferindo as últimas missões.');
  }

  /** "Cumpri a Missão!". `seen` é o texto da missão que a pessoa confirmou na tela. */
  async claimKill(playerId, seen) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requirePlaying(ctx, me);
      if (ctx.accusation(me, NEEDS_VICTIM)) throw new GameError('ANSWER_FIRST', 'Responda primeiro à acusação contra você.');
      if (this.#roundOver(ctx)) throw new GameError('ROUND_OVER', 'O tempo da rodada acabou. A próxima já vai começar.');
      // A marcação foi gravada, mas a resposta se perdeu: só falta a próxima missão.
      if (this.#alreadyClaimed(ctx, me)) return this.#assignMission(ctx, me);
      if (ctx.claimsOf(me).length >= RULES.MAX_OPEN_CLAIMS) {
        throw new GameError('TOO_MANY_OPEN', `Você já tem ${RULES.MAX_OPEN_CLAIMS} missões esperando resposta. Assim que uma for confirmada, dá para marcar esta.`);
      }
      if (!me.mission) throw new GameError('NO_MISSION', 'Você está sem missão no momento.');
      // Trocada de surpresa enquanto a confirmação estava aberta: marcaria a missão errada.
      if (seen !== undefined && seen !== me.mission.text) {
        throw new GameError('MISSION_CHANGED', 'Sua missão acabou de mudar. Confira a nova antes de marcar.');
      }
      // Quem marca primeiro na rodada ganha mais. As que não valeram não contam na fila.
      const before = await EliminationAttempt.countDocuments({
        roomId: ctx.room._id,
        round: ctx.room.round,
        state: { $nin: [ATTEMPT.BLOCKED_BY_SHIELD, ATTEMPT.CANCELLED_BY_HUNTER, ATTEMPT.OVERTURNED_BY_OATH, ATTEMPT.VOIDED] },
      });
      const attempt = await EliminationAttempt.create({
        roomId: ctx.room._id,
        hunterId: me._id,
        victimId: me.targetId,
        round: ctx.room.round,
        claimedAt: ctx.now,
        missionKey: me.mission.key,
        missionText: me.mission.text,
        points: RULES.POINTS.KILL_BY_ORDER[before] ?? RULES.POINTS.KILL,
        state: ATTEMPT.PENDING_DELAY,
        settled: true,
        triggerAt: plus(ctx.now, this.#delayMs(ctx)),
        history: [{ state: ATTEMPT.PENDING_DELAY, event: 'CLAIM', at: ctx.now }],
      });
      ctx.replaceAttempt(attempt);
      this.#updateClock(ctx);
      this.#assignMission(ctx, me);
    });
  }

  /** Pode haver mais de uma acusação: `seen` é o texto da que estava na tela. */
  #requireAttempt(attempt) {
    if (!attempt) throw new GameError('STALE_STATE', 'Essa ação não está mais disponível.');
    return attempt;
  }

  /** Vítima: ACCEPT ou CONTEST. */
  async respond(playerId, action, seen) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const attempt = this.#requireAttempt(ctx.accusation(me, [ATTEMPT.AWAITING_VICTIM_RESPONSE], seen));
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
  async submitProof(playerId, text, seen) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const attempt = this.#requireAttempt(ctx.disputed(me, seen));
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

  async retreat(playerId, seen) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const attempt = this.#requireAttempt(ctx.disputed(me, seen));
      await this.#transition(ctx, attempt, EVENT.HUNTER_RETREAT);
    });
  }

  /** Vítima, depois da prova: CONCEDE ou OATH. */
  async verdict(playerId, action, seen) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requireAlive(ctx, me);
      const attempt = this.#requireAttempt(ctx.accusation(me, [ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT], seen));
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
      this.#requirePlaying(ctx, me);
      if (this.#alreadyClaimed(ctx, me)) return this.#assignMission(ctx, me);
      if (!me.mission) throw new GameError('NO_MISSION', 'Você está sem missão no momento.');
      if (!me.mission.freeSwap) {
        // Primeiro as do Sobrevivente, que se perdem quando o papel muda.
        if (me.role === ROLE.SURVIVOR && me.abilityCharges > 0) me.abilityCharges -= 1;
        else if (me.swapCharges > 0) me.swapCharges -= 1;
        else throw new GameError('NO_CHARGES', 'Você não tem cargas de Trocar Missão.');
      }
      return this.#assignMission(ctx, me);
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
      this.#requirePlaying(ctx, me);
      this.#requireAbility(me, ROLE.DETECTIVE);
      const hunters = ctx.huntersOf(me);
      if (!hunters.length) throw new GameError('NO_HUNTER', 'Ninguém está te caçando neste minuto. O Radar não foi gasto: tente daqui a pouco.');
      const hunter = pick(this.rng, hunters);
      me.abilityCharges -= 1;
      const clue = pick(this.rng, [
        `Agora, o nome de quem te caça começa com a letra "${hunter.realName[0].toUpperCase()}".`,
        hunter.kills
          ? `Quem te caça agora já cumpriu ${hunter.kills === 1 ? '1 missão' : `${hunter.kills} missões`}.`
          : 'Quem te caça agora ainda não cumpriu nenhuma missão.',
      ]);
      return this.#addHint(ctx, me, 'RADAR', 'Radar', clue);
    });
  }

  /** Dica gratuita sobre um alvo Marcado. */
  async useMarkHint(playerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requirePlaying(ctx, me);
      const target = ctx.player(me.targetId);
      if (!target?.markedAt || target.markHintUsed) throw new GameError('NO_HINT', 'Não há dica disponível agora.');
      target.markHintUsed = true;
      const next = ctx.player(target.targetId);
      const roleName = { SURVIVOR: 'Sobrevivente', MEDIC: 'Médico', DETECTIVE: 'Detetive', SABOTEUR: 'Sabotador' }[target.role];
      const shield = target.role === ROLE.MEDIC ? (target.abilityCharges > 0 ? ', com o escudo ativo' : ', já sem escudo') : '';
      const clue = pick(this.rng, [
        `Até a próxima troca de papéis, seu alvo é ${roleName}${shield}.`,
        target.oathsRemaining > 0 ? 'Seu alvo ainda tem um Juramento guardado.' : 'Seu alvo já gastou o Juramento.',
        `Agora, seu alvo caça alguém com a letra "${next.realName[0].toUpperCase()}".`,
      ]);
      return this.#addHint(ctx, me, 'MARK', `Dica sobre ${target.realName}`, clue);
    });
  }

  /**
   * Alarme do Sabotador: troca a missão do escolhido, com o mesmo aviso, só no app,
   * de quando o próprio jogo troca de surpresa. Se não houver o que trocar (é
   * fantasma ou a rodada já acabou), a carga é gasta do mesmo jeito: recusar
   * contaria ao Sabotador a situação da pessoa.
   */
  async alarm(playerId, targetPlayerId) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requirePlaying(ctx, me);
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

  /** Uma queda entre concluir a missão e gravar o ponto não pode custar o ponto. */
  async #recountMicros(ctx) {
    const done = await MicroMission.aggregate([
      { $match: { roomId: ctx.room._id, status: 'DONE' } },
      { $group: { _id: '$playerId', count: { $sum: 1 } } },
    ]);
    for (const { _id, count } of done) {
      const player = ctx.player(_id);
      if (player && player.microDone < count) player.microDone = count;
    }
  }

  async completeMicro(playerId, seen) {
    return this.#asPlayer(playerId, async (ctx, me) => {
      this.#requirePlaying(ctx, me);
      const micro = await MicroMission.findOneAndUpdate(
        { playerId: me._id, status: 'ACTIVE', ...(seen === undefined ? {} : { text: String(seen) }) },
        { $set: { status: 'DONE', doneAt: ctx.now } },
      );
      if (!micro) throw new GameError('NO_MICRO', 'Essa missão secundária acabou de mudar. Confira a nova.');
      // Contar, em vez de somar, devolve o ponto se uma gravação anterior falhou.
      me.microDone = await MicroMission.countDocuments({ playerId: me._id, status: 'DONE' });
      return { points: pointsOf(me) };
    });
  }

  /** Troca pontos por uma recompensa: TIP (dica do que evitar) ou SWAP (troca de missão). */
  async redeem(playerId, reward) {
    return this.#asPlayer(playerId, (ctx, me) => {
      this.#requirePlaying(ctx, me);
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
    const known = ctx
      .huntersOf(me)
      .filter((h) => this.#tips.get(h.mission?.key))
      .map((h) => ({ tip: this.#tips.get(h.mission.key), about: `${id(h)}:${h.mission.key}:${h.mission.assignedAt.getTime()}` }));
    if (!known.length) throw new GameError('NO_TIP', 'Não há dica disponível agora. Seus pontos continuam guardados.');
    const { tip, about } = known.find((k) => k.about !== me.lastTipAbout) ?? {};
    if (!tip) throw new GameError('TIP_STILL_VALID', 'Sua última dica ainda vale. Guarde os pontos.');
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
    await this.#closeAttemptsOf(ctx, player);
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
      const candidates = ctx.room.voteCandidates.map(String);
      if (!candidates.length) throw new GameError('VOTING_CLOSED', 'Não há votação aberta.');
      if (me.status === ELIMINATED_WO) throw new GameError('CANNOT_VOTE', 'Quem saiu do jogo não vota.', 403);
      if (candidates.includes(id(me))) throw new GameError('CANNOT_VOTE', 'Você está na disputa. Quem decide são os outros.', 403);
      const candidate = ctx.player(candidateId);
      if (candidate?.status !== ALIVE || !candidates.includes(id(candidate))) {
        throw new GameError('INVALID_TARGET', 'Vote em uma das pessoas empatadas.', 400);
      }
      await Vote.updateOne(
        { roomId: ctx.room._id, voterId: me._id },
        { $set: { candidateId: candidate._id } },
        { upsert: true },
      );
      ctx.dirty = true;
    });
  }

  /** O tempo de jogo acabou: agora só falta conferir e anunciar o resultado. */
  #closing({ room, now }) {
    return now >= playEndsAt(room);
  }

  /**
   * Fim por tempo. Primeiro, as últimas missões marcadas são respondidas. Depois,
   * vence quem tem mais pontos. Só se houver empate em primeiro lugar é que a festa
   * vota, e só entre as pessoas empatadas.
   */
  async #closeGame(ctx) {
    const { room, now } = ctx;
    const last = decideAt(room);
    if (!room.voteCandidates.length) {
      for (const a of ctx.attempts.filter((x) => x.open)) {
        if (now >= last) await this.#settleNow(ctx, a);
        else if (a.state === ATTEMPT.PENDING_DELAY) await this.#step(ctx, a, last);
        else if (a.deadlineAt > last) {
          ctx.replaceAttempt(await EliminationAttempt.findByIdAndUpdate(a._id, { $set: { deadlineAt: last } }, { returnDocument: 'after' }));
        }
      }
      await this.#processDueAttempts(ctx);
      if (ctx.attempts.some((a) => a.open)) return;
    }

    const alive = ctx.alive();
    const top = Math.max(...alive.map(pointsOf));
    const running = alive.filter((p) => room.voteCandidates.some((c) => id(c) === id(p)));
    const leaders = running.length ? running : alive.filter((p) => pointsOf(p) === top);
    const voters = ctx.players.filter((p) => p.status !== ELIMINATED_WO && !leaders.includes(p)).map(id);
    const undecided = leaders.length > 1 && voters.length > 0 && now < room.votingEndsAt;
    if (undecided && !running.length) {
      room.voteCandidates = leaders.map((p) => p._id);
      ctx.log('TIEBREAK', 'tiebreak', LOG.tiebreak());
      for (const p of ctx.players) if (p.status !== ELIMINATED_WO) ctx.notify(p, `tiebreak:${id(room)}`, MSG.tiebreak());
      this.#broadcastNow(ctx, 'VOTE');
      return;
    }
    const names = leaders.map(id);
    const votes = (await Vote.find({ roomId: room._id }).lean()).filter((v) => voters.includes(id(v.voterId)) && names.includes(id(v.candidateId)));
    if (undecided && votes.length < voters.length) return;

    // Votos, depois missões cumpridas, depois quem chegou primeiro a esse total.
    const tally = (p) => votes.filter((v) => id(v.candidateId) === id(p)).length;
    const reached = (p) => (p.lastKillAt ? p.lastKillAt.getTime() : Infinity);
    const byMerit = (a, b) => pointsOf(b) - pointsOf(a) || b.kills - a.kills || (reached(a) < reached(b) ? -1 : 1);
    const ranking = [
      ...leaders.sort((a, b) => tally(b) - tally(a) || byMerit(a, b)),
      ...alive.filter((p) => !leaders.includes(p)).sort(byMerit),
    ];
    const [winner, ...others] = ranking;
    // 1 ms de diferença preserva a ordem do ranking na colocação final.
    others.forEach((p, i) => this.#markEliminated(p, GHOST, ELIMINATION_REASON.TIEBREAK, new Date(now.getTime() - i)));
    await this.#finish(ctx, winner, room.voteCandidates.length ? 'TIEBREAK_VOTE' : 'POINTS');
  }

  async #checkVictory(ctx) {
    if (ctx.room.status !== ROOM_STATUS.ACTIVE) return;
    const alive = ctx.alive();
    if (alive.length === 1) await this.#finish(ctx, alive[0], 'LAST_STANDING');
  }

  async #finish(ctx, winner, reason) {
    const { room } = ctx;
    // Missão marcada e sem resposta conta: antes, ela sumia do placar final.
    for (const attempt of ctx.attempts.filter((a) => a.open)) await this.#settleNow(ctx, attempt);
    room.status = ROOM_STATUS.FINISHED;
    room.finishedAt = ctx.now;
    room.winnerId = winner._id;
    room.winReason = reason;
    await MicroMission.updateMany({ roomId: room._id, status: 'ACTIVE' }, { $set: { status: 'EXPIRED' } });

    // Quem chegou vivo ao fim, na ordem do placar. Se foram menos de 3, os últimos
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
      await this.#recountMicros(ctx);
      this.#ensureHost(ctx);
      this.#relink(ctx);
      for (const p of ctx.alive()) if (!p.mission || this.#alreadyClaimed(ctx, p)) this.#assignMission(ctx, p);
      await this.#checkVictory(ctx);
      if (room.status !== ROOM_STATUS.ACTIVE) return;

      // 2. Acabou o tempo: garante exatamente 1 vencedor antes da hora marcada.
      if (this.#closing(ctx)) {
        await this.#closeGame(ctx);
        return;
      }

      // 3. Fases, reta final e troca de papéis.
      await this.#advancePhase(ctx);
      await this.#openTiebreak(ctx);
      this.#rotateRoles(ctx);

      // 4. Relógio da rodada, prazos das tentativas (do mais antigo para o mais novo)
      // e, se for a hora, o fim da rodada.
      this.#updateClock(ctx);
      await this.#processDueAttempts(ctx);
      await this.#closeRound(ctx);
      await this.#checkVictory(ctx);
      if (room.status !== ROOM_STATUS.ACTIVE) return;

      // 5. Surpresas, marcação e missões secundárias.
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
      this.#assignMission(ctx, p);
      ctx.notify(p, `phase:${phase}`, MSG.newPhase(phase));
    }
    this.#requestBroadcast(ctx);
  }

  /** Reta final: respostas rápidas, para nada ficar pendente quando o tempo acabar. */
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
    ctx.log('FINAL_STRETCH', 'final-stretch', LOG.finalStretch());
    for (const p of ctx.alive()) ctx.notify(p, `final:${id(room)}`, MSG.finalStretch());
    this.#broadcastNow(ctx, 'FINAL_STRETCH');
  }

  /** Leva uma acusação ao próximo estado, como se o prazo dela tivesse acabado. */
  async #step(ctx, a, deadlineAt) {
    switch (a.state) {
      case ATTEMPT.PENDING_DELAY: {
        const victim = ctx.player(a.victimId);
        if (victim.role === ROLE.MEDIC && victim.abilityCharges > 0) return this.#transition(ctx, a, EVENT.TRIGGER_SHIELDED);
        return this.#transition(ctx, a, EVENT.TRIGGER, { deadlineAt });
      }
      case ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF:
        return this.#transition(ctx, a, EVENT.HUNTER_TIMEOUT);
      default:
        return this.#transition(ctx, a, EVENT.VICTIM_TIMEOUT);
    }
  }

  /** Não há mais tempo para respostas: quem calou, aceitou. Nenhuma missão feita se perde. */
  async #settleNow(ctx, attempt) {
    let a = attempt;
    while (a.open) a = await this.#step(ctx, a, ctx.now);
  }

  async #processDueAttempts(ctx) {
    const dueAt = (a) => (a.state === ATTEMPT.PENDING_DELAY ? a.triggerAt : a.deadlineAt);
    const due = ctx.attempts
      .filter((a) => a.open && dueAt(a) && dueAt(a) <= ctx.now)
      .sort((a, b) => dueAt(a) - dueAt(b))
      .map(id);
    for (const attemptId of due) {
      // Relê do contexto: resolver a tentativa anterior pode ter mudado esta.
      const a = ctx.attempt(attemptId);
      if (a.open) await this.#step(ctx, a, this.#responseDeadline(ctx));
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
      for (const hunter of ctx.huntersOf(p)) ctx.notify(hunter, `${key}:hunter`, MSG.targetMarked());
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
