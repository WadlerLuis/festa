import { Cloud, CloudMoon, CloudSun, Droplets, Moon, Sun, Wind } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Hold } from '../components/ui.jsx';
import { request } from '../lib/api.js';
import { useGameContext } from '../lib/format.js';

/** Curva plausível de temperatura: mínima às 5h, máxima às 15h. */
const temperature = (h) => Math.round(28 + 5 * Math.cos(((h - 15) / 24) * 2 * Math.PI));
const isNight = (h) => h < 6 || h >= 18;
const iconFor = (h) => (isNight(h) ? (h % 3 ? Moon : CloudMoon) : [Sun, CloudSun, Cloud][h % 3]);
// Telas que pedem uma resposta do jogador, disfarçadas de aviso do tempo.
const NEEDS_ACTION = new Set(['VICTIM_ALERT', 'VICTIM_VERDICT', 'HUNTER_PROOF']);

const longDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Disfarce. Usa a fonte do sistema para não ter nada da cara do jogo. */
export function Discreet({ onExit }) {
  const { state } = useGameContext();
  const [now, setNow] = useState(() => new Date());
  const [city, setCity] = useState('');
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    request('GET', '/config')
      .then((c) => setCity(c.city))
      .catch(() => {});
    return () => clearInterval(t);
  }, []);

  const h = now.getHours();
  const night = isNight(h);
  const NowIcon = iconFor(h);
  const hours = Array.from({ length: 6 }, (_, i) => (h + i + 1) % 24);
  return (
    <main
      className={`flex min-h-dvh flex-col items-center px-6 pt-[calc(env(safe-area-inset-top)+4rem)] pb-10 text-white ${night ? 'bg-linear-to-b from-[#101a3a] to-[#33476f]' : 'bg-linear-to-b from-[#2f7fd0] to-[#8fc3ee]'}`}
      style={{ fontFamily: 'system-ui, sans-serif' }}
    >
      <p className="text-lg first-letter:uppercase">{longDate.format(now)}</p>
      <p className="tnum text-8xl font-extralight">{now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>
      <p className="mt-10 text-xl">{city}</p>
      <Hold onComplete={onExit} aria-label={`${temperature(h)} graus`} className="flex items-center gap-4 rounded-3xl px-6 py-3 focus-visible:outline-white">
        {() => (
          <>
            <NowIcon className="size-14" strokeWidth={1.2} aria-hidden />
            <span className="text-7xl font-light">{temperature(h)}°</span>
          </>
        )}
      </Hold>
      <p className="mt-2 opacity-90">
        Máx. {temperature(15)}° Mín. {temperature(3)}°
      </p>
      <div className="mt-10 grid w-full max-w-100 grid-cols-6 rounded-2xl bg-white/15 py-4 text-center text-sm">
        {hours.map((x) => {
          const Icon = iconFor(x);
          return (
            <div key={x} className="flex flex-col items-center gap-2">
              <span className="opacity-80">{x}h</span>
              <Icon className="size-5" aria-hidden />
              <span>{temperature(x)}°</span>
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex w-full max-w-100 justify-around rounded-2xl bg-white/15 py-4 text-sm">
        <span className="flex items-center gap-2">
          <Droplets className="size-4" aria-hidden /> Umidade 64%
        </span>
        <span className="flex items-center gap-2">
          <Wind className="size-4" aria-hidden /> Vento 9 km/h
        </span>
      </div>
      {NEEDS_ACTION.has(state.screen) && <p className="mt-4 w-full max-w-100 rounded-2xl bg-white/15 px-4 py-3 text-sm">Aviso: possibilidade de tempestade na sua região.</p>}
    </main>
  );
}
