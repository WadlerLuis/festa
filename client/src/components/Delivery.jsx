import { MessageCircle, RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import { dayAndTime, useGameContext } from '../lib/format.js';
import { Button, Card, cx } from './ui.jsx';

const DISMISSED_KEY = 'co.deliveryDismissed';
const REASON = {
  NUMBER: 'número sem WhatsApp',
  CONFIG: 'falha na configuração',
  DOWN: 'servidor de mensagens fora do ar',
  REFUSED: 'envio recusado',
};

const MODE = {
  MOCK: 'O WhatsApp está em modo simulado: ninguém recebe mensagem. Todos os avisos aparecem no app.',
  OFF: 'O WhatsApp não foi configurado: ninguém recebe mensagem. Todos os avisos aparecem no app.',
};

/** O anfitrião manda pelo próprio WhatsApp o mesmo texto que iria para todos. */
function Actions({ delivery }) {
  const { state, run, flash } = useGameContext();
  const canRetry = state.whatsapp.mode === 'ON' && delivery.problems.some((p) => p.reason !== 'NUMBER');
  const retry = async () => {
    if (await run('/room/whatsapp-retry')) flash({ id: Date.now(), title: 'Tentando enviar de novo.' });
  };
  return (
    <div className="mt-4 space-y-3">
      <a
        href={`https://wa.me/?text=${encodeURIComponent(delivery.body)}`}
        target="_blank"
        rel="noreferrer"
        className="flex min-h-13 items-center justify-center gap-2 rounded-xl bg-raised font-semibold hover:bg-line"
      >
        <MessageCircle className="size-4" aria-hidden /> Mandar eu mesmo no grupo
      </a>
      {canRetry && (
        <Button variant="outline" onClick={retry}>
          <RefreshCw className="size-4" aria-hidden /> Tentar enviar de novo
        </Button>
      )}
    </div>
  );
}

/** Número sem WhatsApp falha em todo aviso: depois de fechado, o alerta não volta por isso. */
const onlyBadNumbers = ({ problems }) => problems.every((p) => p.reason === 'NUMBER');
const alertKey = (delivery) => (onlyBadNumbers(delivery) ? `NUMBER:${delivery.problems.map((p) => p.name).join()}` : delivery.id);

const missed = ({ problems, total }) => {
  if (problems.length === total) return 'O último aviso não saiu no WhatsApp';
  return problems.length === 1 ? `O último aviso não chegou no WhatsApp de ${problems[0].name}` : `O último aviso não chegou no WhatsApp de ${problems.length} pessoas`;
};

/** Aparece sozinho para o anfitrião quando um envio falha. */
export function DeliveryAlert() {
  const { whatsapp } = useGameContext().state;
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(DISMISSED_KEY));
  const { mode, delivery } = whatsapp;
  // Quem recebe os avisos no celular não precisa de reforço, a não ser que nada tenha saído.
  const covered = delivery?.problems.every((p) => p.push) && delivery.sent > 0;
  if (!delivery?.problems.length || covered || mode === 'MOCK' || dismissed === alertKey(delivery)) return null;
  const dismiss = () => {
    sessionStorage.setItem(DISMISSED_KEY, alertKey(delivery));
    setDismissed(alertKey(delivery));
  };
  return (
    <Card className="ring-1 ring-amber/60">
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold text-amber" role="status">
          {missed(delivery)}
        </p>
        <button type="button" onClick={dismiss} aria-label="Fechar este aviso" className="-mt-2 -mr-2 grid size-11 shrink-0 place-items-center text-muted">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <p className="text-sm text-muted">
        {onlyBadNumbers(delivery) ? 'O número cadastrado não tem WhatsApp. Peça para abrir o app de vez em quando' : 'O aviso já está no app de todos. Para reforçar, mande a mesma mensagem no grupo'}
        . Só você, que é anfitrião, vê esta falha.
      </p>
      <Actions delivery={delivery} />
    </Card>
  );
}

/** Situação do WhatsApp, sempre à mão nas Opções do anfitrião. */
export function DeliveryCard() {
  const { mode, delivery } = useGameContext().state.whatsapp;
  return (
    <Card>
      <h2 className="display text-2xl">Avisos no WhatsApp</h2>
      {mode !== 'ON' && <p className="mt-1 text-sm text-amber">{MODE[mode]}</p>}
      {delivery && (
        <>
          <p className="mt-3 text-sm">
            Último aviso: <strong>{delivery.title}</strong> <span className="text-muted">({dayAndTime(delivery.at)})</span>
          </p>
          {mode === 'ON' && (
            <p className={cx('text-sm', delivery.problems.length ? 'text-amber' : 'text-muted')}>
              Enviado para {delivery.sent} de {delivery.total} pessoas.
            </p>
          )}
          {mode === 'ON' && delivery.problems.length > 0 && (
            <ul className="mt-2 divide-y divide-line text-sm">
              {delivery.problems.map((p) => (
                <li key={p.name} className="flex justify-between gap-3 py-2">
                  <span className="truncate">{p.name}</span>
                  <span className="text-right text-muted">{REASON[p.reason] ?? 'passou da hora'}
                    {p.push && ', avisos no celular ligados'}</span>
                </li>
              ))}
            </ul>
          )}
          <Actions delivery={delivery} />
        </>
      )}
    </Card>
  );
}

/** No lobby: todos ficam sabendo se precisam olhar o app por conta própria. */
export function AppOnlyNotice() {
  const { mode } = useGameContext().state.whatsapp;
  if (mode === 'ON') return null;
  return <p className="rounded-xl bg-raised px-4 py-3 text-sm text-amber">{MODE[mode]} Durante o jogo, abra o app de vez em quando.</p>;
}
