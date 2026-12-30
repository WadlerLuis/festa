import { Check, Trophy } from 'lucide-react';
import { cx } from '../components/ui.jsx';
import { countdown, useGameContext, useNow } from '../lib/format.js';

const list = new Intl.ListFormat('pt-BR', { type: 'conjunction' });

/** Tela inteira, uma pergunta só. Só abre se houver empate em primeiro lugar. */
export function VoteScreen() {
  const { state, run } = useGameContext();
  const now = useNow();
  const { candidates, canVote, myVote, votesCast, voters, endsAt } = state.vote;
  const others = candidates.filter((c) => !c.isMe).map((c) => c.name);
  const chosen = candidates.find((c) => c.id === myVote);
  return (
    <main className="page flex min-h-dvh flex-col justify-center gap-7 text-center">
      <div>
        <Trophy className="mx-auto size-14 text-amber" strokeWidth={1.5} aria-hidden />
        <h1 className="display mt-4 text-6xl text-amber">Deu empate!</h1>
        <p className="mt-4 text-lg">
          {canVote
            ? `O tempo acabou, e ${list.format(others)} terminaram em 1º lugar com os mesmos pontos.`
            : `O tempo acabou, e você empatou em 1º lugar com ${list.format(others)}.`}
        </p>
      </div>

      {canVote ? (
        <div>
          <h2 className="display text-4xl">Quem deve vencer?</h2>
          <ul className="mt-5 space-y-3">
            {candidates.map((c) => {
              const mine = c.id === myVote;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-pressed={mine}
                    onClick={() => run('/vote', { playerId: c.id })}
                    className={cx('flex min-h-18 w-full items-center justify-center gap-3 rounded-2xl border-2 px-5 text-xl font-semibold', mine ? 'border-cyan bg-cyan text-ink' : 'border-line bg-panel hover:bg-raised')}
                  >
                    {mine && <Check className="size-6 shrink-0" aria-hidden />}
                    <span className="truncate">{c.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-muted">{chosen ? `Você votou em ${chosen.name}. Dá para mudar enquanto a votação estiver aberta.` : 'Toque em um nome para votar.'}</p>
        </div>
      ) : (
        <p className="display rounded-2xl bg-panel p-6 text-3xl">Agora a festa decide. Faça sua campanha!</p>
      )}

      <p className="text-muted">
        {votesCast} de {voters} já votaram. Acaba em <strong className="tnum text-text">{countdown(endsAt, now)}</strong>, ou quando todos votarem.
      </p>
    </main>
  );
}
