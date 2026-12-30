import { useEffect, useRef, useState } from 'react';
import { store } from '../lib/api.js';
import { cx } from './ui.jsx';

const SEEN_KEY = 'co.lastNotice';
// Estes avisos já abrem uma tela inteira: repetir no topo só atrapalha.
const HAS_OWN_SCREEN = new Set(['WELCOME', 'GAME_STARTED', 'VICTIM_ALERT', 'PROOF_REQUESTED', 'VERDICT_REQUESTED', 'ELIMINATED', 'TIEBREAK', 'GAME_OVER']);

export function Toasts({ flash, notices }) {
  const [queue, setQueue] = useState([]);
  const lastSeen = useRef(store.get(SEEN_KEY));

  useEffect(() => {
    if (flash) setQueue((q) => [...q.filter((t) => t.title !== flash.title), flash].slice(-3));
  }, [flash]);

  useEffect(() => {
    const newest = notices?.[notices.length - 1];
    if (!newest || newest.id === lastSeen.current) return;
    const from = notices.findIndex((n) => n.id === lastSeen.current);
    // Primeira visita neste aparelho: mostra só o aviso mais recente.
    const fresh = (from >= 0 ? notices.slice(from + 1) : [newest]).filter((n) => !HAS_OWN_SCREEN.has(n.kind));
    lastSeen.current = newest.id;
    store.set(SEEN_KEY, newest.id);
    if (fresh.length) setQueue((q) => [...q, ...fresh].slice(-3));
  }, [notices]);

  const first = queue[0];
  useEffect(() => {
    if (!first) return undefined;
    const t = setTimeout(() => setQueue((q) => q.filter((x) => x !== first)), 5000);
    return () => clearTimeout(t);
  }, [first]);

  // Embaixo, logo acima do menu: o topo é do tempo, do papel e dos pontos.
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] z-50 mx-auto flex max-w-120 flex-col gap-2 px-4">
      {queue.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => setQueue((q) => q.filter((x) => x !== t))}
          className={cx('rise pointer-events-auto rounded-xl border-l-4 bg-raised px-4 py-3 text-left shadow-xl shadow-black/50', t.tone === 'red' ? 'border-red' : 'border-cyan')}
        >
          <span className="block font-semibold">{t.title}</span>
          {t.text && <span className="block text-sm text-muted">{t.text}</span>}
        </button>
      ))}
    </div>
  );
}
