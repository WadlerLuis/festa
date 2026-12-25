import { inject } from 'vitest';
import { connectDb, disconnectDb, seedMissions } from '../src/db.js';
import { GameEngine } from '../src/engine/GameEngine.js';
import { seededRng } from '../src/engine/random.js';
import { loadSnapshot, projectFor } from '../src/engine/view.js';
import { EliminationAttempt, Player, Room, WhatsappMessage } from '../src/models/index.js';
import { WhatsappService } from '../src/services/whatsapp.js';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
// Meio-dia em Cuiabá (UTC-4), longe da soneca padrão (2h às 8h).
export const NOON = new Date('2026-12-24T16:00:00Z');

export function fakeClock(start = NOON) {
  let now = start.getTime();
  const clock = () => new Date(now);
  clock.advance = (ms) => {
    now += ms;
  };
  clock.set = (date) => {
    now = new Date(date).getTime();
  };
  return clock;
}

const silent = { info() {}, warn() {}, error() {} };

export async function createWorld(dbName, seed = 7) {
  await connectDb(inject('mongoUri'), dbName);
  await seedMissions();
  const clock = fakeClock();
  const makeEngine = async () => {
    const messenger = new WhatsappService({ mock: true, appBaseUrl: 'https://festa.test', clock, log: silent });
    const engine = new GameEngine({ messenger, clock, rng: seededRng(seed) });
    await engine.loadMissions();
    return engine;
  };
  const world = { clock, engine: await makeEngine(), close: disconnectDb, seq: 0 };
  /** Simula a queda do container: nada em memória sobrevive. */
  world.restart = async () => {
    world.engine = await makeEngine();
  };
  return world;
}

/**
 * Cria e inicia uma partida. Devolve os jogadores na ordem do círculo:
 * p[0] caça p[1], p[1] caça p[2]… Todos viram Detetive, salvo os de `roles`.
 */
export async function startGame(world, count, { settings = {}, roles = {} } = {}) {
  const { engine, clock } = world;
  world.seq += 1;
  const phone = (i) => `659${String(world.seq * 1000 + i).padStart(8, '0')}`;
  const { player: host, room } = await engine.createRoom({ realName: 'Jogador 0', whatsapp: phone(0) });
  for (let i = 1; i < count; i += 1) await engine.joinRoom(room.code, { realName: `Jogador ${i}`, whatsapp: phone(i) });
  const { hours = 32, ...rest } = settings;
  await engine.updateSettings(host._id, { sleepWindowEnabled: false, endsAt: new Date(clock().getTime() + hours * HOUR), ...rest });
  await engine.start(host._id);

  const p = await circleOrder(room._id);
  await Player.updateMany({ roomId: room._id }, { $set: { role: 'DETECTIVE', abilityCharges: 1, swapCharges: 0, onboardedAt: clock() } });
  for (const [i, [role, abilityCharges]] of Object.entries(roles)) {
    await Player.updateOne({ _id: p[i]._id }, { $set: { role, abilityCharges } });
  }
  return { roomId: room._id, hostId: host._id, p: p.map((x) => x._id), names: p.map((x) => x.realName) };
}

/** Os vivos na ordem do círculo: cada um caça o seguinte. Muda a cada rodada. */
export async function circleOrder(roomId) {
  const alive = await Player.find({ roomId, status: 'ALIVE' }).sort({ _id: 1 }).lean();
  const byId = new Map(alive.map((p) => [String(p._id), p]));
  const p = [alive[0]];
  while (p.length < alive.length) p.push(byId.get(String(p.at(-1).targetId)));
  return p;
}

export const player = (id) => Player.findById(id).lean();
export const room = (id) => Room.findById(id).lean();
export const attemptBy = (hunterId) => EliminationAttempt.findOne({ hunterId }).sort({ _id: -1 }).lean();
export const viewOf = async (world, roomId, playerId) =>
  projectFor(await loadSnapshot(roomId, world.clock()), playerId, { appName: 'Teste' });
export const messagesTo = (playerId, kind) => WhatsappMessage.find({ playerId, ...(kind && { kind }) }).lean();
export const noticesTo = async (playerId, kind) => (await player(playerId)).notices.filter((n) => n.kind === kind);

/** Caçador clica em "Cumpri a Missão!" e o delay inteiro passa. */
export async function strike(world, roomId, hunterId) {
  await world.engine.claimKill(hunterId);
  world.clock.advance(11 * MIN);
  await world.engine.tick(roomId);
}

/** Deixa o relógio da rodada zerar e espera as respostas que ficaram em aberto. */
export async function endRound(world, roomId) {
  const { round, roundEndsAt } = await Room.findById(roomId).lean();
  if (roundEndsAt > world.clock()) world.clock.set(roundEndsAt);
  for (let i = 0; i < 10; i += 1) {
    await world.engine.tick(roomId);
    const r = await Room.findById(roomId).lean();
    if (r.round !== round || r.status === 'FINISHED') return r;
    world.clock.advance(5 * MIN);
  }
  throw new Error('a rodada não fechou');
}

/** `hunterId` cumpre a missão e a vítima aceita. */
export async function fulfil(world, roomId, hunterId) {
  // Numa partida longa os papéis mudam: um escudo sorteado atrapalharia o teste.
  await Player.updateMany({ roomId, role: 'MEDIC' }, { $set: { abilityCharges: 0 } });
  await strike(world, roomId, hunterId);
  await world.engine.respond((await attemptBy(hunterId)).victimId, 'ACCEPT');
}

/** `hunterId` pega o alvo, que perde 1 ponto e sai no fim da rodada. */
export async function knockOut(world, roomId, hunterId) {
  const { targetId } = await Player.findById(hunterId).lean();
  await Player.updateOne({ _id: targetId }, { $inc: { pointsSpent: 20 } });
  await fulfil(world, roomId, hunterId);
  await endRound(world, roomId);
  return targetId;
}

export const sameId = (a, b) => String(a) === String(b);

/** O círculo dos vivos precisa ser um ciclo único e fechado. */
export async function circleOfAlive(roomId) {
  const alive = await Player.find({ roomId, status: 'ALIVE' }).lean();
  const byId = new Map(alive.map((x) => [String(x._id), x]));
  const visited = new Set();
  let cur = alive[0];
  while (cur && !visited.has(String(cur._id))) {
    visited.add(String(cur._id));
    cur = byId.get(String(cur.targetId));
  }
  return { aliveCount: alive.length, closed: Boolean(cur) && sameId(cur._id, alive[0]._id) && visited.size === alive.length };
}
