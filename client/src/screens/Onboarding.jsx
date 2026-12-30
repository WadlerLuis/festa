import { AlarmClock, ArrowRight, Crosshair, DoorOpen, EyeOff, Fingerprint, Repeat, Scale, Trophy, VenetianMask } from 'lucide-react';
import { useRef, useState } from 'react';
import { RoleIcon, RoleList } from '../components/Roles.jsx';
import { Button, Hold, cx } from '../components/ui.jsx';
import { ROLES, exitLabel, livesLabel, useGameContext } from '../lib/format.js';

const SLIDES = [
  { title: 'Todo mundo caça alguém', text: 'Você tem um alvo secreto, e alguém tem você como alvo. Ninguém sabe quem é quem.', art: 'hunt' },
  { title: 'Cumpra a missão sem ser notado', text: 'Sua missão é fazer o alvo agir sem desconfiar. Conseguiu? Marque no app e já receba outra missão, com outra pessoa. O alvo só é avisado minutos depois.', art: 'mission' },
  { title: 'O jogo é em rodadas', text: (lives) => `No fim de cada rodada, quem tiver menos pontos ${exitLabel(lives)}. É sempre 1 pessoa só.`, art: 'round' },
  { title: 'Faça pontos, e rápido', text: 'Quem cumpre primeiro ganha mais. Dá para gastar pontos em ajuda, mas quem fica com menos sai.', art: 'points' },
  { title: 'Você tem um papel secreto', text: 'Cada papel tem um poder. De tempos em tempos, os papéis mudam.', art: 'roles' },
  { title: 'Pego? Aceite ou conteste', text: 'Você vê como te pegaram, nunca quem foi. Se for mentira, conteste: o caçador precisa provar. E cada um tem 1 Juramento no jogo inteiro.', art: 'dispute' },
  { title: 'Quem vence?', text: (lives) => `Quem sobrar por último, ou quem tiver mais pontos quando o tempo acabar. Você começa com ${livesLabel(lives)}. Quem sai vira fantasma e assombra os vivos.`, art: 'last' },
];

const STEPS = [
  [Trophy, 'Cumpriu primeiro? Ganha mais', 'A 1ª missão da rodada vale 4 pontos.'],
  [AlarmClock, 'O tempo da rodada começa', 'Ele só corre depois da primeira missão.'],
  [Repeat, 'Cumpra quantas conseguir', 'Cada uma é com uma pessoa diferente.'],
  [DoorOpen, 'Acabou? Sai quem tem menos pontos', 'Depois começa outra rodada.'],
];

function Steps() {
  return (
    <ol className="space-y-4">
      {STEPS.map(([Icon, title, text]) => (
        <li key={title} className="flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-panel text-cyan">
            <Icon className="size-6" strokeWidth={1.75} aria-hidden />
          </span>
          <div>
            <p className="font-semibold">{title}</p>
            <p className="text-sm text-muted">{text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Um desenho grande e simples por página. */
const SCENES = {
  hunt: [Crosshair, 'text-cyan'],
  mission: [VenetianMask, 'text-cyan'],
  dispute: [Scale, 'text-red'],
  last: [Trophy, 'text-amber'],
};

function Art({ scene }) {
  const [Icon, color] = SCENES[scene];
  return <Icon className={cx('mx-auto size-36', color)} strokeWidth={1} aria-hidden />;
}

const PRICES = [
  ['1ª missão da rodada', '+4'],
  ['2ª missão da rodada', '+3'],
  ['As outras missões', '+2'],
  ['Missão secundária', '+1'],
  ['Ser pego antes de cumprir uma', '−1'],
  ['Comprar dica ou troca de missão', '−2'],
];

function Prices() {
  return (
    <dl className="divide-y divide-line rounded-2xl bg-panel px-5">
      {PRICES.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-4 py-3">
          <dt className="font-medium">{label}</dt>
          <dd className={cx('display tnum text-3xl', value.startsWith('+') ? 'text-cyan' : 'text-amber')}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Reveal() {
  const { state, run } = useGameContext();
  const [shown, setShown] = useState(false);
  const role = ROLES[state.me.role];

  if (shown) {
    return (
      <div className="rise flex flex-1 flex-col justify-center gap-7">
        <div>
          <p className="text-sm text-muted">Você é</p>
          <p className="display flex items-center gap-3 text-5xl text-amber">
            <RoleIcon role={state.me.role} className="size-10 shrink-0" /> {role.name}
          </p>
          <p className="mt-3 font-semibold">Seu poder: {role.power}</p>
          <p className="text-muted">{role.text}</p>
        </div>
        <div>
          <p className="text-sm text-muted">Seu alvo</p>
          <p className="display text-6xl break-words text-cyan">{state.target.name}</p>
        </div>
        {state.mission && (
          <div>
            <p className="text-sm text-muted">Sua missão</p>
            <p className="text-xl">{state.mission.text}</p>
          </div>
        )}
        <p className="rounded-xl bg-panel px-4 py-3 text-sm text-muted">
          Alvo e missão ficam escondidos na tela do jogo. Para rever, toque em <strong className="text-text">Mostrar</strong>, no olho.
        </p>
        <Button onClick={() => run('/onboarded')}>
          <EyeOff className="size-4" aria-hidden /> Entendi, esconder
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-8 text-center">
      <div>
        <h1 className="display text-5xl">Ninguém olhando?</h1>
        <p className="mt-3 text-muted">Vire a tela para você antes de revelar.</p>
      </div>
      <Hold onComplete={() => setShown(true)} aria-label="Segure por 2 segundos para ver seu Papel e Alvo" className="relative grid size-52 place-items-center rounded-full">
        {(p) => (
          <>
            <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden>
              <circle cx="50" cy="50" r="46" fill="var(--color-panel)" stroke="var(--color-line)" strokeWidth="5" />
              <circle cx="50" cy="50" r="46" fill="none" stroke="var(--color-cyan)" strokeWidth="5" pathLength="1" strokeDasharray={`${p} 1`} />
            </svg>
            <Fingerprint className={cx('relative size-20', p > 0 ? 'text-cyan' : 'text-muted')} strokeWidth={1.2} aria-hidden />
          </>
        )}
      </Hold>
      <p className="font-semibold">Segure por 2s para ver seu Papel e Alvo</p>
    </div>
  );
}

export function Onboarding() {
  const { lives } = useGameContext().state.room.settings;
  const [slide, setSlide] = useState(0);
  const touch = useRef(null);
  const last = SLIDES.length;
  const go = (n) => setSlide(Math.max(0, Math.min(last, n)));

  if (slide === last) {
    return (
      <main className="page flex min-h-dvh flex-col">
        <Reveal />
      </main>
    );
  }
  const { title, text, art } = SLIDES[slide];
  return (
    <main
      className="page flex min-h-dvh flex-col"
      onTouchStart={(e) => {
        touch.current = e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        const dx = e.changedTouches[0].clientX - touch.current;
        if (Math.abs(dx) > 50) go(slide + (dx < 0 ? 1 : -1));
      }}
    >
      <button type="button" onClick={() => go(last)} className="-mr-2 self-end p-2 text-sm font-semibold text-muted">
        Pular
      </button>
      <div key={slide} className="rise flex flex-1 flex-col justify-center gap-8" aria-live="polite">
        {art === 'roles' && <RoleList />}
        {art === 'points' && <Prices />}
        {art === 'round' && <Steps />}
        {SCENES[art] && <Art scene={art} />}
        <div>
          <h1 className="display text-5xl">{title}</h1>
          <p className="mt-4 text-lg text-muted">{typeof text === 'function' ? text(lives) : text}</p>
        </div>
      </div>
      <div className="mt-8 flex items-center gap-4">
        <div className="flex" role="group" aria-label="Páginas">
          {SLIDES.map((s, i) => (
            <button key={s.title} type="button" onClick={() => go(i)} aria-label={`Página ${i + 1}`} aria-current={i === slide} className="grid h-8 w-4 place-items-center">
              <span className={cx('h-2 rounded-full transition-all', i === slide ? 'w-4 bg-cyan' : 'w-2 bg-line')} />
            </button>
          ))}
        </div>
        <Button className="flex-1" onClick={() => go(slide + 1)}>
          Continuar <ArrowRight className="size-4" aria-hidden />
        </Button>
      </div>
    </main>
  );
}
