import { CircleCheck, CircleX, Ghost, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { ROLES, countdown, useGameContext, useNow } from '../lib/format.js';
import { RolePower } from './RoleCard.jsx';
import { RoleIcon } from './Roles.jsx';
import { Score } from './Score.jsx';
import { Badge, Sheet, cx } from './ui.jsx';

const tile = 'flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-2 text-center';

/** Quem a pessoa é, quantos pontos tem e se ainda tem poder. Tocar abre os detalhes. */
function Hud() {
  const { me, round } = useGameContext().state;
  const [open, setOpen] = useState(null);
  const role = ROLES[me.role];
  const left = me.abilityCharges > 0;
  const Status = left ? CircleCheck : CircleX;
  return (
    <div className="mt-2 grid grid-cols-3 gap-2">
      <button type="button" onClick={() => setOpen('role')} className={cx(tile, 'bg-panel text-amber')}>
        <RoleIcon role={me.role} className="size-6" />
        <span className="w-full truncate text-xs font-semibold">
          <span className="sr-only">Você é </span>
          {role.name}
        </span>
      </button>
      <button type="button" onClick={() => setOpen('score')} className={cx(tile, 'bg-panel', round.lowest && 'ring-2 ring-red')}>
        <span className={cx('display tnum text-3xl', round.lowest || me.points < 0 ? 'text-red' : 'text-cyan')}>{me.points}</span>
        <span className="text-xs font-semibold">{Math.abs(me.points) === 1 ? 'ponto' : 'pontos'}</span>
      </button>
      <button type="button" onClick={() => setOpen('role')} className={cx(tile, 'ring-1', left ? 'bg-green/10 text-green ring-green/50' : 'bg-red/10 text-red ring-red/50')}>
        <span className="flex max-w-full items-center gap-1 text-xs font-semibold">
          <Status className="size-4 shrink-0" aria-hidden />
          {left ? 'Pode usar' : 'Já usado'}
        </span>
        <span className="w-full truncate text-xs">
          <span className="sr-only">Seu poder: </span>
          {role.power}
        </span>
      </button>

      <Sheet open={open === 'role'} onClose={() => setOpen(null)} title={`Você é ${role.name}`}>
        <RolePower />
      </Sheet>
      <Sheet open={open === 'score'} onClose={() => setOpen(null)} title="Seus pontos">
        <Score />
      </Sheet>
    </div>
  );
}

/** Fica sempre à vista: ninguém esquece que já saiu, nem conta sem querer. */
function GhostBar({ quit }) {
  return (
    <div className="mt-2 flex items-center gap-3 rounded-xl bg-text px-4 py-2.5 text-ink">
      <Ghost className="size-8 shrink-0" aria-hidden />
      <p className="leading-tight">
        <span className="display block text-2xl">{quit ? 'Você saiu do jogo' : 'Você é um fantasma'}</span>
        <span className="text-sm font-medium">{quit ? 'Não conte seu alvo para ninguém.' : 'Não vence mais, mas pode assombrar. Não conte!'}</span>
      </p>
    </div>
  );
}

export function TopBar() {
  const { state, connected } = useGameContext();
  const now = useNow();
  const { playEndsAt, closing, sleeping, finalStretch } = state.room;
  const over = closing || Date.parse(playEndsAt) <= now;
  return (
    <header className="sticky top-0 z-20 -mx-5 -mt-5 mb-4 bg-ink/95 px-5 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-3 backdrop-blur">
      <div className="flex min-h-11 items-center gap-2">
        <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 text-sm text-muted">
          {over ? (
            <strong className="text-amber">Tempo esgotado</strong>
          ) : (
            <>
              O jogo acaba em
              <strong className={cx('tnum text-lg', finalStretch ? 'text-red' : 'text-text')} role="timer" aria-label="Tempo que falta para o jogo acabar">
                {countdown(playEndsAt, now)}
              </strong>
            </>
          )}
        </p>
        {!connected ? (
          <Badge tone="amber">
            <WifiOff className="size-3" aria-hidden /> Reconectando
          </Badge>
        ) : (
          sleeping && <Badge>Soneca</Badge>
        )}
      </div>
      {state.me.status === 'ALIVE' ? <Hud /> : <GhostBar quit={state.me.status === 'ELIMINATED_WO'} />}
    </header>
  );
}
