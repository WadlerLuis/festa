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

/** Vítima: só como foi, nunca quem foi. */
export function VictimAlert() {
  const { state, run } = useGameContext();
  const [accepting, setAccepting] = useState(false);
  const { accused } = state;
  const respond = (action) => run('/kill/respond', { action, mission: accused.missionText });
  return (
    <div className="alarm min-h-dvh bg-blood">
      <main className="page flex min-h-dvh flex-col justify-between gap-8">
        <div>
          <h1 className="display text-7xl text-red">Alguém diz que te pegou</h1>
          <p className="mt-8 text-sm opacity-70">Como foi</p>
          <p className="mt-1 text-2xl leading-snug">{accused.missionText}</p>
          <p className="mt-6 font-semibold">Se for verdade, você perde no máximo 1 ponto e continua no jogo.</p>
        </div>
        <Deadline until={accused.deadlineAt} label="Sem resposta até lá, vale a acusação." />
        <div className="space-y-3">
          <Button variant="danger" onClick={() => setAccepting(true)}>
            Aceitar Destino
          </Button>
          <Button variant="outline" className="border-text/30 hover:bg-text/10" onClick={() => respond('CONTEST')}>
            Contestar (Isso não aconteceu)
          </Button>
        </div>
        <Sheet open={accepting} onClose={() => setAccepting(false)} title="Aceitar o destino?">
          <p className="mb-5 text-muted">
            Quem te pegou ganha os pontos da missão. Você perde no máximo 1 ponto e continua no jogo. Não dá para voltar atrás.
          </p>
          <Button variant="danger" onClick={() => respond('ACCEPT')}>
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
  const { proof } = state;
  const size = text.replace(/\s+/g, ' ').trim().length;
  const valid = size >= PROOF.min && size <= PROOF.max;
  return (
    <main className="page flex min-h-dvh flex-col gap-7">
      <div>
        <h1 className="display text-6xl text-amber">Sua missão foi contestada!</h1>
        <p className="mt-4 text-lg">Escreva em 1 frase curta um detalhe da cena para provar que realmente aconteceu.</p>
      </div>
      <div className="rounded-2xl bg-panel p-5">
        <p className="text-sm text-muted">Você disse que {proof.targetName} caiu nesta</p>
        <p className="mt-1">{proof.missionText}</p>
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) run('/kill/proof', { text, mission: proof.missionText });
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
      <Deadline until={proof.deadlineAt} label="Sem prova até lá, você recua automaticamente." />
      <Sheet open={retreating} onClose={() => setRetreating(false)} title="Recuar?">
        <p className="mb-5 text-muted">Aquela missão não vale pontos, e a outra pessoa não fica sabendo quem era você. Sua missão atual continua.</p>
        <Button variant="danger" onClick={() => run('/kill/retreat', { mission: proof.missionText })}>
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
        <p className="mt-6 text-sm text-muted">Como foi</p>
        <p className="mt-1">{accused.missionText}</p>
        <blockquote className="mt-6 rounded-2xl bg-panel p-6 text-2xl leading-snug break-words">“{accused.proofText}”</blockquote>
      </div>
      <Deadline until={accused.deadlineAt} label="Sem resposta até lá, vale a acusação." />
      <div className="space-y-3">
        <Button variant="danger" onClick={() => run('/kill/verdict', { action: 'CONCEDE', mission: accused.missionText })}>
          Ok, fui pego
        </Button>
        <Button variant="outline" disabled={!hasOath} onClick={() => setSwearing(true)}>
          Continua mentira: Usar Juramento ({hasOath ? '1 restante' : 'já usado'})
        </Button>
      </div>
      <Sheet open={swearing} onClose={() => setSwearing(false)} title="Jura mesmo?">
        <p className="mb-5 text-muted">
          A missão é anulada, mas este é o seu único Juramento no jogo inteiro. A acusação e a prova aparecem para todos no Dossiê Final, com o seu nome.
        </p>
        <Button variant="amber" onClick={() => run('/kill/verdict', { action: 'OATH', mission: accused.missionText })}>
          Eu juro que não aconteceu
        </Button>
      </Sheet>
    </main>
  );
}
