import { BookOpen, Check, Crosshair, Eye, EyeOff, Heart, Hourglass, Lightbulb, Scale, ScrollText, Search, Settings, Shuffle, ShoppingBag, Timer } from 'lucide-react';
import { useState } from 'react';
import { DeliveryAlert } from '../components/Delivery.jsx';
import { PushPrompt } from '../components/Push.jsx';
import { LogPanel, RulesPanel } from '../components/Info.jsx';
import { OptionsPanel } from '../components/Options.jsx';
import { NewRole } from '../components/RoleCard.jsx';
import { Shop } from '../components/Score.jsx';
import { TopBar } from '../components/TopBar.jsx';
import { Badge, Banner, Button, Card, Fold, Sheet, cx } from '../components/ui.jsx';
import { PHASES, countdown, dayAndTime, exitLabel, seconds, useGameContext, useNow } from '../lib/format.js';

/** Missões já marcadas, que só dependem da resposta da outra pessoa. */
function Waiting() {
  const { waiting } = useGameContext().state;
  if (!waiting.length) return null;
  return (
    <details className="mt-4 rounded-xl bg-amber/15 px-4 text-sm text-amber">
      <summary className="flex min-h-11 items-center gap-2 font-semibold">
        <Hourglass className="size-4 shrink-0" aria-hidden />
        {waiting.length === 1 ? '1 missão esperando confirmação' : `${waiting.length} missões esperando confirmação`}
      </summary>
      <ul className="space-y-2 pb-3 text-text">
        {waiting.map((w) => (
          <li key={w.id}>
            <strong>{w.targetName}</strong>: {w.missionText}
          </li>
        ))}
      </ul>
    </details>
  );
}

function TargetCard() {
  const { state, run, flash } = useGameContext();
  const [shown, setShown] = useState(false);
  // A missão que a pessoa está confirmando: ela pode mudar com a pergunta aberta.
  const [confirming, setConfirming] = useState(null);
  const { me, target, mission, round, room } = state;
  const [min, max] = [room.settings.eliminationDelayMinSec, room.settings.eliminationDelayMaxSec].map((s) => seconds(s));
  const closed = round.over || room.closing;

  const claim = async () => {
    setConfirming(null);
    setShown(false);
    if (await run('/kill/claim', { mission: confirming })) {
      flash({ id: Date.now(), title: 'Missão marcada! Agora disfarce.', text: `A pessoa só é avisada entre ${min} e ${max} depois. Sua próxima missão já chegou.` });
    }
  };

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="display text-2xl">Sua missão</h2>
        <Badge tone="cyan">+2 a +4 pontos</Badge>
      </div>

      <div className="mt-4 flex items-start justify-between gap-3">
        <p className="text-sm text-muted">Seu alvo agora</p>
        <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} className="-my-3 -mr-2 flex min-h-11 items-center gap-1.5 px-2 text-sm font-semibold text-cyan">
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          {shown ? 'Ocultar' : 'Mostrar'}
        </button>
      </div>
      {shown ? (
        <div className="rise mt-1">
          <p className="display text-5xl break-words">{target.name}</p>
          <p className="mt-3 text-xl leading-snug">{mission ? mission.text : 'Uma nova missão chega em instantes.'}</p>
        </div>
      ) : (
        // Tarjas de tamanho fixo: nem o comprimento do nome escapa.
        <div aria-label="Alvo e missão ocultos" role="img" className="mt-1">
          <span className="redacted h-11 w-4/5" />
          <span className="redacted mt-4 h-5 w-full" />
          <span className="redacted mt-2 h-5 w-3/5" />
        </div>
      )}

      <div className="mt-5 space-y-3">
        <Button onClick={() => setConfirming(mission.text)} disabled={!mission || closed}>
          <Crosshair className="size-5" aria-hidden />
          {room.closing ? 'Tempo esgotado' : closed ? 'Rodada encerrada' : 'Cumpri a Missão!'}
        </Button>
        {(me.swapCharges > 0 || mission?.freeSwap) && !closed && (
          <Button variant="quiet" onClick={() => run('/ability/swap')} disabled={!mission}>
            <Shuffle className="size-4" aria-hidden /> Trocar Missão ({mission?.freeSwap ? 'grátis' : me.swapCharges})
          </Button>
        )}
        {target.hintAvailable && (
          <Button variant="amber" onClick={() => run('/ability/mark-hint')}>
            <Search className="size-4" aria-hidden /> Seu alvo está Marcado: ver dica
          </Button>
        )}
      </div>
      <Waiting />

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
  const { micro, room } = state;
  // O texto confirmado: se ela mudar com a pergunta aberta, não vale a errada.
  const [confirming, setConfirming] = useState(null);
  const done = async () => {
    setConfirming(null);
    if (await run('/micro/complete', { mission: confirming })) flash({ id: Date.now(), title: 'Você ganhou 1 ponto.' });
  };
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="display text-2xl">Missão secundária</h2>
        <Badge tone="cyan">+1 ponto</Badge>
      </div>
      {micro ? (
        <>
          <p className="text-lg leading-snug">{micro.text}</p>
          <Button variant="quiet" className="mt-4" onClick={() => setConfirming(micro.text)} disabled={room.closing}>
            <Check className="size-4" aria-hidden /> Fiz isso
          </Button>
        </>
      ) : (
        <p className="text-muted">A próxima chega em breve.</p>
      )}

      <Sheet open={Boolean(confirming)} onClose={() => setConfirming(null)} title="Fez mesmo? 🥺">
        <p className="text-lg leading-snug">{confirming}</p>
        <p className="mt-3 mb-5 text-muted">
          Seja sincero, hein? Mentir é feio. Ninguém vai conferir, mas a sua consciência vai saber. E a sua avó também.
        </p>
        <div className="space-y-3">
          <Button onClick={done}>Fiz, de coração ❤️</Button>
          <Button variant="outline" onClick={() => setConfirming(null)}>
            Tá bom, ainda não fiz
          </Button>
        </div>
      </Sheet>
    </Card>
  );
}

function RoundFold() {
  const { round, room, me } = useGameContext().state;
  const now = useNow();
  const { lives } = room.settings;
  const over = round.over || (round.endsAt && Date.parse(round.endsAt) <= now);
  const [status, tone] = round.lowest && !over ? ['Você está por último', 'font-semibold text-red'] : over ? ['Encerrando'] : ['Último lugar sai'];
  return (
    <Fold icon={Timer} title={`Rodada ${round.number}`} status={status} tone={tone}>
      <p className="text-sm text-muted">
        No fim de cada rodada, quem tiver menos pontos {exitLabel(lives)}. É sempre 1 pessoa só, e empate se resolve por sorteio.
      </p>
      <p className="tnum mt-3 text-sm">
        {over && 'Tempo esgotado. Faltam só as últimas respostas.'}
        {!over && (round.endsAt ? <>Esta rodada acaba em <strong>{countdown(round.endsAt, now)}</strong>.</> : 'O tempo da rodada só começa quando alguém cumprir a primeira missão.')}
      </p>
      <p className="mt-2 text-sm">Fase do jogo: {PHASES[room.phase].label}.</p>
      {lives > 1 && (
        <p className="mt-3 flex items-center gap-2 text-sm">
          Suas vidas
          <span className="flex gap-1" role="img" aria-label={`${me.livesLeft} de ${lives}`}>
            {Array.from({ length: lives }, (_, i) => (
              <Heart key={i} className={cx('size-5', i < me.livesLeft ? 'fill-red text-red' : 'text-line')} aria-hidden />
            ))}
          </span>
        </p>
      )}
    </Fold>
  );
}

function Hints() {
  const { hints } = useGameContext().state.me;
  if (!hints.length) return null;
  return (
    <Fold icon={Lightbulb} title="Suas pistas" status={hints[0].text}>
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
    </Fold>
  );
}

function MissionTab() {
  const { state } = useGameContext();
  const [tip, setTip] = useState(null);
  const { closing, finalStretch } = state.room;
  return (
    <div className="space-y-3">
      <DeliveryAlert />
      <PushPrompt />
      {closing ? (
        <Banner tone="amber" icon={Hourglass}>
          O tempo acabou! Estamos conferindo as últimas missões. O resultado sai em instantes.
        </Banner>
      ) : (
        finalStretch && (
          <Banner tone="red" icon={Timer}>
            Reta final! Quando o tempo lá em cima zerar, vence quem tiver mais pontos.
          </Banner>
        )
      )}
      {state.accused && (
        <Banner tone="amber" icon={Scale}>
          Sua contestação está em análise. O caçador precisa provar ou recuar.
        </Banner>
      )}
      <NewRole />
      <TargetCard />
      <MicroCard />
      <RoundFold />
      <Fold icon={ShoppingBag} title="Gastar pontos" status="Dica ou troca de missão">
        <Shop onTip={setTip} />
      </Fold>
      <Hints />
      <Sheet open={Boolean(tip)} onClose={() => setTip(null)} title="Dica do que evitar">
        <p className="text-xl">{tip?.text}</p>
        <p className="mt-2 mb-5 text-sm text-muted">Vale até quem te caça mudar de missão.</p>
        <Button onClick={() => setTip(null)}>Guardar dica</Button>
      </Sheet>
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
