import { cx } from './ui.jsx';

const initials = (name) => {
  const words = name.split(' ');
  return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : (words[0][1] ?? ''))).toUpperCase();
};

/** O círculo da sala: cada pessoa que entra ocupa um lugar no anel. */
export function Circle({ players, children }) {
  const size = players.length > 20 ? 26 : players.length > 12 ? 34 : 42;
  const radius = 50 - (size / 280) * 50 - 1;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-72">
      <svg viewBox="0 0 100 100" className="absolute inset-0" aria-hidden>
        <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--color-line)" strokeWidth="0.6" strokeDasharray="1.5 2.5" strokeLinecap="round" />
      </svg>
      {players.map((p, i) => {
        const angle = (i / players.length) * 2 * Math.PI - Math.PI / 2;
        return (
          <span
            key={p.id}
            title={p.name}
            className={cx(
              'absolute grid -translate-1/2 place-items-center rounded-full border-2 border-ink font-semibold transition-all duration-500',
              p.isMe ? 'bg-cyan text-ink' : p.isHost ? 'bg-amber text-ink' : 'bg-raised text-text',
            )}
            style={{
              width: size,
              height: size,
              fontSize: size * 0.36,
              left: `${50 + radius * Math.cos(angle)}%`,
              top: `${50 + radius * Math.sin(angle)}%`,
            }}
          >
            {initials(p.name)}
          </span>
        );
      })}
      <div className="absolute inset-[22%] grid place-items-center text-center">{children}</div>
    </div>
  );
}
