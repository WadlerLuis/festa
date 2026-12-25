import { AlarmClock, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react';
import { countdown, exitLabel, pointsLabel, useGameContext, useNow } from '../lib/format.js';
import { Card, cx } from './ui.jsx';

/** Situação da pessoa na rodada: uma frase curta e o que ela significa. */
function situation({ round, me, room, hunting }) {
  const exit = exitLabel(room.settings.lives);
  if (round.safe) {
    return { tone: 'text-cyan', Icon: ShieldCheck, title: 'Você está protegido', text: `Você cumpriu a missão. Nesta rodada, você não ${exit}, nem se te pegarem.` };
  }
  if (hunting) {
    return { tone: 'text-amber', Icon: ShieldAlert, title: 'Proteção a caminho', text: 'Você marcou a missão. A proteção vale assim que ela for confirmada.' };
  }
  if (round.lowest) {
    return { tone: 'text-red', Icon: TriangleAlert, title: 'Você está na zona de risco', text: `Ninguém sem proteção tem menos pontos que você. Se o tempo acabar assim, você pode ser quem ${exit}.` };
  }
  return { tone: 'text-amber', Icon: ShieldAlert, title: 'Você ainda não está protegido', text: `Cumpra a sua missão. No fim da rodada, 1 pessoa ${exit}: quem tiver menos pontos entre os que não cumpriram.` };
}

/** O que está valendo agora. Fica no topo da aba Missão durante o jogo inteiro. */
export function RoundCard() {
  const { state } = useGameContext();
  const now = useNow();
  const { round, me, room } = state;
  const { tone, Icon, title, text } = situation(state);
  const over = round.over || (round.endsAt && Date.parse(round.endsAt) <= now);
  return (
    <Card className={cx(round.lowest && !state.hunting && !over && 'ring-2 ring-red')}>
      <div className="flex items-end justify-between gap-3">
        <h2 className="display text-4xl">Rodada {round.number}</h2>
        {round.endsAt && !over && (
          <span className="display tnum text-4xl text-amber" role="timer" aria-label="Tempo que falta para acabar a rodada">
            {countdown(round.endsAt, now)}
          </span>
        )}
      </div>
      <p className="mt-1 flex items-start gap-2 text-sm text-muted">
        <AlarmClock className="mt-0.5 size-4 shrink-0" aria-hidden />
        {over && 'Tempo esgotado. Estamos esperando as últimas respostas.'}
        {!over && (round.endsAt ? 'Alguém já cumpriu uma missão, e o relógio está correndo.' : 'Sem pressa: o relógio só começa quando alguém cumprir a primeira missão.')}
      </p>
      <div className="mt-4 flex gap-3 border-t border-line pt-4">
        <Icon className={cx('mt-0.5 size-6 shrink-0', tone)} aria-hidden />
        <div>
          <p className={cx('font-semibold', tone)}>{title}</p>
          <p className="mt-0.5 text-sm text-muted">{text}</p>
          <p className="mt-2 text-sm font-medium">
            Você tem {pointsLabel(me.points)}
            {room.settings.lives > 1 && ` e ${me.livesLeft === 1 ? 'só 1 vida' : `${me.livesLeft} vidas`}`}.
          </p>
        </div>
      </div>
    </Card>
  );
}
