import { Link, LogOut, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { copyText, maskPhone, useGameContext } from '../lib/format.js';
import { DeliveryCard } from './Delivery.jsx';
import { PushCard } from './Push.jsx';
import { Button, Card, HoldBar, Sheet } from './ui.jsx';

export function KickSheet({ target, onClose }) {
  const { state, run } = useGameContext();
  const inGame = state.room.status === 'ACTIVE';
  return (
    <Sheet open={Boolean(target)} onClose={onClose} title={`Remover ${target?.name ?? ''}?`}>
      <p className="mb-5 text-muted">
        {inGame
          ? 'Conta como W.O.: quem caçava essa pessoa herda o alvo dela. Não dá para desfazer.'
          : 'A pessoa sai da sala, mas pode entrar de novo com o código.'}
      </p>
      <Button
        variant="danger"
        onClick={async () => {
          await run('/room/kick', { playerId: target.id });
          onClose();
        }}
      >
        Remover da sala
      </Button>
    </Sheet>
  );
}

export function OptionsPanel() {
  const { state, run, token, forget, flash } = useGameContext();
  const [leaving, setLeaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [kicking, setKicking] = useState(null);
  const alive = state.me.status === 'ALIVE';
  const others = state.room.players.filter((p) => !p.isMe);

  const copyAccess = async () => {
    const ok = await copyText(`${window.location.origin}/j/${token}`);
    flash({ id: Date.now(), title: ok ? 'Link copiado. Não compartilhe: ele abre a sua conta.' : 'Não foi possível copiar.' });
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h2 className="display text-2xl">Sua conta</h2>
        <p className="text-sm text-muted">
          Você entrou como <strong className="text-text">{state.me.name}</strong>, com o WhatsApp{' '}
          <strong className="tnum whitespace-nowrap text-text">{maskPhone(state.me.whatsapp)}</strong>. Para voltar em qualquer aparelho, entre na sala{' '}
          {state.room.code} com esse número ou abra o seu link.
        </p>
        <Button variant="quiet" onClick={copyAccess}>
          <Link className="size-4" aria-hidden /> Copiar meu link de acesso
        </Button>
        <Button variant="outline" onClick={() => setSigningOut(true)}>
          <LogOut className="size-4" aria-hidden /> Sair deste aparelho
        </Button>
      </Card>

      <PushCard />
      {state.me.isHost && <DeliveryCard />}
      {state.me.isHost && (
        <Card>
          <h2 className="display text-2xl">Anfitrião</h2>
          <p className="mb-3 text-sm text-muted">Remova quem foi embora da festa para o jogo não travar.</p>
          <ul className="divide-y divide-line">
            {others.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-1">
                <span className="truncate">{p.name}</span>
                <button type="button" onClick={() => setKicking(p)} className="flex min-h-11 items-center gap-1.5 px-2 text-sm font-semibold text-red">
                  <UserMinus className="size-4" aria-hidden /> Remover
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {alive && (
        <Card>
          <h2 className="display text-2xl">Sair do jogo</h2>
          <p className="mb-4 text-sm text-muted">Você perde por W.O. e quem te caça herda o seu alvo.</p>
          <Button variant="dangerOutline" onClick={() => setLeaving(true)}>
            Sair do Jogo (W.O.)
          </Button>
        </Card>
      )}

      <Sheet open={signingOut} onClose={() => setSigningOut(false)} title="Sair deste aparelho?">
        <p className="mb-5 text-muted">
          Você continua no jogo. Para voltar, entre na sala <strong className="text-text">{state.room.code}</strong> com o WhatsApp{' '}
          <strong className="tnum whitespace-nowrap text-text">{maskPhone(state.me.whatsapp)}</strong>. Anote antes de sair.
        </p>
        <Button variant="danger" onClick={forget}>
          Sair deste aparelho
        </Button>
      </Sheet>
      <Sheet open={leaving} onClose={() => setLeaving(false)} title="Desistir da partida?">
        <p className="mb-5 text-muted">Não dá para voltar atrás. Você ainda vai poder ver o Dossiê Final quando o jogo acabar.</p>
        <HoldBar label="Segure por 2s para sair" onComplete={() => run('/room/leave')} />
      </Sheet>
      <KickSheet target={kicking} onClose={() => setKicking(null)} />
    </div>
  );
}
