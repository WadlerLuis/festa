import { Crosshair, Drama, HeartPulse } from 'lucide-react';
import { useState } from 'react';
import { DeliveryAlert } from '../components/Delivery.jsx';
import { PodiumShare } from '../components/PodiumShare.jsx';
import { Badge, Button, Card, Sheet, cx } from '../components/ui.jsx';
import { ROLES, dayAndTime, pointsLabel, useGameContext } from '../lib/format.js';

const BADGE_ICON = { HUNTER: Crosshair, LUCKY: HeartPulse, CAMOUFLAGE: Drama };
const OUTCOME = {
  OATH: ['Juramento', 'amber'],
  CONCEDED: ['Acusação confirmada', 'red'],
  RETREATED: ['Caçador recuou', 'cyan'],
  VOIDED: ['Caso arquivado', 'muted'],
};
const WIN = {
  LAST_STANDING: 'foi a última pessoa a sobrar',
  POINTS: 'terminou com mais pontos',
  TIEBREAK_VOTE: 'empatou em 1º lugar e venceu no desempate',
};
const HEIGHT = { 1: 'h-32', 2: 'h-22', 3: 'h-16' };

function Podium({ ranking }) {
  // 2º, 1º, 3º: a ordem de um pódio de verdade.
  const places = [ranking[1], ranking[0], ranking[2]].filter(Boolean);
  return (
    <ol className="flex items-end gap-2">
      {places.map((p) => (
        <li key={p.id} className="min-w-0 flex-1 text-center">
          <p className={cx('mb-2 truncate font-semibold', p.placement === 1 && 'text-amber')}>{p.name}</p>
          <div className={cx('grid place-items-center rounded-t-xl', HEIGHT[p.placement], p.placement === 1 ? 'bg-amber text-ink' : 'bg-raised')}>
            <span className="display text-5xl">{p.placement}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

function People({ list }) {
  return (
    <ol className="divide-y divide-line">
      {list.map((p) => (
        <li key={p.id} className="flex items-center gap-3 py-2.5">
          {p.placement && <span className="display tnum w-7 shrink-0 text-2xl text-muted">{p.placement}</span>}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{p.name}</span>
            <span className="block text-sm text-muted">{p.left ? 'Saiu por W.O.' : `Último papel: ${ROLES[p.role].name}`}</span>
          </span>
          <span className="tnum shrink-0 text-right text-sm text-muted">
            <span className="block">{pointsLabel(p.points)}</span>
            <span className="block">{p.kills === 1 ? '1 missão' : `${p.kills} missões`}</span>
            {p.micros > 0 && <span className="block">{p.micros === 1 ? '1 secundária' : `${p.micros} secundárias`}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function TimelineEntry({ e }) {
  if (e.type === 'MISSION') {
    return (
      <>
        <p>
          <strong>{e.hunterName}</strong> pegou <strong>{e.victimName}</strong> <span className="text-cyan">+{e.points}</span>
        </p>
        <p className="text-sm text-muted">{e.missionText}</p>
        {e.disputed && (
          <Badge tone="amber" className="mt-1.5">
            Contestada
          </Badge>
        )}
      </>
    );
  }
  if (e.type === 'ROUND') {
    return (
      <p>
        Fim da rodada {e.round}:{' '}
        {e.loserName ? (
          <>
            <strong className="text-red">{e.loserName}</strong> {e.out ? 'saiu do jogo' : 'perdeu uma vida'}
          </>
        ) : (
          'ninguém saiu'
        )}
      </p>
    );
  }
  return (
    <p>
      <strong className="text-red">{e.victimName}</strong> {e.type === 'WO' ? 'saiu por W.O.' : 'chegou até o fim, mas não venceu'}
    </p>
  );
}

export default function Dossier() {
  const { state, forget } = useGameContext();
  const [leaving, setLeaving] = useState(false);
  const d = state.dossier;
  return (
    <main className="page space-y-5">
      <header className="pt-4 text-center">
        <p className="text-muted">Dossiê Final da sala {state.room.code}</p>
        <h1 className="display mt-2 text-7xl break-words text-amber">{d.winnerName}</h1>
        <p className="mt-2 text-lg">{WIN[d.winReason]}</p>
      </header>

      {d.ranking.length > 1 && (
        <div className="space-y-4">
          <Podium ranking={d.ranking} />
          <PodiumShare />
        </div>
      )}
      <DeliveryAlert />

      {d.badges.length > 0 && (
        <ul className="space-y-2">
          {d.badges.map((b) => {
            const Icon = BADGE_ICON[b.key];
            return (
              <li key={b.key} className="flex items-center gap-4 rounded-2xl bg-panel p-4">
                <Icon className="size-8 shrink-0 text-amber" strokeWidth={1.5} aria-hidden />
                <div className="min-w-0">
                  <p className="display text-2xl">{b.title}</p>
                  <p className="text-sm">
                    <strong>{b.name}</strong> <span className="text-muted">{b.reason}</span>
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Card>
        <h2 className="display mb-5 text-3xl">Linha do tempo</h2>
        <ol className="space-y-5 border-l-2 border-line pl-5">
          {d.timeline.map((e, i) => (
            <li key={i} className="relative">
              <span className={cx('absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full', e.type === 'MISSION' || (e.type === 'ROUND' && !e.loserName) ? 'bg-muted' : 'bg-red')} aria-hidden />
              <time className="tnum text-sm text-muted" dateTime={e.at}>
                {dayAndTime(e.at)}
              </time>
              <TimelineEntry e={e} />
            </li>
          ))}
        </ol>
      </Card>

      <Card>
        <h2 className="display text-3xl">Mural dos Juramentos</h2>
        <p className="mb-5 text-sm text-muted">Todas as contestações, com as provas escritas.</p>
        {d.wall.length ? (
          <ol className="space-y-4">
            {d.wall.map((w, i) => {
              const [label, tone] = OUTCOME[w.outcome];
              return (
                <li key={i} className={cx('rounded-xl bg-raised p-4', w.outcome === 'OATH' && 'ring-1 ring-amber/50')}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <Badge tone={tone}>{label}</Badge>
                    <time className="tnum text-sm text-muted" dateTime={w.at}>
                      {dayAndTime(w.at)}
                    </time>
                  </div>
                  <p>
                    <strong>{w.hunterName}</strong> acusou <strong>{w.victimName}</strong>
                  </p>
                  <p className="text-sm text-muted">{w.missionText}</p>
                  {w.hunterProofText && <blockquote className="mt-3 border-l-2 border-line pl-3 break-words">“{w.hunterProofText}”</blockquote>}
                  {w.outcome === 'OATH' && <p className="mt-3 text-sm text-amber">{w.victimName} jurou que não aconteceu.</p>}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-muted">Ninguém contestou nada. Que festa honesta.</p>
        )}
      </Card>

      <Card>
        <h2 className="display text-3xl">Ranking dos ganhadores</h2>
        <p className="mb-3 text-sm text-muted">Os últimos sobreviventes. Os pontos já descontam o que cada um gastou.</p>
        <People list={d.ranking} />
      </Card>

      {d.ghosts.length > 0 && (
        <Card>
          <h2 className="display text-3xl">Fantasmas</h2>
          <p className="mb-3 text-sm text-muted">Fora do ranking, mas fizeram a festa tremer.</p>
          <People list={d.ghosts} />
        </Card>
      )}

      <Button onClick={() => setLeaving(true)}>Nova partida</Button>
      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Fechar o dossiê?">
        <p className="mb-5 text-muted">Você volta para a tela inicial. Para rever este dossiê, entre na sala {state.room.code} com o mesmo WhatsApp.</p>
        <Button onClick={forget}>Ir para a tela inicial</Button>
      </Sheet>
    </main>
  );
}
