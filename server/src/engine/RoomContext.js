/**
 * Unidade de trabalho de uma sala: carrega sala, jogadores e tentativas em
 * aberto, acumula as mudanças e grava tudo numa ordem que sobrevive a um
 * restart no meio do caminho (ver `flush`).
 */
import { EliminationAttempt, GameEvent, Player, Room } from '../models/index.js';
import { GameError } from './errors.js';
import { ATTEMPT, firstDue } from './attemptMachine.js';
import { PLAYER_STATUS } from './constants.js';

const MAX_NOTICES = 30;
const id = (x) => (x === null || x === undefined ? '' : String(x._id ?? x));

const ignoreDuplicates = (err) => {
  const errors = err?.writeErrors ?? [];
  const onlyDuplicates = err?.code === 11000 && errors.every((e) => (e.code ?? e.err?.code) === 11000);
  if (!onlyDuplicates) throw err;
};

/**
 * Espera todas as gravações terminarem, mesmo que uma falhe. Se a sala fosse
 * liberada na primeira falha, a próxima operação leria dados pela metade.
 */
async function saveAll(docs) {
  const failed = (await Promise.allSettled(docs.map((d) => d.save()))).find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

export class RoomContext {
  static async load(roomId, now) {
    const [room, players, attempts] = await Promise.all([
      Room.findById(roomId),
      Player.find({ roomId }).sort({ _id: 1 }),
      EliminationAttempt.find({ roomId, $or: [{ open: true }, { settled: false }] }).sort({ _id: 1 }),
    ]);
    if (!room) throw new GameError('ROOM_NOT_FOUND', 'Sala não encontrada.', 404);
    return new RoomContext(room, players, attempts, now);
  }

  constructor(room, players, attempts, now) {
    this.room = room;
    this.players = players;
    this.attempts = attempts;
    this.now = now;
    this.byId = new Map(players.map((p) => [id(p), p]));
    this.applied = new Set();
    this.events = [];
    this.messages = [];
    this.dirty = false;
  }

  player(playerId) {
    return this.byId.get(id(playerId)) ?? null;
  }

  requirePlayer(playerId) {
    const p = this.player(playerId);
    if (!p) throw new GameError('PLAYER_NOT_FOUND', 'Jogador não encontrado nesta sala.', 404);
    return p;
  }

  alive() {
    return this.players.filter((p) => p.status === PLAYER_STATUS.ALIVE);
  }

  /** No começo da rodada é uma pessoa só. Depois, pode ser nenhuma ou mais de uma. */
  huntersOf(player) {
    return this.alive().filter((p) => id(p.targetId) === id(player) && id(p) !== id(player));
  }

  attempt(attemptId) {
    return this.attempts.find((a) => id(a) === id(attemptId)) ?? null;
  }

  /** Missões que `player` marcou e ainda esperam resposta. */
  claimsOf(player) {
    return this.attempts.filter((a) => a.open && id(a.hunterId) === id(player));
  }

  /** A marcação de `player` que espera uma prova dele. */
  disputed(player, seen) {
    return firstDue(this.claimsOf(player), [ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF], seen);
  }

  /** A acusação contra `player` em um destes estados, a de prazo mais curto primeiro. */
  accusation(player, states, seen) {
    return firstDue(this.attempts.filter((a) => a.open && id(a.victimId) === id(player)), states, seen);
  }

  replaceAttempt(doc) {
    const i = this.attempts.findIndex((a) => id(a) === id(doc));
    if (i >= 0) this.attempts[i] = doc;
    else this.attempts.push(doc);
    this.dirty = true;
    return doc;
  }

  /** Aviso dentro do app, para um jogador. Idempotente por `key`. */
  notify(player, key, msg) {
    if (!player.notices.some((n) => n.id === key)) {
      player.notices.push({ id: key, kind: msg.kind, title: msg.title, text: msg.text, at: this.now });
      if (player.notices.length > MAX_NOTICES) player.notices = player.notices.slice(-MAX_NOTICES);
    }
  }

  /**
   * Única porta de saída para o WhatsApp: a mesma mensagem para a sala inteira.
   * Fantasmas também recebem, senão o silêncio deles contaria quem morreu.
   */
  broadcast(kind, key) {
    for (const player of this.players) {
      if (player.status === PLAYER_STATUS.ELIMINATED_WO && kind !== 'FINISHED') continue;
      const wave = `${id(this.room)}:${key}`;
      this.messages.push({ player, kind, wave, dedupeKey: `${wave}:${id(player)}` });
    }
  }

  log(type, key, text) {
    this.events.push({ roomId: this.room._id, type, text, at: this.now, dedupeKey: `${id(this.room)}:${key}` });
  }

  /**
   * As transições das tentativas já foram gravadas (com settled=false). Aqui vão
   * os efeitos e, só no fim, o settled=true. Se o processo cair antes disso, o
   * próximo tick reaplica os efeitos, que são todos idempotentes.
   */
  async flush(messenger) {
    const touched = this.players.filter((p) => p.isModified());
    const roomChanged = this.room.isModified();
    const changed =
      this.dirty || touched.length > 0 || roomChanged || this.events.length > 0 || this.messages.length > 0;
    if (!changed) return false;

    // Quem morreu é gravado antes de quem herda.
    const dead = touched.filter((p) => p.status !== PLAYER_STATUS.ALIVE);
    const living = touched.filter((p) => p.status === PLAYER_STATUS.ALIVE);
    await saveAll(dead);
    await saveAll(living);

    if (this.events.length) await GameEvent.insertMany(this.events, { ordered: false }).catch(ignoreDuplicates);
    if (this.messages.length) await messenger.enqueue(this.room, this.messages, this.now);
    if (roomChanged) await this.room.save();
    if (this.applied.size) {
      await EliminationAttempt.bulkWrite(
        [...this.applied].map((a) => ({
          updateOne: { filter: { _id: a._id, state: a.state }, update: { $set: { settled: true } } },
        })),
      );
    }
    return true;
  }
}

export { id, ignoreDuplicates };
