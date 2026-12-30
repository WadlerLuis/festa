/**
 * Projeção: transforma o estado do banco no que UM jogador pode ver.
 *
 * Tudo que chega ao navegador passa por aqui. Regras de sigilo:
 *  - a vítima recebe só como foi pega, nunca nada sobre o caçador;
 *  - a lista de nomes da sala é do lobby. Depois do sorteio, só vai para quem
 *    precisa escolher alguém (anfitrião e Sabotador), e sem dizer quem está vivo;
 *  - só fantasmas sabem quem são os outros fantasmas. O desempate mostra só quem
 *    empatou em primeiro.
 */
import { createHash } from 'node:crypto';
import { EliminationAttempt, GameEvent, MicroMission, OathLog, Player, PushDevice, Room, Vote } from '../models/index.js';
import { ATTEMPT, firstDue } from './attemptMachine.js';
import { MIN, PLAYER_STATUS, ROLE, ROOM_STATUS, RULES } from './constants.js';
import { loadDelivery } from './delivery.js';
import { buildDossier } from './dossier.js';
import { BROADCAST } from './messages.js';
import { pointsOf } from './points.js';
import { awakeBetween, isSleeping, playEndsAt, roundLength } from './time.js';

const id = (x) => (x ? String(x._id ?? x) : null);
// O id interno de um aviso diz de onde ele veio (micro-missão ou falso alarme).
const opaque = (key) => createHash('sha256').update(key).digest('base64url').slice(0, 12);
const { ALIVE, GHOST, ELIMINATED_WO } = PLAYER_STATUS;

export async function loadSnapshot(roomId, now) {
  const room = await Room.findById(roomId).lean();
  if (!room) return null;
  const finished = room.status === ROOM_STATUS.FINISHED;
  const [players, events, attempts, micros, votes, oaths, delivery, pushOn] = await Promise.all([
    Player.find({ roomId }).sort({ _id: 1 }).lean(),
    GameEvent.find({ roomId }).sort({ at: -1, _id: -1 }).limit(60).lean(),
    EliminationAttempt.find(finished ? { roomId } : { roomId, open: true }).sort({ _id: 1 }).lean(),
    MicroMission.find({ roomId, status: 'ACTIVE' }).lean(),
    room.voteCandidates?.length ? Vote.find({ roomId }).lean() : [],
    finished ? OathLog.find({ roomId }).sort({ timestamp: 1 }).lean() : [],
    room.status === ROOM_STATUS.LOBBY ? null : loadDelivery(roomId),
    PushDevice.distinct('playerId', { roomId }),
  ]);
  return {
    now,
    room,
    players,
    events,
    attempts,
    micros,
    votes,
    delivery,
    pushOn: new Set(pushOn.map(String)),
    dossier: finished ? buildDossier({ room, players, attempts, oaths }) : null,
  };
}

function screenFor(room, me, asVictim, asHunter) {
  if (room.status === ROOM_STATUS.LOBBY) return 'LOBBY';
  if (room.status === ROOM_STATUS.FINISHED) return 'DOSSIER';
  if (room.voteCandidates?.length && me.status !== ELIMINATED_WO) return 'VOTE';
  if (me.status !== ALIVE) return 'GHOST';
  if (!me.onboardedAt) return 'ONBOARDING';
  if (asVictim?.state === ATTEMPT.AWAITING_VICTIM_RESPONSE) return 'VICTIM_ALERT';
  if (asVictim?.state === ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT) return 'VICTIM_VERDICT';
  if (asHunter) return 'HUNTER_PROOF';
  return 'DASHBOARD';
}

/**
 * A rodada para um jogador. A hora do relógio só aparece depois que ele começa:
 * antes, contaria que alguém acabou de marcar uma missão.
 */
function roundFor(room, players, me, now) {
  const alive = players.filter((p) => p.status === ALIVE);
  return {
    number: room.round,
    startedAt: room.roundStartedAt,
    clockAt: room.roundClockOn ? room.roundClockAt : null,
    endsAt: room.roundClockOn ? room.roundEndsAt : null,
    over: Boolean(room.roundClockOn && room.roundEndsAt <= now),
    // Ninguém tem menos pontos: se acabasse agora, poderia ser esta pessoa.
    lowest: Boolean(room.roundClockOn) && alive.includes(me) && alive.every((p) => pointsOf(p) >= pointsOf(me)),
  };
}

/** De onde vêm os pontos, para a pessoa poder conferir a conta. */
const scoreFor = (me) => ({
  missions: me.kills,
  missionPoints: me.killPoints ?? me.kills * RULES.POINTS.KILL,
  micros: me.microDone,
  caught: me.caught ?? 0,
  spent: me.pointsSpent ?? 0,
});

/** No lobby: quantas rodadas cabem e de quanto tempo, com quem já entrou. */
function forecast(room, count, now) {
  const { settings } = room;
  const people = Math.max(count, RULES.MIN_PLAYERS);
  const rounds = (people - 1) * settings.lives;
  const awake = Math.max(0, awakeBetween(now, settings.endsAt, settings, room.timezone) - RULES.TIEBREAK_BEFORE_END_MS);
  return {
    rounds,
    clockMs: roundLength({ left: awake, losses: rounds, alive: people }),
    tight: awake / rounds < 30 * MIN,
    // A soneca para o jogo: quem começa ou termina dentro dela precisa saber antes.
    pausedNow: isSleeping(now, settings, room.timezone),
    pausedAtEnd: isSleeping(settings.endsAt, settings, room.timezone),
  };
}

/** Só o anfitrião vê a entrega do último aviso: é quem pode reenviar ou avisar no grupo. */
function deliveryFor({ wave, at, kind, body, total, sent, problems }, pushOn) {
  return {
    id: opaque(wave),
    at,
    title: BROADCAST[kind].title,
    body,
    total,
    sent,
    problems: problems.map(({ playerId, name, reason }) => ({ name, reason, push: pushOn.has(id(playerId)) })),
  };
}

export function projectFor(snapshot, playerId, { appName, whatsappMode = 'ON' }) {
  const { room, players, now, delivery, pushOn } = snapshot;
  const me = players.find((p) => id(p) === id(playerId));
  if (!me) return null;

  const active = room.status === ROOM_STATUS.ACTIVE;
  const alive = active && me.status === ALIVE;
  const isHost = id(room.hostPlayerId) === id(me);
  const voting = active && room.voteCandidates?.length > 0;
  const open = alive ? snapshot.attempts.filter((a) => a.open) : [];
  const claims = open.filter((a) => id(a.hunterId) === id(me));
  const asHunter = firstDue(claims, [ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF]);
  // PENDING_DELAY fica de fora: a vítima não pode nem desconfiar do delay. E o que
  // precisa de resposta vem antes do que só está em análise.
  const against = open.filter((a) => id(a.victimId) === id(me));
  const asVictim =
    firstDue(against, [ATTEMPT.AWAITING_VICTIM_RESPONSE, ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT]) ??
    firstDue(against, [ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF]);
  const target = (alive && players.find((p) => id(p) === id(me.targetId))) || null;
  const micro = (alive && snapshot.micros.find((m) => id(m.playerId) === id(me))) || null;
  const picksPeople = isHost || (alive && me.role === ROLE.SABOTEUR && me.abilityCharges > 0);
  const people = !active || picksPeople ? players.filter((p) => p.status !== ELIMINATED_WO || !active) : [];

  const notified = players.filter((p) => p.status !== ELIMINATED_WO);

  const view = {
    appName,
    serverNow: now,
    screen: screenFor(room, me, asVictim, asHunter),
    room: {
      code: room.code,
      status: room.status,
      phase: room.phase,
      settings: room.settings,
      startedAt: room.startedAt ?? null,
      accelerationAt: room.accelerationAt ?? null,
      suddenDeathAt: room.suddenDeathAt ?? null,
      endsAt: room.endsAt ?? null,
      // O relógio que os jogadores veem zera quando as missões param de valer.
      playEndsAt: room.endsAt ? playEndsAt(room) : null,
      closing: active && now >= playEndsAt(room),
      finalStretch: active && room.tiebreakActive,
      nextRolesAt: (alive && room.nextRolesAt) || null,
      sleeping: active && isSleeping(now, room.settings, room.timezone),
      minPlayers: RULES.MIN_PLAYERS,
      forecast: room.status === ROOM_STATUS.LOBBY ? forecast(room, players.length, now) : null,
      players: people.map((p) => ({ id: id(p), name: p.realName, isHost: id(p) === id(room.hostPlayerId), isMe: p === me })),
    },
    me: {
      id: id(me),
      name: me.realName,
      whatsapp: me.whatsapp,
      isHost,
      status: me.status,
      // Fantasma não tem mais papel nem poder.
      role: alive ? me.role : null,
      roleSince: alive ? me.roleSince : null,
      abilityCharges: alive ? me.abilityCharges : 0,
      swapCharges: me.swapCharges + (alive && me.role === ROLE.SURVIVOR ? me.abilityCharges : 0),
      livesLeft: alive ? me.livesLeft : 0,
      oathsRemaining: me.oathsRemaining,
      kills: me.kills,
      marked: Boolean(me.markedAt),
      points: pointsOf(me),
      score: scoreFor(me),
      rewardCost: RULES.REWARD_COST,
      hints: me.hints.map(({ id: hintId, kind, title, text, at }) => ({ id: hintId, kind, title, text, at })).reverse(),
    },
    notices: me.notices.map((n) => ({ id: opaque(n.id), kind: n.kind, title: n.title, text: n.text, at: n.at })),
    // Os mesmos avisos que vão por WhatsApp, iguais para todos.
    bulletins: (room.bulletins ?? []).map((b) => ({ id: `${b.kind}:${+b.at}`, title: BROADCAST[b.kind].title, text: `${BROADCAST[b.kind].text}.`, at: b.at })).reverse(),
    whatsapp: {
      mode: whatsappMode,
      missedMe: Boolean(delivery?.problems.some((p) => id(p.playerId) === id(me))),
      delivery: isHost && delivery ? deliveryFor(delivery, pushOn) : null,
    },
    // Quantas pessoas ligaram as notificações no celular. Só para o anfitrião.
    push: isHost ? { on: notified.filter((p) => pushOn.has(id(p))).length, total: notified.length } : null,
    log: snapshot.events.map((e) => ({ id: id(e), type: e.type, text: e.text, at: e.at })),
  };

  if (active) view.round = roundFor(room, players, me, now);

  if (alive) {
    view.target = target && {
      name: target.realName,
      marked: Boolean(target.markedAt),
      hintAvailable: Boolean(target.markedAt) && !target.markHintUsed,
    };
    view.mission = me.mission ? { text: me.mission.text, freeSwap: Boolean(me.mission.freeSwap) } : null;
    const nameOf = (a) => players.find((p) => id(p) === id(a.victimId))?.realName;
    // Marcadas e ainda sem resposta. O valor só aparece na confirmação: antes, ele
    // contaria se mais alguém já marcou nesta rodada.
    view.waiting = claims.map((a) => ({ id: opaque(id(a)), targetName: nameOf(a), missionText: a.missionText }));
    view.proof = asHunter && { targetName: nameOf(asHunter), missionText: asHunter.missionText, deadlineAt: asHunter.deadlineAt };
    view.accused = asVictim && {
      state: asVictim.state,
      missionText: asVictim.missionText,
      proofText: asVictim.state === ATTEMPT.DISPUTE_AWAITING_VICTIM_VERDICT ? asVictim.hunterProofText : null,
      deadlineAt: asVictim.state === ATTEMPT.DISPUTE_AWAITING_HUNTER_PROOF ? null : asVictim.deadlineAt,
    };
    view.micro = micro && { text: micro.text, expiresAt: micro.expiresAt };
  }

  if (active && me.status !== ALIVE) {
    view.ghost = {
      survivors: players.filter((p) => p.status === ALIVE).length,
      ghosts: players.filter((p) => p.status === GHOST).map((p) => ({ id: id(p), name: p.realName, isMe: p === me })),
      haunting: me.haunting ? { text: me.haunting.text } : null,
    };
  }

  if (voting && me.status !== ELIMINATED_WO) {
    const running = room.voteCandidates.map(id);
    const inIt = (p) => running.includes(id(p)) && p.status === ALIVE;
    const voters = players.filter((p) => p.status !== ELIMINATED_WO && !inIt(p)).map(id);
    view.vote = {
      endsAt: room.votingEndsAt,
      candidates: players.filter(inIt).map((p) => ({ id: id(p), name: p.realName, isMe: p === me })),
      canVote: !inIt(me),
      myVote: id(snapshot.votes.find((v) => id(v.voterId) === id(me))?.candidateId),
      votesCast: snapshot.votes.filter((v) => voters.includes(id(v.voterId))).length,
      voters: voters.length,
    };
  }

  if (snapshot.dossier) view.dossier = snapshot.dossier;
  return view;
}
