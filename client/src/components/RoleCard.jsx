import { CircleCheck, CircleX, Heart } from 'lucide-react';
import { useState } from 'react';
import { store } from '../lib/api.js';
import { ROLES, countdown, useGameContext, useNow } from '../lib/format.js';
import { RoleIcon } from './Roles.jsx';
import { Badge, Button, Card, Sheet, cx } from './ui.jsx';

const SEEN = 'role-seen';

/** Depois de uma troca, o cartão fica em destaque até a pessoa confirmar que viu. */
function useUnseenRole({ me, room }) {
  const [seen, setSeen] = useState(() => store.get(SEEN));
  const markSeen = () => {
    store.set(SEEN, me.roleSince);
    setSeen(me.roleSince);
  };
  return [me.roleSince !== room.startedAt && me.roleSince !== seen, markSeen];
}

function Lives({ total, left }) {
  return (
    <div className="mt-4 flex items-center justify-between gap-3">
      <h3 className="font-semibold">Suas vidas</h3>
      <span className="flex gap-1.5" role="img" aria-label={`${left} de ${total}`}>
        {Array.from({ length: total }, (_, i) => (
          <Heart key={i} className={cx('size-5', i < left ? 'fill-red text-red' : 'text-line')} aria-hidden />
        ))}
      </span>
    </div>
  );
}

function NextChange({ at }) {
  const now = useNow();
  return (
    <p className="tnum mt-4 border-t border-line pt-3 text-sm text-muted">
      {at ? `Os papéis mudam em ${countdown(at, now)}. Poder não usado se perde.` : 'Este é o seu papel até o fim do jogo.'}
    </p>
  );
}

/** Verde: ainda dá para usar. Vermelho: já foi. A cor nunca vem sozinha, sempre com o texto. */
function Power({ role, left, children }) {
  const { power, text, how, charges } = role;
  const Icon = left ? CircleCheck : CircleX;
  const status = !left ? 'Já usado' : charges > 1 ? `Disponível: ${left} de ${charges}` : 'Disponível';
  return (
    <div className={cx('mt-4 rounded-xl p-4 ring-1', left ? 'bg-green/10 ring-green/50' : 'bg-red/10 ring-red/50')}>
      <p className={cx('flex items-center gap-2 font-semibold', left ? 'text-green' : 'text-red')}>
        <Icon className="size-5 shrink-0" aria-hidden /> {status}
      </p>
      <h3 className={cx('mt-2 font-semibold', !left && 'text-muted line-through')}>Seu poder: {power}</h3>
      <p className="mt-1 text-sm text-muted">{text}</p>
      <p className="mt-2 text-sm font-medium">{left ? how : 'Você já gastou este poder. Um novo só vem se os papéis mudarem.'}</p>
      {children}
    </div>
  );
}

export function RoleCard() {
  const { state, run, flash } = useGameContext();
  const [choosing, setChoosing] = useState(false);
  const [clue, setClue] = useState(null);
  const [unseen, markSeen] = useUnseenRole(state);
  const { me, room } = state;
  const role = ROLES[me.role];
  const left = me.abilityCharges;

  const radar = async () => {
    const hint = await run('/ability/radar');
    if (hint) setClue(hint);
  };
  const alarm = async (p) => {
    setChoosing(false);
    if (await run('/ability/alarm', { playerId: p.id })) flash({ id: Date.now(), title: `Alarme enviado para ${p.name}.` });
  };

  return (
    <Card className={unseen ? 'ring-2 ring-amber' : ''}>
      <div className="flex items-center gap-4">
        <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-amber text-ink">
          <RoleIcon role={me.role} className="size-8" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted">{unseen ? 'Mudou! Agora você é' : 'Você é'}</p>
          <h2 className="display text-4xl text-amber">{role.name}</h2>
        </div>
        {unseen && <Badge tone="amber">Novo</Badge>}
      </div>

      {room.settings.lives > 1 && <Lives total={room.settings.lives} left={me.livesLeft} />}
      <Power role={role} left={left}>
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
      </Power>
      {unseen && (
        <Button variant="amber" className="mt-3" onClick={markSeen}>
          Entendi
        </Button>
      )}
      <NextChange at={room.nextRolesAt} />

      <Sheet open={choosing} onClose={() => setChoosing(false)} title="Trocar a missão de quem?">
        <p className="mb-3 text-sm text-muted">
          A pessoa vê no app o mesmo aviso de quando o jogo troca missões sozinho. Nada vai para o WhatsApp. Se ela já marcou a missão ou virou fantasma, nada muda, e a carga é gasta do mesmo jeito.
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
      </Sheet>
      <Sheet open={Boolean(clue)} onClose={() => setClue(null)} title="Radar">
        <p className="mb-5 text-xl">{clue?.text}</p>
        <Button onClick={() => setClue(null)}>Guardar pista</Button>
      </Sheet>
    </Card>
  );
}
