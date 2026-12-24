import { ArrowRight, EyeOff, Fingerprint } from 'lucide-react';
import { useRef, useState } from 'react';
import { RoleIcon, RoleList } from '../components/Roles.jsx';
import { Button, Hold, cx } from '../components/ui.jsx';
import { ROLES, useGameContext } from '../lib/format.js';

const SLIDES = [
  { title: 'Todos formam um círculo', text: 'Você caça uma pessoa, e outra pessoa caça você. Ninguém sabe quem é quem.', art: 'circle' },
  { title: 'Cumpra a missão sem ser notado', text: 'Sua missão é fazer o alvo agir sem desconfiar. Conseguiu? Avise no app. A vítima só fica sabendo minutos depois.', art: 'mission' },
  { title: 'Você tem um papel secreto', text: 'Cada papel tem um poder. De tempos em tempos, os papéis mudam.', art: 'roles' },
  { title: 'Pego? Aceite ou conteste', text: 'Você vê só a causa da morte. Se for mentira, conteste: o caçador precisa provar. E cada um tem 1 Juramento no jogo inteiro.', art: 'dispute' },
  { title: 'O último do círculo vence', text: 'Quem elimina o alvo herda o alvo dele. No fim, o Dossiê revela tudo o que aconteceu.', art: 'last' },
];

const DOTS = Array.from({ length: 8 }, (_, i) => {
  const a = (i / 8) * 2 * Math.PI - Math.PI / 2;
  return [50 + 34 * Math.cos(a), 50 + 34 * Math.sin(a)];
});
// Quais pontos do círculo aparecem em cada cena, e com que cor.
const SCENES = {
  circle: () => 'var(--color-text)',
  mission: (i) => ({ 0: 'var(--color-cyan)', 1: 'var(--color-text)' })[i] ?? 'var(--color-line)',
  dispute: (i) => ({ 0: 'var(--color-line)', 1: 'var(--color-red)' })[i] ?? 'var(--color-line)',
  last: (i) => (i === 0 ? 'var(--color-cyan)' : null),
};

function Art({ scene }) {
  const color = SCENES[scene];
  return (
    <svg viewBox="0 0 100 100" className="mx-auto size-56" aria-hidden>
      <circle cx="50" cy="50" r="34" fill="none" stroke="var(--color-line)" strokeWidth="0.8" strokeDasharray="1.5 3" strokeLinecap="round" />
      {scene === 'mission' && <path d="M50 16 A34 34 0 0 1 74 26" fill="none" stroke="var(--color-cyan)" strokeWidth="2" />}
      {scene === 'dispute' && <circle cx={DOTS[1][0]} cy={DOTS[1][1]} r="10" fill="none" stroke="var(--color-red)" strokeWidth="1.2" />}
      {DOTS.map(([x, y], i) => color(i) && <circle key={i} cx={x} cy={y} r={scene === 'last' ? 8 : 5.5} fill={color(i)} />)}
    </svg>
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
          Alguém chegou perto? O <strong className="text-text">Modo Discreto</strong> vira uma tela de clima. Para voltar, segure 2s na temperatura.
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
        {art === 'roles' ? <RoleList /> : <Art scene={art} />}
        <div>
          <h1 className="display text-5xl">{title}</h1>
          <p className="mt-4 text-lg text-muted">{text}</p>
        </div>
      </div>
      <div className="mt-8 flex items-center gap-5">
        <div className="flex gap-1" role="group" aria-label="Páginas">
          {SLIDES.map((s, i) => (
            <button key={s.title} type="button" onClick={() => go(i)} aria-label={`Página ${i + 1}`} aria-current={i === slide} className="grid size-7 place-items-center">
              <span className={cx('h-2 rounded-full transition-all', i === slide ? 'w-5 bg-cyan' : 'w-2 bg-line')} />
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
