/**
 * Contas de tempo da partida. Tudo puro: recebe datas, devolve datas.
 */
import { HOUR, MIN, PHASE, PHASE_CUTS, RULES } from './constants.js';

const formatters = new Map();
function formatter(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(
      timeZone,
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      }),
    );
  }
  return formatters.get(timeZone);
}

/** Milissegundos decorridos desde a meia-noite local. */
function msOfDay(date, timeZone) {
  const p = Object.fromEntries(formatter(timeZone).formatToParts(date).map((x) => [x.type, x.value]));
  return (
    Number(p.hour) * HOUR + Number(p.minute) * MIN + Number(p.second) * 1000 + date.getMilliseconds()
  );
}

const DAY = 24 * HOUR;
const mod = (n, m) => ((n % m) + m) % m;

const hasSleep = (settings) =>
  Boolean(settings.sleepWindowEnabled) && settings.sleepStartHour !== settings.sleepEndHour;

export function isSleeping(date, settings, timeZone) {
  if (!hasSleep(settings)) return false;
  const start = settings.sleepStartHour * HOUR;
  const length = mod(settings.sleepEndHour * HOUR - start, DAY);
  return mod(msOfDay(date, timeZone) - start, DAY) < length;
}

/**
 * Soma `ms` de tempo acordado a `from`, pulando a janela de soneca. É assim que
 * a soneca "pausa" os prazos: o resultado já é a data final e pode ir para o
 * banco sem depender de nenhum contador em memória.
 */
export function addAwakeTime(from, ms, settings, timeZone) {
  if (!hasSleep(settings)) return new Date(from.getTime() + ms);
  const start = settings.sleepStartHour * HOUR;
  const sleepLength = mod(settings.sleepEndHour * HOUR - start, DAY);
  let cursor = from.getTime();
  let remaining = ms;
  for (;;) {
    const sinceStart = mod(msOfDay(new Date(cursor), timeZone) - start, DAY);
    if (sinceStart < sleepLength) {
      cursor += sleepLength - sinceStart;
      continue;
    }
    const untilSleep = DAY - sinceStart;
    if (remaining < untilSleep) return new Date(cursor + remaining);
    remaining -= untilSleep;
    cursor += untilSleep;
  }
}

/** Marcos da partida, calculados uma vez no início e gravados na sala. */
export function buildSchedule(startedAt, endsAt) {
  const start = startedAt.getTime();
  const end = endsAt.getTime();
  const duration = end - start;
  const suddenDeath = start + duration * PHASE_CUTS.SUDDEN_DEATH;
  return {
    startedAt,
    accelerationAt: new Date(start + duration * PHASE_CUTS.ACCELERATION),
    suddenDeathAt: new Date(suddenDeath),
    // Em partidas curtas, 30 min seria metade do jogo: o desempate nunca começa
    // antes da Morte Súbita.
    tiebreakAt: new Date(Math.max(end - RULES.TIEBREAK_BEFORE_END_MS, suddenDeath)),
    votingEndsAt: new Date(end - RULES.VOTING_CLOSES_BEFORE_END_MS),
    endsAt,
  };
}

/** Fim sugerido para uma sala nova: 32 h à frente, arredondado para a hora cheia. */
export const defaultEnd = (now) => new Date(Math.ceil((now.getTime() + RULES.DEFAULT_DURATION_MS) / HOUR) * HOUR);

export function phaseAt(now, room) {
  if (now >= room.suddenDeathAt) return PHASE.SUDDEN_DEATH;
  if (now >= room.accelerationAt) return PHASE.ACCELERATION;
  return PHASE.WARMUP;
}
