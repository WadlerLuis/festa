import { Check, Copy, LogOut, MessageCircle, Moon, UserMinus } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { AppOnlyNotice } from '../components/Delivery.jsx';
import { PushCard } from '../components/Push.jsx';
import { KickSheet } from '../components/Options.jsx';
import { RoleList } from '../components/Roles.jsx';
import { Badge, Banner, Button, Card, Select, Sheet, Toggle } from '../components/ui.jsx';
import { copyText, duration, endLabel, hour, livesLabel, maskPhone, toLocalInput, useGameContext, useNow } from '../lib/format.js';

const options = (values, label) => values.map((value) => ({ value, label: label(value) }));
/** Garante que o valor atual apareça mesmo se não estiver entre os sugeridos. */
const withCurrent = (values, current) => [...new Set([...values, current])].sort((a, b) => a - b);

const HOURS = options(Array.from({ length: 24 }, (_, i) => i), hour);
const HOUR = 3_600_000;
const FIVE_MIN = 300_000;
const RESPONSES = [2, 5, 10, 15, 20, 30, 45, 60, 90, 120];

function Row({ label, hint, children }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="text-sm">
        <p className="font-medium">{label}</p>
        {hint && <p className="text-muted">{hint}</p>}
      </div>
      <div className="flex items-center gap-2 text-sm text-muted">{children}</div>
    </div>
  );
}

/** Data e hora exatas do fim. Espera a pessoa terminar de escolher antes de salvar. */
function EndPicker({ value, onSave }) {
  const now = useNow();
  const [draft, setDraft] = useState(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const save = async (text) => {
    clearTimeout(timer.current);
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) await onSave(date.toISOString());
    setDraft(null);
  };
  const hours = Math.round((Date.parse(value) - now) / HOUR);
  return (
    <div>
      <label htmlFor="ends-at" className="text-sm font-medium">
        Fim do jogo
      </label>
      <p className="text-sm text-muted">Data e hora exatas, até 72 h à frente. Acaba antes se sobrar só um.</p>
      <input
        id="ends-at"
        type="datetime-local"
        required
        value={draft ?? toLocalInput(value)}
        min={toLocalInput(now + HOUR)}
        max={toLocalInput(now + 72 * HOUR)}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => save(text), 900);
        }}
        onBlur={() => draft !== null && save(draft)}
        className="mt-2 block min-h-12 w-full rounded-lg border border-line bg-raised px-3 text-base"
      />
      <p className="mt-1.5 text-sm text-muted">{hours >= 1 ? `Daqui a ${hours} h.` : 'Já passou ou está muito perto: escolha outro horário.'}</p>
    </div>
  );
}

/** As rodadas são calculadas pelo servidor: aqui é só a previsão com quem já entrou. */
function Forecast() {
  const { room } = useGameContext().state;
  const { rounds, clockMs, tight } = room.forecast;
  const people = Math.max(room.players.length, room.minPlayers);
  return (
    <div className="rounded-xl bg-raised px-4 py-3 text-sm">
      <p className="font-medium">
        {tight ? 'Pouco tempo para tantas rodadas' : `Previsão: ${rounds} rodadas, cada uma com cerca de ${duration(Math.round(clockMs / FIVE_MIN) * FIVE_MIN)}`}
      </p>
      <p className="mt-0.5 text-muted">
        {tight
          ? `Com ${people} pessoas, seriam ${rounds} rodadas até sobrar só uma. Diminua as vidas ou marque o fim para mais tarde. Se não der tempo, vence quem tiver mais pontos.`
          : `Conta feita para ${people} pessoas. O tempo se ajusta sozinho durante o jogo, para acabar perto da hora marcada.`}
      </p>
    </div>
  );
}

/** A soneca para o jogo: numa festa que vira a noite, isso estragaria tudo. */
function SleepWarning() {
  const { pausedNow, pausedAtEnd } = useGameContext().state.room.forecast;
  if (!pausedNow && !pausedAtEnd) return null;
  return (
    <Banner tone="amber" icon={Moon}>
      {pausedNow
        ? 'Agora já é horário de soneca: o jogo começaria parado. Se a festa continua, desligue a soneca.'
        : 'O fim do jogo cai dentro da soneca, com tudo parado. Desligue a soneca ou mude um dos horários.'}
    </Banner>
  );
}

function Settings() {
  const { state, run } = useGameContext();
  // Mostra a escolha na hora; se o servidor recusar, volta para o valor dele.
  const [draft, setDraft] = useState({});
  const s = { ...state.room.settings, ...draft };
  const set = async (patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    await run('/room/settings', patch, 'PATCH');
    setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k, v]) => patch[k] !== v)));
  };

  return (
    <Card className="space-y-5">
      <h2 className="display text-2xl">Configuração</h2>
      <EndPicker value={s.endsAt} onSave={(endsAt) => set({ endsAt })} />
      <Row label="Vidas por jogador" hint="A cada rodada, 1 pessoa perde uma.">
        <Select value={s.lives} onChange={(v) => set({ lives: v })} options={options([1, 2, 3], livesLabel)} />
      </Row>
      <Forecast />
      <Row label="Prazo para responder" hint="Vale para aceitar, contestar e provar.">
        <Select value={s.responseTimeoutMin} onChange={(v) => set({ responseTimeoutMin: v })} options={options(withCurrent(RESPONSES, s.responseTimeoutMin), (m) => `${m} min`)} />
      </Row>
      <Toggle checked={s.sleepWindowEnabled} onChange={(v) => set({ sleepWindowEnabled: v })} label="Horário de soneca" hint="O relógio e os prazos param. Se a festa vai virar a noite, desligue." />
      {s.sleepWindowEnabled && (
        <Row label="Dormindo das">
          <Select value={s.sleepStartHour} onChange={(v) => set({ sleepStartHour: v })} options={HOURS} />
          às
          <Select value={s.sleepEndHour} onChange={(v) => set({ sleepEndHour: v })} options={HOURS} />
        </Row>
      )}
      <SleepWarning />
      <Toggle
        checked={s.whatsappNewMissions}
        onChange={(v) => set({ whatsappNewMissions: v })}
        label="Avisar novas missões secundárias no WhatsApp"
        hint="Desligado, o WhatsApp só avisa quando alguém precisa responder ou o jogo muda."
      />
    </Card>
  );
}

function SettingsSummary() {
  const s = useGameContext().state.room.settings;
  const items = [
    ['Termina', endLabel(s.endsAt)],
    ['Cada um começa com', livesLabel(s.lives)],
    ['Prazo para responder', `${s.responseTimeoutMin} min`],
    ['Soneca', s.sleepWindowEnabled ? `das ${s.sleepStartHour}h às ${s.sleepEndHour}h` : 'desligada'],
  ];
  return (
    <Card>
      <h2 className="display mb-3 text-2xl">A partida</h2>
      <dl className="space-y-2 text-sm">
        {items.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <dt className="shrink-0 text-muted">{k}</dt>
            <dd className="text-right font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4">
        <Forecast />
      </div>
    </Card>
  );
}

function WhatsappTest() {
  const { act } = useGameContext();
  const [result, setResult] = useState(null);
  const test = async () => {
    setResult(null);
    try {
      setResult(await act('/room/test-whatsapp'));
    } catch (err) {
      setResult({ ok: false, error: err.message });
    }
  };
  return (
    <div>
      <Button variant="quiet" onClick={test}>
        <MessageCircle className="size-4" aria-hidden /> Testar WhatsApp
      </Button>
      {result && (
        <p role="status" className={`mt-2 text-sm ${result.ok ? 'text-muted' : 'text-red'}`}>
          {!result.ok && `Não foi enviado. ${result.error}`}
          {result.ok && (result.mock ? 'Modo de teste: a mensagem foi só simulada. Veja em /debug.' : 'Enviado. Confira o seu WhatsApp.')}
        </p>
      )}
    </div>
  );
}

export function Lobby() {
  const { state, run, push } = useGameContext();
  // Quem ainda pode ligar os avisos vê o cartão no topo. Depois de ligar, ele desce.
  const askPush = push.status === 'OFF' || push.status === 'INSTALL';
  const { room, me } = state;
  const [qr, setQr] = useState(null);
  const [copied, setCopied] = useState(false);
  const [kicking, setKicking] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const invite = `${window.location.origin}/room/${room.code}`;
  const missing = room.minPlayers - room.players.length;

  useEffect(() => {
    QRCode.toDataURL(invite, { margin: 1, width: 440, color: { dark: '#0b0f19', light: '#ffffff' } }).then(setQr);
  }, [invite]);

  const copy = async () => {
    setCopied(await copyText(invite));
    setTimeout(() => setCopied(false), 2500);
  };
  const share = `https://wa.me/?text=${encodeURIComponent(`Você foi convidado para o jogo ${state.appName}! Entre na sala ${room.code}: ${invite}`)}`;

  return (
    <main className="page space-y-5">
      <header className="flex items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted">Código da sala</p>
          <h1 className="display text-6xl tracking-wider">{room.code}</h1>
        </div>
        <p className="text-right" role="status">
          <span className="display tnum block text-6xl text-cyan">{room.players.length}</span>
          <span className="text-sm text-muted">{room.players.length === 1 ? 'pessoa na sala' : 'pessoas na sala'}</span>
        </p>
      </header>

      <Card>
        <h2 className="display mb-2 text-2xl">Quem já entrou</h2>
        <ul className="divide-y divide-line">
          {room.players.map((p) => (
            <li key={p.id} className="flex min-h-12 items-center gap-2">
              <span className="truncate">{p.name}</span>
              {p.isMe && <Badge tone="cyan">Você</Badge>}
              {p.isHost && <Badge tone="amber">Anfitrião</Badge>}
              {me.isHost && !p.isMe && (
                <button type="button" onClick={() => setKicking(p)} aria-label={`Remover ${p.name}`} className="ml-auto p-3 text-muted hover:text-red">
                  <UserMinus className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 border-t border-line pt-3 text-sm text-muted">
          Você entrou com o WhatsApp <strong className="tnum whitespace-nowrap text-text">{maskPhone(me.whatsapp)}</strong>. É com ele que você volta se o app fechar. Se estiver
          errado, saia da sala e entre de novo.
        </p>
      </Card>

      {askPush && <PushCard />}
      <Card className="space-y-3">
        <h2 className="display text-2xl">Convide a festa</h2>
        {qr && <img src={qr} alt={`QR Code para entrar na sala ${room.code}`} className="mx-auto w-full max-w-52 rounded-xl" />}
        <Button onClick={copy}>
          {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          {copied ? 'Link copiado' : 'Copiar Link de Convite'}
        </Button>
        <a href={share} target="_blank" rel="noreferrer" className="flex min-h-13 items-center justify-center gap-2 rounded-xl bg-raised font-semibold hover:bg-line">
          <MessageCircle className="size-4" aria-hidden /> Enviar no WhatsApp
        </a>
      </Card>

      {!askPush && <PushCard />}
      <AppOnlyNotice />
      {me.isHost ? <Settings /> : <SettingsSummary />}
      <Card>
        <h2 className="display text-2xl">Papéis e poderes</h2>
        <p className="mt-1 mb-4 text-sm text-muted">No sorteio, cada um recebe um papel secreto. Durante o jogo, os papéis mudam.</p>
        <RoleList />
      </Card>
      {me.isHost && <WhatsappTest />}

      <Button variant="outline" onClick={() => setLeaving(true)}>
        <LogOut className="size-4" aria-hidden /> Sair da sala
      </Button>

      <div className="sticky bottom-0 -mx-5 bg-linear-to-t from-ink from-75% px-5 pt-6 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        {me.isHost ? (
          <Button onClick={() => setStarting(true)} disabled={missing > 0}>
            {missing > 0 ? `Faltam ${missing} para começar` : 'Iniciar Jogo'}
          </Button>
        ) : (
          <p className="text-center text-muted">Esperando o anfitrião iniciar o jogo…</p>
        )}
      </div>

      <Sheet open={starting} onClose={() => setStarting(false)} title={`Começar com ${room.players.length} pessoas?`}>
        <p className="mb-5 text-muted">
          Cada um começa com {livesLabel(room.settings.lives)}, e o jogo termina {endLabel(room.settings.endsAt)}. Depois do sorteio, ninguém novo entra e a configuração não muda mais.
        </p>
        <div className="mb-5 empty:hidden">
          <SleepWarning />
        </div>
        <Button onClick={() => run('/room/start')}>Sortear alvos e começar</Button>
      </Sheet>
      <KickSheet target={kicking} onClose={() => setKicking(null)} />
      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Sair da sala?">
        <p className="mb-5 text-muted">Você pode voltar com o código {room.code} enquanto o jogo não começar.</p>
        <Button variant="danger" onClick={() => run('/room/leave')}>
          Sair da sala
        </Button>
      </Sheet>
    </main>
  );
}
