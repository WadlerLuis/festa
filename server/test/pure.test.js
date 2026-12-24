import { describe, expect, it } from 'vitest';
import { ATTEMPT as S, EVENT as E, OPEN_STATES, canTransition, isOpen, nextState } from '../src/engine/attemptMachine.js';
import { normalizeName, normalizeWhatsapp } from '../src/engine/normalize.js';
import { seededRng } from '../src/engine/random.js';
import { buildCircle, dealRoles } from '../src/engine/setup.js';
import { addAwakeTime, buildSchedule, defaultEnd, isSleeping, phaseAt } from '../src/engine/time.js';
import { missionsSeed } from '../src/data/missionsSeed.js';

const TZ = 'America/Cuiaba';
const HOUR = 3_600_000;
const MIN = 60_000;
/** Data a partir da hora local de Cuiabá (UTC-4). */
const local = (s) => new Date(`${s}-04:00`);

describe('máquina de estados da tentativa', () => {
  const allowed = [
    [S.PENDING_DELAY, E.TRIGGER, S.AWAITING_VICTIM_RESPONSE],
    [S.PENDING_DELAY, E.TRIGGER_SHIELDED, S.BLOCKED_BY_SHIELD],
    [S.PENDING_DELAY, E.VOID, S.VOIDED],
    [S.AWAITING_VICTIM_RESPONSE, E.VICTIM_ACCEPT, S.CONFIRMED],
    [S.AWAITING_VICTIM_RESPONSE, E.VICTIM_TIMEOUT, S.CONFIRMED],
    [S.AWAITING_VICTIM_RESPONSE, E.VICTIM_CONTEST, S.DISPUTE_AWAITING_HUNTER_PROOF],
    [S.AWAITING_VICTIM_RESPONSE, E.VOID, S.VOIDED],
    [S.DISPUTE_AWAITING_HUNTER_PROOF, E.HUNTER_PROOF, S.DISPUTE_AWAITING_VICTIM_VERDICT],
    [S.DISPUTE_AWAITING_HUNTER_PROOF, E.HUNTER_RETREAT, S.CANCELLED_BY_HUNTER],
    [S.DISPUTE_AWAITING_HUNTER_PROOF, E.HUNTER_TIMEOUT, S.CANCELLED_BY_HUNTER],
    [S.DISPUTE_AWAITING_HUNTER_PROOF, E.VOID, S.VOIDED],
    [S.DISPUTE_AWAITING_VICTIM_VERDICT, E.VICTIM_CONCEDE, S.CONFIRMED],
    [S.DISPUTE_AWAITING_VICTIM_VERDICT, E.VICTIM_TIMEOUT, S.CONFIRMED],
    [S.DISPUTE_AWAITING_VICTIM_VERDICT, E.VICTIM_OATH, S.OVERTURNED_BY_OATH],
    [S.DISPUTE_AWAITING_VICTIM_VERDICT, E.VOID, S.VOIDED],
  ];

  it.each(allowed)('%s + %s → %s', (from, event, to) => expect(nextState(from, event)).toBe(to));

  it('recusa toda combinação fora da tabela', () => {
    const table = new Set(allowed.map(([from, event]) => `${from}|${event}`));
    for (const from of Object.values(S)) {
      for (const event of Object.values(E)) {
        if (table.has(`${from}|${event}`)) continue;
        expect(canTransition(from, event)).toBe(false);
        expect(() => nextState(from, event)).toThrow('não está mais disponível');
      }
    }
  });

  it('separa estados abertos de finais', () => {
    expect(OPEN_STATES).toHaveLength(4);
    expect(isOpen(S.CONFIRMED)).toBe(false);
  });
});

describe('janela de soneca', () => {
  const sleep = { sleepWindowEnabled: true, sleepStartHour: 2, sleepEndHour: 8 };

  it('usa a hora de Cuiabá', () => {
    expect(isSleeping(local('2026-12-25T01:59:59'), sleep, TZ)).toBe(false);
    expect(isSleeping(local('2026-12-25T02:00:00'), sleep, TZ)).toBe(true);
    expect(isSleeping(local('2026-12-25T07:59:59'), sleep, TZ)).toBe(true);
    expect(isSleeping(local('2026-12-25T08:00:00'), sleep, TZ)).toBe(false);
  });

  it('pausa o prazo no meio e retoma ao acordar', () => {
    expect(addAwakeTime(local('2026-12-25T01:50:00'), 30 * MIN, sleep, TZ)).toEqual(local('2026-12-25T08:20:00'));
  });

  it('prazo criado durante a soneca só começa a contar no fim dela', () => {
    expect(addAwakeTime(local('2026-12-25T04:00:00'), 30 * MIN, sleep, TZ)).toEqual(local('2026-12-25T08:30:00'));
  });

  it('não mexe em prazo que termina antes da soneca', () => {
    expect(addAwakeTime(local('2026-12-24T20:00:00'), 30 * MIN, sleep, TZ)).toEqual(local('2026-12-24T20:30:00'));
  });

  it('aceita janela que cruza a meia-noite e atravessa vários dias', () => {
    const night = { sleepWindowEnabled: true, sleepStartHour: 22, sleepEndHour: 6 };
    expect(isSleeping(local('2026-12-25T23:00:00'), night, TZ)).toBe(true);
    expect(isSleeping(local('2026-12-25T05:00:00'), night, TZ)).toBe(true);
    // 21h + 18h acordado: 1h até as 22h, 16h no dia seguinte e 1h no outro.
    expect(addAwakeTime(local('2026-12-24T21:00:00'), 18 * HOUR, night, TZ)).toEqual(local('2026-12-26T07:00:00'));
  });

  it('janela desligada ou vazia não pausa nada', () => {
    for (const s of [{ ...sleep, sleepWindowEnabled: false }, { ...sleep, sleepEndHour: 2 }]) {
      expect(isSleeping(local('2026-12-25T03:00:00'), s, TZ)).toBe(false);
      expect(addAwakeTime(local('2026-12-25T01:50:00'), 30 * MIN, s, TZ)).toEqual(local('2026-12-25T02:20:00'));
    }
  });
});

describe('fases', () => {
  it('corta em 50% e 85%', () => {
    const start = local('2026-12-24T12:00:00');
    const room = buildSchedule(start, new Date(start.getTime() + 32 * HOUR));
    const at = (h) => phaseAt(new Date(start.getTime() + h * HOUR), room);
    expect([at(0), at(15.99), at(16), at(27.19), at(27.2)]).toEqual([
      'WARMUP', 'WARMUP', 'ACCELERATION', 'ACCELERATION', 'SUDDEN_DEATH',
    ]);
    expect(room.endsAt - room.tiebreakAt).toBe(30 * MIN);
  });

  it('sugere o fim 32 h à frente, na hora cheia', () => {
    expect(defaultEnd(local('2026-12-24T12:10:00'))).toEqual(local('2026-12-25T21:00:00'));
    expect(defaultEnd(local('2026-12-24T12:00:00'))).toEqual(local('2026-12-25T20:00:00'));
  });

  it('em partida de 1h o desempate não atropela a Morte Súbita', () => {
    const room = buildSchedule(local('2026-12-24T12:00:00'), local('2026-12-24T13:00:00'));
    expect(room.tiebreakAt).toEqual(room.suddenDeathAt);
    expect(room.votingEndsAt < room.endsAt).toBe(true);
  });
});

describe('sorteios', () => {
  it.each([3, 4, 5, 17, 60])('círculo de %i jogadores é um ciclo único', (n) => {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const circle = buildCircle(seededRng(n), ids);
    let cur = ids[0];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      cur = circle.get(cur);
    }
    expect(cur).toBe(ids[0]);
    expect(seen.size).toBe(n);
  });

  it.each([3, 4, 9, 22])('papéis de %i jogadores ficam balanceados', (n) => {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const counts = Object.values(Object.groupBy([...dealRoles(seededRng(n), ids).values()], (r) => r)).map((x) => x.length);
    if (n >= 4) expect(counts).toHaveLength(4);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });

  it.each([2, 4, 5, 9, 22, 60])('na troca, ninguém entre %i jogadores repete o papel', (n) => {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const rng = seededRng(n);
    let current = dealRoles(rng, ids);
    for (let round = 0; round < 50; round += 1) {
      const next = dealRoles(rng, ids, current);
      expect(ids.filter((x) => next.get(x) === current.get(x))).toEqual([]);
      const counts = Object.values(Object.groupBy([...next.values()], (r) => r)).map((x) => x.length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      current = next;
    }
  });
});

describe('normalização', () => {
  it.each([
    ['(65) 99999-1234', '5565999991234'],
    ['+55 65 99999-1234', '5565999991234'],
    ['065999991234', '5565999991234'],
    ['6599991234', '5565999991234'], // sem o nono dígito
    ['556599991234', '5565999991234'],
    ['55 99999-1234', '5555999991234'], // DDD 55 (RS)
  ])('%s → %s', (input, expected) => expect(normalizeWhatsapp(input)).toBe(expected));

  it.each(['', '123', '(65) 3322-1234', '(05) 99999-1234', '659999912345678', null])('recusa %s', (input) => {
    expect(() => normalizeWhatsapp(input)).toThrow('celular com DDD');
  });

  it('limpa e valida nomes', () => {
    expect(normalizeName('  Tia   Conceição ')).toBe('Tia Conceição');
    expect(() => normalizeName('A')).toThrow();
  });
});

describe('seed de missões', () => {
  it('cumpre as quantidades pedidas, sem repetição', () => {
    const count = (c) => missionsSeed.filter((m) => m.category === c).length;
    expect(count('WARMUP')).toBeGreaterThanOrEqual(20);
    expect(count('ACCELERATION')).toBeGreaterThanOrEqual(15);
    expect(count('SUDDEN_DEATH')).toBeGreaterThanOrEqual(10);
    expect(count('MICRO')).toBeGreaterThanOrEqual(20);
    expect(count('HAUNTING')).toBeGreaterThanOrEqual(10);
    expect(new Set(missionsSeed.map((m) => m.text)).size).toBe(missionsSeed.length);
    expect(missionsSeed.filter((m) => m.category === 'MICRO').every((m) => m.text.includes('{NOME}'))).toBe(true);
  });
});
