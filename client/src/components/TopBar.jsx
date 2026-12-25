import { CloudSun, WifiOff } from 'lucide-react';
import { PHASES, countdown, useGameContext, useNow } from '../lib/format.js';
import { Badge } from './ui.jsx';

const R = 15;
const LENGTH = 2 * Math.PI * R;
const ARCS = [
  [0, 0.5, 'var(--color-cyan)'],
  [0.5, 0.85, 'var(--color-amber)'],
  [0.85, 1, 'var(--color-red)'],
];

/** Anel com as três fases em escala real; a parte já vivida fica apagada. */
function PhaseRing({ elapsed }) {
  return (
    <svg viewBox="0 0 36 36" className="size-11 shrink-0 -rotate-90" aria-hidden>
      {ARCS.map(([from, to, color]) => {
        const start = Math.max(from, Math.min(to, elapsed));
        const gap = 0.012;
        const arc = (a, b, stroke) =>
          b - a > gap && (
            <circle cx="18" cy="18" r={R} fill="none" stroke={stroke} strokeWidth="4" strokeDasharray={`${(b - a - gap) * LENGTH} ${LENGTH}`} strokeDashoffset={-a * LENGTH} />
          );
        return (
          <g key={from}>
            {arc(from, start, 'var(--color-line)')}
            {arc(start, to, color)}
          </g>
        );
      })}
    </svg>
  );
}

export function TopBar() {
  const { state, connected, setDiscreet } = useGameContext();
  const now = useNow();
  const { startedAt, endsAt, phase, sleeping } = state.room;
  const start = Date.parse(startedAt);
  const elapsed = Math.min(1, Math.max(0, (now - start) / (Date.parse(endsAt) - start)));
  const { label, tone } = PHASES[phase];
  return (
    <header className="sticky top-0 z-20 -mx-5 -mt-5 mb-5 flex items-center gap-3 bg-ink/95 px-5 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3 backdrop-blur">
      <PhaseRing elapsed={elapsed} />
      <div className="min-w-0 flex-1">
        <p className="text-xs leading-none whitespace-nowrap text-muted">O jogo acaba em</p>
        <p className="display tnum mt-1 text-2xl" role="timer" aria-label="Tempo restante da partida">
          {countdown(endsAt, now)}
        </p>
        <div className="mt-1 flex items-center gap-1.5">
          <Badge tone={tone}>{label}</Badge>
          {sleeping && <Badge>Soneca</Badge>}
          {!connected && (
            <Badge tone="amber">
              <WifiOff className="size-3" aria-hidden /> Reconectando
            </Badge>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => setDiscreet(true)}
        className="flex min-h-11 items-center gap-2 rounded-xl bg-raised px-3 text-sm font-semibold hover:bg-line"
      >
        <CloudSun className="size-4" aria-hidden />
        Modo Discreto
      </button>
    </header>
  );
}
