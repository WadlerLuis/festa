import { BookOpen, Check, Crosshair, Eye, EyeOff, Hourglass, Scale, ScrollText, Search, Settings, Shuffle } from 'lucide-react';
import { useState } from 'react';
import { LogPanel, RulesPanel } from '../components/Info.jsx';
import { OptionsPanel } from '../components/Options.jsx';
import { RoleCard } from '../components/RoleCard.jsx';
import { Tiebreak } from '../components/Tiebreak.jsx';
import { TopBar } from '../components/TopBar.jsx';
import { Banner, Button, Card, Pips, Sheet, cx } from '../components/ui.jsx';
import { countdown, dayAndTime, useGameContext, useNow } from '../lib/format.js';

const COOLDOWN = {
  KILL: 'Espere a poeira baixar',
  SHIELD: 'O alvo estava protegido',
  RETREAT: 'Você recuou',
  OATH: 'A vítima usou o Juramento',
};

function TargetCard() {
  const { state, run } = useGameContext();
  const now = useNow();
  const [shown, setShown] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { me, target, mission, hunting } = state;
  const cooling = me.cooldownUntil && Date.parse(me.cooldownUntil) > now;

  const claim = async () => {
    setConfirming(false);
    setShown(false);
    await run('/kill/claim');
  };

  return (
    <Card className="relative">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm text-muted">Seu alvo</h2>
        <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} className="-my-2 -mr-2 flex min-h-11 items-center gap-1.5 px-2 text-sm font-semibold text-cyan">
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          {shown ? 'Ocultar' : 'Mostrar'}
        </button>
      </div>

      {shown ? (
        <div className="rise">
          <p className="display text-5xl break-words">{target.name}</p>
          <p className="mt-4 text-sm text-muted">Sua missão</p>
          <p className="mt-1 text-xl leading-snug">{mission ? mission.text : 'Uma nova missão chega quando o cooldown acabar.'}</p>
        </div>
      ) : (
        // Tarjas de tamanho fixo: nem o comprimento do nome escapa.
        <div aria-label="Alvo e missão ocultos" role="img">
          <span className="redacted h-11 w-4/5" />
          <span className="redacted mt-6 h-5 w-full" />
          <span className="redacted mt-2 h-5 w-3/5" />
        </div>
      )}

      <div className="mt-6 space-y-3">
        {hunting ? (
          <Banner tone="cyan" icon={Hourglass}>
            Eliminação registrada. Aja naturalmente: avisamos quando houver resposta.
          </Banner>
        ) : (
          <Button onClick={() => setConfirming(true)} disabled={cooling || !mission}>
            <Crosshair className="size-5" aria-hidden />
            {cooling ? `Aguarde ${countdown(me.cooldownUntil, now)}` : 'Cumpri a Missão!'}
          </Button>
        )}
        {cooling && !hunting && <p className="text-center text-sm text-muted">{COOLDOWN[me.cooldownReason]}.</p>}
        {(me.swapCharges > 0 || mission?.freeSwap) && (
          <Button variant="quiet" onClick={() => run('/ability/swap')} disabled={Boolean(hunting) || !mission}>
            <Shuffle className="size-4" aria-hidden /> Trocar Missão ({mission?.freeSwap ? 'grátis' : me.swapCharges})
          </Button>
        )}
        {target.hintAvailable && (
          <Button variant="amber" onClick={() => run('/ability/mark-hint')}>
            <Search className="size-4" aria-hidden /> Seu alvo está Marcado: ver dica
          </Button>
        )}
      </div>

      <Sheet open={confirming} onClose={() => setConfirming(false)} title="Aconteceu mesmo?">
        <p className="mb-5 text-muted">
          A vítima será avisada daqui a alguns minutos e pode contestar. Se contestar, você vai precisar provar com um detalhe da cena.
        </p>
        <div className="space-y-3">
          <Button onClick={claim}>Sim, cumpri a missão</Button>
          <Button variant="outline" onClick={() => setConfirming(false)}>
            Ainda não
          </Button>
        </div>
      </Sheet>
    </Card>
  );
}

function MicroCard() {
  const { state, run, flash } = useGameContext();
  const now = useNow();
  const { micro, me } = state;
  const progress = me.microDone % me.microPerSwap;
  const done = async () => {
    const result = await run('/micro/complete');
    if (result?.earnedSwap) flash({ id: Date.now(), title: 'Você ganhou 1 carga de Trocar Missão.' });
  };
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-sm text-muted">Micro-missão de camuflagem</h2>
        <Pips total={me.microPerSwap} left={progress} label="para ganhar uma troca" />
      </div>
      {micro ? (
        <>
          <p className="text-lg leading-snug">{micro.text}</p>
          <div className="mt-4 flex items-center gap-4">
            <Button variant="quiet" className="flex-1" onClick={done}>
              <Check className="size-4" aria-hidden /> Fiz isso
            </Button>
            <span className="tnum text-sm text-muted">Expira em {countdown(micro.expiresAt, now)}</span>
          </div>
        </>
      ) : (
        <p className="text-muted">A próxima chega em breve. Cumpra 2 para ganhar 1 Trocar Missão.</p>
      )}
    </Card>
  );
}

function Hints() {
  const { hints } = useGameContext().state.me;
  if (!hints.length) return null;
  return (
    <Card>
      <h2 className="display mb-3 text-2xl">Suas pistas</h2>
      <ul className="space-y-3">
        {hints.map((h) => (
          <li key={h.id} className="text-sm">
            <p>{h.text}</p>
            <p className="text-muted">
              {h.title}, {dayAndTime(h.at)}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function MissionTab() {
  const { state } = useGameContext();
  return (
    <div className="space-y-4">
      {state.accused && (
        <Banner tone="amber" icon={Scale}>
          Sua contestação está em análise. O caçador precisa provar ou recuar.
        </Banner>
      )}
      {state.me.marked && (
        <Banner tone="red" icon={Crosshair}>
          Você está Marcado. Elimine alguém para limpar a marca.
        </Banner>
      )}
      <Tiebreak />
      <RoleCard />
      <TargetCard />
      <MicroCard />
      <Hints />
    </div>
  );
}

const TABS = [
  ['mission', 'Missão', Crosshair, MissionTab],
  ['log', 'Log da Sala', ScrollText, LogPanel],
  ['rules', 'Regras', BookOpen, RulesPanel],
  ['options', 'Opções', Settings, OptionsPanel],
];

export function Dashboard() {
  const [tab, setTab] = useState('mission');
  const Panel = TABS.find(([key]) => key === tab)[3];
  const select = (key) => {
    setTab(key);
    window.scrollTo({ top: 0 });
  };
  return (
    <div className="page pb-28">
      <TopBar />
      <main key={tab}>
        <Panel />
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-ink pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto flex max-w-120">
          {TABS.map(([key, label, Icon]) => (
            <li key={key} className="flex-1">
              <button
                type="button"
                onClick={() => select(key)}
                aria-current={tab === key ? 'page' : undefined}
                className={cx('flex min-h-16 w-full flex-col items-center justify-center gap-1 text-xs font-medium', tab === key ? 'text-cyan' : 'text-muted')}
              >
                <Icon className="size-5" aria-hidden />
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
