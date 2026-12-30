import { CircleCheck, CircleX } from 'lucide-react';
import { useState } from 'react';
import { store } from '../lib/api.js';
import { ROLES, countdown, useGameContext, useNow } from '../lib/format.js';
import { RoleIcon } from './Roles.jsx';
import { Button, Card, cx } from './ui.jsx';

const SEEN = 'role-seen';

function NextChange({ at }) {
  const now = useNow();
  return (
    <p className="tnum mt-4 text-sm text-muted">
      {at ? `Os papéis mudam em ${countdown(at, now)}. Poder não usado se perde.` : 'Este é o seu papel até o fim do jogo.'}
    </p>
  );
}

/**
 * O poder da pessoa, com o botão de usar. Verde: ainda dá para usar. Vermelho: já
 * foi. A cor nunca vem sozinha, sempre com o texto.
 */
export function RolePower() {
  const { state, run, flash } = useGameContext();
  const [choosing, setChoosing] = useState(false);
  const [clue, setClue] = useState(null);
  const { me, room } = state;
  const { power, text, how, charges } = ROLES[me.role];
  const left = me.abilityCharges;
  const Icon = left ? CircleCheck : CircleX;
  const status = !left ? 'Já usado' : charges > 1 ? `Disponível: ${left} de ${charges}` : 'Disponível';

  const radar = async () => {
    const hint = await run('/ability/radar');
    if (hint) setClue(hint);
  };
  const alarm = async (p) => {
    setChoosing(false);
    if (await run('/ability/alarm', { playerId: p.id })) flash({ id: Date.now(), title: `Alarme enviado para ${p.name}.` });
  };

  if (choosing) {
    return (
      <div className="rise">
        <h3 className="font-semibold">Trocar a missão de quem?</h3>
        <p className="mt-1 mb-3 text-sm text-muted">
          A pessoa vê o mesmo aviso de quando o jogo troca missões sozinho. Se ela já virou fantasma, nada muda, e a carga é gasta do mesmo jeito.
        </p>
        <ul className="divide-y divide-line">
          {room.players
            .filter((p) => !p.isMe)
            .map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => alarm(p)} className="min-h-12 w-full truncate text-left font-medium hover:text-cyan">
                  {p.name}
                </button>
              </li>
            ))}
        </ul>
        <Button variant="outline" className="mt-4" onClick={() => setChoosing(false)}>
          Voltar
        </Button>
      </div>
    );
  }
  return (
    <>
      <div className={cx('rounded-xl p-4 ring-1', left ? 'bg-green/10 ring-green/50' : 'bg-red/10 ring-red/50')}>
        <p className={cx('flex items-center gap-2 font-semibold', left ? 'text-green' : 'text-red')}>
          <Icon className="size-5 shrink-0" aria-hidden /> {status}
        </p>
        <h3 className={cx('mt-2 font-semibold', !left && 'text-muted line-through')}>Seu poder: {power}</h3>
        <p className="mt-1 text-sm text-muted">{text}</p>
        <p className="mt-2 text-sm font-medium">{left ? how : 'Você já gastou este poder. Um novo só vem se os papéis mudarem.'}</p>
        {me.role === 'DETECTIVE' && left > 0 && (
          <Button variant="green" className="mt-4" onClick={radar}>
            Usar Radar
          </Button>
        )}
        {me.role === 'SABOTEUR' && left > 0 && (
          <Button variant="green" className="mt-4" onClick={() => setChoosing(true)}>
            Usar Alarme
          </Button>
        )}
      </div>
      {clue && (
        <p className="rise mt-4 rounded-xl bg-raised p-4 text-lg" role="status">
          {clue.text}
          <span className="mt-1 block text-sm text-muted">Fica guardada em Suas pistas.</span>
        </p>
      )}
      <NextChange at={room.nextRolesAt} />
    </>
  );
}

/** Só aparece quando o papel acabou de mudar, até a pessoa confirmar que viu. */
export function NewRole() {
  const { me, room } = useGameContext().state;
  const [seen, setSeen] = useState(() => store.get(SEEN));
  if (me.roleSince === room.startedAt || me.roleSince === seen) return null;
  const role = ROLES[me.role];
  const markSeen = () => {
    store.set(SEEN, me.roleSince);
    setSeen(me.roleSince);
  };
  return (
    <Card className="ring-2 ring-amber">
      <div className="flex items-center gap-4">
        <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-amber text-ink">
          <RoleIcon role={me.role} className="size-8" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">Os papéis mudaram! Agora você é</p>
          <h2 className="display text-4xl text-amber">{role.name}</h2>
        </div>
      </div>
      <p className="mt-3 text-sm">
        <strong>{role.power}:</strong> {role.text}
      </p>
      <Button variant="amber" className="mt-4" onClick={markSeen}>
        Entendi
      </Button>
    </Card>
  );
}
