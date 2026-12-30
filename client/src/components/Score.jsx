import { Shuffle, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { pointsLabel, useGameContext } from '../lib/format.js';
import { Button, cx } from './ui.jsx';

const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/** A conta inteira, linha por linha: de onde veio cada ponto. */
export function Score() {
  const { me, waiting } = useGameContext().state;
  const { missions, missionPoints, micros, caught, spent } = me.score;
  const lines = [
    [`Missões confirmadas: ${missions}`, missionPoints],
    [`Missões secundárias: ${micros}`, micros],
    caught > 0 && [`Rodadas em que te pegaram: ${caught}`, -caught],
    spent > 0 && ['Pontos que você gastou', -spent],
  ].filter(Boolean);
  return (
    <>
      <dl className="divide-y divide-line">
        {[...lines, ['Total', me.points]].map(([label, value]) => (
          <div key={label} className={cx('flex items-center justify-between gap-4 py-2.5', label === 'Total' && 'font-semibold')}>
            <dt>{label}</dt>
            <dd className={cx('tnum font-semibold', value < 0 ? 'text-red' : value > 0 ? 'text-cyan' : 'text-muted')}>{label === 'Total' ? pointsLabel(value) : signed(value)}</dd>
          </div>
        ))}
      </dl>
      {waiting?.length > 0 && (
        <p className="mt-3 rounded-xl bg-amber/15 px-4 py-3 text-sm text-amber">
          {waiting.length === 1 ? 'Mais 1 missão espera' : `Mais ${waiting.length} missões esperam`} a resposta da pessoa. Os pontos entram assim que ela aceitar ou o prazo dela acabar.
        </p>
      )}
      <p className="mt-3 text-sm text-muted">
        A 1ª missão de cada rodada vale 4 pontos, a 2ª vale 3 e as outras valem 2. Missão secundária vale 1.
      </p>
    </>
  );
}

/** Trocar pontos por ajuda. Fica guardado, porque quem gasta corre mais risco. */
export function Shop({ onTip }) {
  const { state, run, flash } = useGameContext();
  const [busy, setBusy] = useState(false);
  const { points, rewardCost } = state.me;
  const buy = async (reward, then) => {
    setBusy(true);
    const result = await run('/reward', { reward });
    setBusy(false);
    if (result) then(result);
  };
  return (
    <>
      <p className="mb-4 text-sm text-muted">Cuidado: no fim da rodada sai quem tem menos pontos, e gastar diminui os seus.</p>
      <div className="space-y-3">
        <Button variant="quiet" onClick={() => buy('TIP', onTip)} disabled={busy || points < rewardCost.TIP}>
          <ShieldAlert className="size-4" aria-hidden /> Dica do que evitar ({rewardCost.TIP} pontos)
        </Button>
        <Button variant="quiet" onClick={() => buy('SWAP', () => flash({ id: Date.now(), title: 'Você ganhou 1 Trocar Missão.' }))} disabled={busy || points < rewardCost.SWAP}>
          <Shuffle className="size-4" aria-hidden /> Mais 1 troca de missão ({rewardCost.SWAP} pontos)
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted">A dica fala do tipo de missão que alguém tem contra você agora.</p>
    </>
  );
}
