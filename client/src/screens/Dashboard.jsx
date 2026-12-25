import { BookOpen, Check, Crosshair, Eye, EyeOff, Hourglass, Scale, ScrollText, Search, Settings, ShieldAlert, Shuffle } from 'lucide-react';
import { useState } from 'react';
import { DeliveryAlert } from '../components/Delivery.jsx';
import { PushPrompt } from '../components/Push.jsx';
import { LogPanel, RulesPanel } from '../components/Info.jsx';
import { OptionsPanel } from '../components/Options.jsx';
import { RoleCard } from '../components/RoleCard.jsx';
import { RoundCard } from '../components/RoundCard.jsx';
import { Tiebreak } from '../components/Tiebreak.jsx';
import { TopBar } from '../components/TopBar.jsx';
import { Badge, Banner, Button, Card, Sheet, cx } from '../components/ui.jsx';
import { countdown, dayAndTime, seconds, useGameContext, useNow } from '../lib/format.js';

const COOLDOWN = {
  KILL: 'Missão cumprida. Já dá para preparar a próxima, contra o mesmo alvo',
  SHIELD: 'O alvo estava protegido',
  RETREAT: 'Você recuou',
  OATH: 'A vítima usou o Juramento',
};

function TargetCard() {
  const { state, run } = useGameContext();
  const now = useNow();
  const [shown, setShown] = useState(false);
  // A missão que a pessoa está confirmando: ela pode mudar com a pergunta aberta.
  const [confirming, setConfirming] = useState(null);
  const { me, target, mission, hunting, round, room } = state;
  const [min, max] = [room.settings.eliminationDelayMinSec, room.settings.eliminationDelayMaxSec].map((s) => seconds(s));
  const cooling = me.cooldownUntil && Date.parse(me.cooldownUntil) > now;

  const claim = async () => {
    setConfirming(null);
    setShown(false);
    await run('/kill/claim', { mission: confirming });
  };

  return (
    <Card className="relative">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm text-muted">Seu alvo nesta rodada</h2>
        <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} className="-my-2 -mr-2 flex min-h-11 items-center gap-1.5 px-2 text-sm font-semibold text-cyan">
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          {shown ? 'Ocultar' : 'Mostrar'}
        </button>
      </div>

      {shown ? (
        <div className="rise">
          <p className="display text-5xl break-words">{target.name}</p>
          <p className="mt-4 text-sm text-muted">Sua missão</p>
          <p className="mt-1 text-xl leading-snug">{mission ? mission.text : 'Uma nova missão chega daqui a pouco.'}</p>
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
            Missão marcada. Aja naturalmente: a pessoa só é avisada entre {min} e {max} depois.
          </Banner>
        ) : (
          <Button onClick={() => setConfirming(mission.text)} disabled={cooling || !mission || round.over}>
            <Crosshair className="size-5" aria-hidden />
            {round.over ? 'Rodada encerrada' : cooling ? `Aguarde ${countdown(me.cooldownUntil, now)}` : 'Cumpri a Missão!'}
          </Button>
        )}
        {cooling && !hunting && !round.over && <p className="text-center text-sm text-muted">{COOLDOWN[me.cooldownReason]}.</p>}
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

      <Sheet open={Boolean(confirming)} onClose={() => setConfirming(null)} title="Aconteceu mesmo?">
        <p className="text-lg leading-snug">{confirming}</p>
        <p className="mt-3 mb-5 text-muted">
          A pessoa será avisada entre {min} e {max} depois e pode contestar. Se contestar, você vai precisar provar com um detalhe da cena.
        </p>
        <div className="space-y-3">
          <Button onClick={claim}>Sim, cumpri a missão</Button>
          <Button variant="outline" onClick={() => setConfirming(null)}>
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
  const { micro } = state;
  const [confirming, setConfirming] = useState(false);
  const done = async () => {
    setConfirming(false);
    if (await run('/micro/complete')) flash({ id: Date.now(), title: 'Você ganhou 1 ponto.' });
  };
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-sm text-muted">Micro-missão de camuflagem</h2>
        <Badge tone="cyan">+1 ponto</Badge>
      </div>
      {micro ? (
        <>
          <p className="text-lg leading-snug">{micro.text}</p>
          <div className="mt-4 flex items-center gap-4">
            <Button variant="quiet" className="flex-1" onClick={() => setConfirming(true)}>
              <Check className="size-4" aria-hidden /> Fiz isso
            </Button>
            <span className="tnum text-sm text-muted">Expira em {countdown(micro.expiresAt, now)}</span>
          </div>
        </>
      ) : (
        <p className="text-muted">A próxima chega em breve. Se deixar passar, você só perde o ponto.</p>
      )}

      {/* Se ela expirar com a pergunta aberta, a pergunta some junto. */}
      <Sheet open={confirming && Boolean(micro)} onClose={() => setConfirming(false)} title="Fez mesmo? 🥺">
        <p className="text-lg leading-snug">{micro?.text}</p>
        <p className="mt-3 mb-5 text-muted">
          Seja sincero, hein? Mentir é feio. Ninguém vai conferir, mas a sua consciência vai saber. E a sua avó também.
        </p>
        <div className="space-y-3">
          <Button onClick={done}>Fiz, de coração ❤️</Button>
          <Button variant="outline" onClick={() => setConfirming(false)}>
            Tá bom, ainda não fiz
          </Button>
        </div>
      </Sheet>
    </Card>
  );
}

function PointsCard() {
  const { state, run, flash } = useGameContext();
  const [tip, setTip] = useState(null);
  const { points, rewardCost } = state.me;
  const buyTip = async () => {
    const hint = await run('/reward', { reward: 'TIP' });
    if (hint) setTip(hint);
  };
  const buySwap = async () => {
    if (await run('/reward', { reward: 'SWAP' })) flash({ id: Date.now(), title: 'Você ganhou 1 Trocar Missão.' });
  };
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="display text-2xl">Seus pontos</h2>
        <span className={cx('display tnum text-4xl', points < 0 ? 'text-red' : 'text-cyan')}>{points}</span>
      </div>
      <p className="mt-1 text-sm text-muted">Missão cumprida vale 2. Micro-missão vale 1. Ser pego antes de cumprir a sua tira 1.</p>
      <div className="mt-4 space-y-3">
        <Button variant="quiet" onClick={buyTip} disabled={points < rewardCost.TIP}>
          <ShieldAlert className="size-4" aria-hidden /> Dica do que evitar ({rewardCost.TIP} pontos)
        </Button>
        <Button variant="quiet" onClick={buySwap} disabled={points < rewardCost.SWAP}>
          <Shuffle className="size-4" aria-hidden /> Mais 1 troca ({rewardCost.SWAP} pontos)
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted">A dica fala da missão que alguém tem contra você agora. Gastar pontos também te deixa mais perto da saída.</p>

      <Sheet open={Boolean(tip)} onClose={() => setTip(null)} title="Dica do que evitar">
        <p className="text-xl">{tip?.text}</p>
        <p className="mt-2 mb-5 text-sm text-muted">Vale até o seu caçador mudar de missão.</p>
        <Button onClick={() => setTip(null)}>Guardar dica</Button>
      </Sheet>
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
      <DeliveryAlert />
      <PushPrompt />
      {state.accused && (
        <Banner tone="amber" icon={Scale}>
          Sua contestação está em análise. O caçador precisa provar ou recuar.
        </Banner>
      )}
      {state.me.marked && (
        <Banner tone="red" icon={Crosshair}>
          Você está Marcado. Cumpra uma missão para limpar a marca.
        </Banner>
      )}
      <Tiebreak />
      <RoundCard />
      <TargetCard />
      <RoleCard />
      <MicroCard />
      <PointsCard />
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
