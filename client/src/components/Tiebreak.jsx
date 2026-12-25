import { Check } from 'lucide-react';
import { countdown, useGameContext, useNow } from '../lib/format.js';
import { Card, cx } from './ui.jsx';

export function Tiebreak() {
  const { state, run } = useGameContext();
  const now = useNow();
  const t = state.tiebreak;
  if (!t) return null;
  return (
    <Card className="border border-red/40">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="display text-3xl">Desempate</h2>
        <span className="display tnum text-2xl text-red">{countdown(t.votingEndsAt, now)}</span>
      </div>
      <p className="mt-2 mb-4 text-sm text-muted">
        As rodadas continuam. Se sobrar mais de um vivo quando este relógio zerar, vence quem tiver mais votos.
        {t.votesCast > 0 && ` Já votaram: ${t.votesCast}.`}
      </p>
      <ul className="space-y-2">
        {t.candidates.map((c) => {
          const mine = c.id === t.myVote;
          return (
            <li key={c.id}>
              <button
                type="button"
                disabled={c.isMe || !t.canVote}
                aria-pressed={mine}
                onClick={() => run('/vote', { playerId: c.id })}
                className={cx(
                  'flex min-h-12 w-full items-center justify-between rounded-xl border px-4 text-left font-medium',
                  mine ? 'border-cyan bg-cyan/10 text-cyan' : 'border-line enabled:hover:bg-raised',
                  c.isMe && 'text-muted',
                )}
              >
                <span className="truncate">
                  {c.name}
                  {c.isMe && ' (você)'}
                </span>
                {mine && <Check className="size-5 shrink-0" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
