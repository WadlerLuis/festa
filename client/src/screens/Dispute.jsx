import { useState } from 'react';
import { Button, Sheet, cx, inputClass } from '../components/ui.jsx';
import { countdown, useGameContext, useNow } from '../lib/format.js';

const PROOF = { min: 10, max: 160 };

function Deadline({ until, label }) {
  const now = useNow();
  const { sleeping } = useGameContext().state.room;
  return (
    <div>
      <p className="display tnum text-6xl" role="timer">
        {countdown(until, now)}
      </p>
      <p className="mt-1 text-sm opacity-70">{sleeping ? 'Horário de soneca: o prazo só volta a correr quando ela acabar.' : label}</p>
    </div>
  );
}

/** Vítima: só a causa da morte, nunca quem foi. */
export function VictimAlert() {
  const { state, run } = useGameContext();
  const [accepting, setAccepting] = useState(false);
  const { accused } = state;
  return (
    <div className="alarm min-h-dvh bg-blood">
      <main className="page flex min-h-dvh flex-col justify-between gap-8">
        <div>
          <h1 className="display text-7xl text-red">Alguém diz que te pegou</h1>
          <p className="mt-8 text-sm opacity-70">Causa da morte</p>
          <p className="mt-1 text-2xl leading-snug">{accused.missionText}</p>
        </div>
        <Deadline until={accused.deadlineAt} label="Sem resposta até lá, a eliminação vale." />
        <div className="space-y-3">
          <Button variant="danger" onClick={() => setAccepting(true)}>
            Aceitar Destino
          </Button>
          <Button variant="outline" className="border-text/30 hover:bg-text/10" onClick={() => run('/kill/respond', { action: 'CONTEST' })}>
            Contestar (Isso não aconteceu)
          </Button>
        </div>
        <Sheet open={accepting} onClose={() => setAccepting(false)} title="Aceitar o destino?">
          <p className="mb-5 text-muted">Você sai da disputa e vira fantasma. Não dá para voltar atrás.</p>
          <Button variant="danger" onClick={() => run('/kill/respond', { action: 'ACCEPT' })}>
            Sim, fui pego
          </Button>
        </Sheet>
      </main>
    </div>
  );
}

/** Caçador: provar ou recuar. */
export function HunterProof() {
  const { state, run } = useGameContext();
  const [text, setText] = useState('');
  const [retreating, setRetreating] = useState(false);
  const { hunting, target } = state;
  const size = text.replace(/\s+/g, ' ').trim().length;
  const valid = size >= PROOF.min && size <= PROOF.max;
  return (
    <main className="page flex min-h-dvh flex-col gap-7">
      <div>
        <h1 className="display text-6xl text-amber">Sua eliminação foi contestada!</h1>
        <p className="mt-4 text-lg">Escreva em 1 frase curta um detalhe da cena para provar que realmente aconteceu.</p>
      </div>
      <div className="rounded-2xl bg-panel p-5">
        <p className="text-sm text-muted">Você disse que {target.name} caiu nesta missão</p>
        <p className="mt-1">{hunting.missionText}</p>
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) run('/kill/proof', { text });
        }}
      >
        <label htmlFor="proof" className="block text-sm font-medium">
          Detalhe da cena
        </label>
        <textarea
          id="proof"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={PROOF.max}
          rows={3}
          className={cx(inputClass, 'resize-none')}
          placeholder="Foi na cozinha, enquanto o arroz queimava."
        />
        <p className="flex justify-between gap-4 text-sm text-muted">
          <span>A vítima lê a frase sem saber quem escreveu. Não se entregue.</span>
          <span className="tnum shrink-0">
            {size}/{PROOF.max}
          </span>
        </p>
        <Button type="submit" variant="amber" disabled={!valid}>
          Enviar Prova
        </Button>
        <Button variant="outline" onClick={() => setRetreating(true)}>
          Recuar
        </Button>
      </form>
      <Deadline until={hunting.deadlineAt} label="Sem prova até lá, você recua automaticamente." />
      <Sheet open={retreating} onClose={() => setRetreating(false)} title="Recuar?">
        <p className="mb-5 text-muted">A vítima continua viva sem saber quem era você, e você fica 30 minutos sem poder agir.</p>
        <Button variant="danger" onClick={() => run('/kill/retreat')}>
          Recuar mesmo assim
        </Button>
      </Sheet>
    </main>
  );
}

/** Vítima: veredito sobre a frase anônima. */
export function VictimVerdict() {
  const { state, run } = useGameContext();
  const [swearing, setSwearing] = useState(false);
  const { accused, me } = state;
  const hasOath = me.oathsRemaining > 0;
  return (
    <main className="page flex min-h-dvh flex-col justify-between gap-8">
      <div>
        <h1 className="display text-6xl text-amber">O caçador respondeu</h1>
        <p className="mt-6 text-sm text-muted">Causa da morte</p>
        <p className="mt-1">{accused.missionText}</p>
        <blockquote className="mt-6 rounded-2xl bg-panel p-6 text-2xl leading-snug break-words">“{accused.proofText}”</blockquote>
      </div>
      <Deadline until={accused.deadlineAt} label="Sem resposta até lá, a eliminação vale." />
      <div className="space-y-3">
        <Button variant="danger" onClick={() => run('/kill/verdict', { action: 'CONCEDE' })}>
          Ok, fui pego
        </Button>
        <Button variant="outline" disabled={!hasOath} onClick={() => setSwearing(true)}>
          Continua mentira: Usar Juramento ({hasOath ? '1 restante' : 'já usado'})
        </Button>
      </div>
      <Sheet open={swearing} onClose={() => setSwearing(false)} title="Jura mesmo?">
        <p className="mb-5 text-muted">
          A eliminação é anulada, mas este é o seu único Juramento. A acusação e a prova aparecem para todos no Dossiê Final, com o seu nome.
        </p>
        <Button variant="amber" onClick={() => run('/kill/verdict', { action: 'OATH' })}>
          Eu juro que não aconteceu
        </Button>
      </Sheet>
    </main>
  );
}
