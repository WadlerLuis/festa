/**
 * Máquina de estados da tentativa de eliminação.
 *
 * Função pura: (estado, evento) -> próximo estado. Nenhum outro módulo pode
 * escrever `attempt.state` sem passar por `nextState`.
 */
import { GameError } from './errors.js';

export const ATTEMPT = Object.freeze({
  PENDING_DELAY: 'PENDING_DELAY',
  AWAITING_VICTIM_RESPONSE: 'AWAITING_VICTIM_RESPONSE',
  DISPUTE_AWAITING_HUNTER_PROOF: 'DISPUTE_AWAITING_HUNTER_PROOF',
  DISPUTE_AWAITING_VICTIM_VERDICT: 'DISPUTE_AWAITING_VICTIM_VERDICT',
  CONFIRMED: 'CONFIRMED',
  BLOCKED_BY_SHIELD: 'BLOCKED_BY_SHIELD',
  CANCELLED_BY_HUNTER: 'CANCELLED_BY_HUNTER',
  OVERTURNED_BY_OATH: 'OVERTURNED_BY_OATH',
  // A tentativa perdeu o sentido: quem marcou saiu por W.O., ou a vítima saiu
  // quando o caso esperava uma prova.
  VOIDED: 'VOIDED',
});

export const EVENT = Object.freeze({
  TRIGGER: 'TRIGGER',
  TRIGGER_SHIELDED: 'TRIGGER_SHIELDED',
  VICTIM_ACCEPT: 'VICTIM_ACCEPT',
  VICTIM_CONTEST: 'VICTIM_CONTEST',
  VICTIM_TIMEOUT: 'VICTIM_TIMEOUT',
  HUNTER_PROOF: 'HUNTER_PROOF',
  HUNTER_RETREAT: 'HUNTER_RETREAT',
  HUNTER_TIMEOUT: 'HUNTER_TIMEOUT',
  VICTIM_CONCEDE: 'VICTIM_CONCEDE',
  VICTIM_OATH: 'VICTIM_OATH',
  VOID: 'VOID',
});

const S = ATTEMPT;
const E = EVENT;

const TRANSITIONS = Object.freeze({
  [S.PENDING_DELAY]: {
    [E.TRIGGER]: S.AWAITING_VICTIM_RESPONSE,
    [E.TRIGGER_SHIELDED]: S.BLOCKED_BY_SHIELD,
    [E.VOID]: S.VOIDED,
  },
  [S.AWAITING_VICTIM_RESPONSE]: {
    [E.VICTIM_ACCEPT]: S.CONFIRMED,
    [E.VICTIM_TIMEOUT]: S.CONFIRMED,
    [E.VICTIM_CONTEST]: S.DISPUTE_AWAITING_HUNTER_PROOF,
    [E.VOID]: S.VOIDED,
  },
  [S.DISPUTE_AWAITING_HUNTER_PROOF]: {
    [E.HUNTER_PROOF]: S.DISPUTE_AWAITING_VICTIM_VERDICT,
    [E.HUNTER_RETREAT]: S.CANCELLED_BY_HUNTER,
    [E.HUNTER_TIMEOUT]: S.CANCELLED_BY_HUNTER,
    [E.VOID]: S.VOIDED,
  },
  [S.DISPUTE_AWAITING_VICTIM_VERDICT]: {
    [E.VICTIM_CONCEDE]: S.CONFIRMED,
    [E.VICTIM_TIMEOUT]: S.CONFIRMED,
    [E.VICTIM_OATH]: S.OVERTURNED_BY_OATH,
    [E.VOID]: S.VOIDED,
  },
  [S.CONFIRMED]: {},
  [S.BLOCKED_BY_SHIELD]: {},
  [S.CANCELLED_BY_HUNTER]: {},
  [S.OVERTURNED_BY_OATH]: {},
  [S.VOIDED]: {},
});

export const OPEN_STATES = Object.freeze(
  Object.keys(TRANSITIONS).filter((s) => Object.keys(TRANSITIONS[s]).length > 0),
);

export const isOpen = (state) => OPEN_STATES.includes(state);

/** De uma lista, a tentativa em um destes estados com o prazo mais curto. */
export const firstDue = (attempts, states, seen) =>
  attempts
    .filter((a) => states.includes(a.state) && (seen === undefined || a.missionText === seen))
    .sort((a, b) => a.deadlineAt - b.deadlineAt)[0] ?? null;

export const canTransition = (state, event) => Boolean(TRANSITIONS[state]?.[event]);

export function nextState(state, event) {
  const next = TRANSITIONS[state]?.[event];
  if (!next) {
    throw new GameError('INVALID_TRANSITION', 'Essa ação não está mais disponível.');
  }
  return next;
}
