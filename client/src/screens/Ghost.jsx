import { Drama } from 'lucide-react';
import { DeliveryAlert } from '../components/Delivery.jsx';
import { LogPanel } from '../components/Info.jsx';
import { OptionsPanel } from '../components/Options.jsx';
import { Tiebreak } from '../components/Tiebreak.jsx';
import { TopBar } from '../components/TopBar.jsx';
import { Button, Card } from '../components/ui.jsx';
import { useGameContext } from '../lib/format.js';

export function Ghost() {
  const { state, run } = useGameContext();
  const { ghost, me, round } = state;
  const quit = me.status === 'ELIMINATED_WO';
  return (
    <div className="page grayscale-25">
      <TopBar />
      <main className="space-y-4">
        <p className="sticky top-20 z-10 rounded-xl bg-text px-4 py-3 text-center font-bold text-ink">
          {quit ? 'VOCÊ SAIU DO JOGO. NÃO CONTE SEU ALVO PARA NINGUÉM' : 'VOCÊ FOI ELIMINADO — NÃO CONTE PARA NINGUÉM'}
        </p>
        <DeliveryAlert />
        <Tiebreak />
        {!quit && (
          <Card>
            <p className="text-sm text-muted">Você é</p>
            <h1 className="display text-4xl text-amber">Fantasma</h1>
            <p className="mt-3 font-semibold">Seu poder: Assombrar</p>
            <p className="text-sm text-muted">
              Atrapalhe os vivos com as assombrações abaixo. Você não tem mais papel e não pode mais vencer.
            </p>
          </Card>
        )}
        <Card className="text-center">
          <p className="display text-8xl">{ghost.survivors}</p>
          <p className="text-muted">ainda vivos no círculo, na rodada {round.number}</p>
        </Card>
        <Card>
          <h2 className="display text-3xl">Assombre a festa</h2>
          <p className="mt-2 min-h-14 text-lg leading-snug">
            {ghost.haunting ? ghost.haunting.text : <span className="text-muted">Você não tem mais alvo, mas ainda pode espalhar paranoia.</span>}
          </p>
          <Button variant="quiet" className="mt-4" onClick={() => run('/haunt')}>
            <Drama className="size-5" aria-hidden /> {ghost.haunting ? 'Outra assombração' : 'Gerar assombração'}
          </Button>
        </Card>
        <Card>
          <h2 className="display mb-3 text-3xl">Outros fantasmas</h2>
          {ghost.ghosts.some((g) => !g.isMe) ? (
            <ul className="flex flex-wrap gap-2">
              {ghost.ghosts
                .filter((g) => !g.isMe)
                .map((g) => (
                  <li key={g.id} className="rounded-lg bg-raised px-3 py-1.5">
                    {g.name}
                  </li>
                ))}
            </ul>
          ) : (
            <p className="text-muted">Ninguém mais por aqui. Por enquanto.</p>
          )}
        </Card>
        <LogPanel />
        <OptionsPanel />
      </main>
    </div>
  );
}
