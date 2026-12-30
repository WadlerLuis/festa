import { Bell, BellOff, BellRing, Share, X } from 'lucide-react';
import { useState } from 'react';
import { store } from '../lib/api.js';
import { useGameContext } from '../lib/format.js';
import { isApple } from '../lib/usePush.js';
import { Button, Card } from './ui.jsx';

const DISMISSED_KEY = 'co.pushDismissed';

const TEXT = {
  ON: 'Ligados neste aparelho. Os avisos chegam mesmo com o app fechado.',
  OFF: 'Saiba na hora quando algo mudar, mesmo com o app fechado. O texto é igual para todos e não conta nada do jogo.',
  INSTALL: 'No iPhone, os avisos só chegam se o app estiver na Tela de Início:',
  BLOCKED: 'Os avisos deste site estão bloqueados. Libere as notificações nas configurações do navegador e volte aqui.',
  UNSUPPORTED: isApple ? 'Este iPhone não recebe avisos de apps assim. Eles funcionam a partir do iOS 16.4.' : 'Este navegador não recebe avisos. No Android, abra o jogo no Chrome.',
};

function InstallSteps() {
  return (
    <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
      <li>
        Toque em <Share className="mx-0.5 inline size-4 align-text-bottom" aria-hidden /> <strong>Compartilhar</strong>.
      </li>
      <li>
        Escolha <strong>Adicionar à Tela de Início</strong>.
      </li>
      <li>Abra o jogo pelo ícone novo e entre com o mesmo WhatsApp.</li>
      <li>
        Toque em <strong>Ativar avisos</strong>.
      </li>
    </ol>
  );
}

function Enable({ compact }) {
  const { push, flash } = useGameContext();
  const enable = () =>
    push.enable().catch((err) => {
      // Alguns navegadores (como o Brave) vêm com o serviço de avisos desligado.
      const title = err.status === undefined ? 'Este navegador não conseguiu ligar os avisos. Tente de novo ou abra no Chrome.' : err.message;
      flash({ id: Date.now(), title, tone: 'red' });
    });
  return (
    <Button variant={compact ? 'quiet' : undefined} className={compact ? 'mt-2' : 'mt-4'} onClick={enable}>
      <Bell className="size-4" aria-hidden /> {compact ? 'Ativar avisos no celular' : 'Ativar avisos'}
    </Button>
  );
}

/** Lobby e Opções. */
export function PushCard() {
  const { push, state } = useGameContext();
  const { status } = push;
  if (!status) return null;
  const count = state.push;
  return (
    <Card>
      <h2 className="display flex items-center gap-2 text-2xl">
        {status === 'ON' && <BellRing className="size-5 text-cyan" aria-hidden />} Avisos no celular
      </h2>
      <p className="mt-1 text-sm text-muted">{TEXT[status]}</p>
      {status === 'INSTALL' && <InstallSteps />}
      {status === 'OFF' && <Enable />}
      {status === 'ON' && (
        <Button variant="outline" className="mt-4" onClick={push.disable}>
          <BellOff className="size-4" aria-hidden /> Desligar neste aparelho
        </Button>
      )}
      {count && (
        <p className="mt-4 border-t border-line pt-3 text-sm text-muted">
          {count.on === count.total ? 'Todos já ligaram os avisos.' : `${count.on} de ${count.total} pessoas já ligaram. Só você, que é anfitrião, vê esta conta.`}
        </p>
      )}
    </Card>
  );
}

/** Lembrete na aba Missão para quem ainda não ligou. Fechou, não volta. */
export function PushPrompt() {
  const { status } = useGameContext().push;
  const [dismissed, setDismissed] = useState(() => Boolean(store.get(DISMISSED_KEY)));
  if (dismissed || (status !== 'OFF' && status !== 'INSTALL')) return null;
  const dismiss = () => {
    store.set(DISMISSED_KEY, '1');
    setDismissed(true);
  };
  const close = (
        <button type="button" onClick={dismiss} aria-label="Fechar este lembrete" className="grid size-11 shrink-0 place-items-center text-muted">
          <X className="size-5" aria-hidden />
        </button>
  );
  // Uma linha só: a missão é que precisa aparecer primeiro.
  if (status === 'OFF') {
    return (
      <div className="flex items-end gap-1">
        <div className="min-w-0 flex-1">
          <Enable compact />
        </div>
        {close}
      </div>
    );
  }
  return (
    <details className="rounded-2xl bg-panel px-5">
      <summary className="flex min-h-12 items-center gap-2 text-sm font-semibold">
        <Bell className="size-4 shrink-0" aria-hidden />
        <span className="flex-1">Receber avisos no iPhone</span>
        {close}
      </summary>
      <div className="pb-5">
        <p className="text-sm text-muted">{TEXT[status]}</p>
        <InstallSteps />
      </div>
    </details>
  );
}
