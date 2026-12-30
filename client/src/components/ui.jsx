import { ChevronDown, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

export const cx = (...parts) => parts.filter(Boolean).join(' ');

const BUTTONS = {
  primary: 'bg-cyan text-ink hover:brightness-110',
  amber: 'bg-amber text-ink hover:brightness-110',
  green: 'bg-green text-ink hover:brightness-110',
  danger: 'bg-red text-ink hover:brightness-110',
  quiet: 'bg-raised text-text hover:bg-line',
  outline: 'border border-line text-text hover:bg-raised',
  dangerOutline: 'border border-red/50 text-red hover:bg-red/10',
};

/** Botão que segura o próprio "enviando…" enquanto `onClick` não termina. */
export function Button({ variant = 'primary', className, onClick, disabled, children, ...rest }) {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const handle = async (e) => {
    const result = onClick?.(e);
    if (!(result instanceof Promise)) return;
    setBusy(true);
    try {
      await result;
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <button
      type="button"
      {...rest}
      onClick={onClick && handle}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        'inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-center font-semibold transition active:scale-[0.98]',
        'disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100',
        BUTTONS[variant],
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Card({ className, children, ...rest }) {
  return (
    <section {...rest} className={cx('rounded-2xl bg-panel p-5', className)}>
      {children}
    </section>
  );
}

/** Cartão minimizado: uma linha com o essencial, e o resto só se a pessoa tocar. */
export function Fold({ icon: Icon, title, status, tone = 'text-muted', children }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-2xl bg-panel">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-14 w-full items-center gap-3 px-5 text-left">
        <Icon className="size-5 shrink-0 text-muted" aria-hidden />
        <span className="font-semibold whitespace-nowrap">{title}</span>
        <span className={cx('min-w-0 flex-1 truncate text-right text-sm', tone)}>{status}</span>
        <ChevronDown className={cx('size-5 shrink-0 text-muted transition', open && 'rotate-180')} aria-hidden />
      </button>
      {open && <div className="rise px-5 pb-5">{children}</div>}
    </section>
  );
}

const TONES = {
  cyan: 'bg-cyan/15 text-cyan',
  green: 'bg-green/15 text-green',
  amber: 'bg-amber/15 text-amber',
  red: 'bg-red/15 text-red',
  muted: 'bg-raised text-muted',
};
export function Badge({ tone = 'muted', className, children }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap', TONES[tone], className)}>
      {children}
    </span>
  );
}

export function Banner({ tone = 'amber', icon: Icon, children }) {
  return (
    <div className={cx('flex items-start gap-3 rounded-xl px-4 py-3 text-sm', TONES[tone])}>
      {Icon && <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <p>{children}</p>
    </div>
  );
}

export function Field({ label, hint, error, children }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {(error || hint) && <p className={cx('mt-1.5 text-sm', error ? 'text-red' : 'text-muted')}>{error || hint}</p>}
    </div>
  );
}

export const inputClass =
  'block w-full min-h-13 rounded-xl border border-line bg-panel px-4 py-3 text-base text-text placeholder:text-muted/60 focus:border-cyan focus:outline-none';

export function Select({ id, value, onChange, options, disabled }) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      className="min-h-11 rounded-lg border border-line bg-raised px-3 text-base disabled:opacity-50"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Toggle({ checked, onChange, label, hint }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor={id} className="text-sm">
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-muted">{hint}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx('relative h-8 w-14 shrink-0 rounded-full transition', checked ? 'bg-cyan' : 'bg-line')}
      >
        <span className={cx('absolute top-1 left-1 size-6 rounded-full bg-ink transition', checked && 'translate-x-6')} />
      </button>
    </div>
  );
}

/** Folha que sobe do rodapé, com <dialog> nativo: foco preso e Esc de graça. */
export function Sheet({ open, onClose, title, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-120 overflow-y-auto rounded-t-3xl bg-panel p-0 text-text backdrop:bg-black/70 sm:mb-auto sm:rounded-3xl"
    >
      {open && (
        <div className="rise p-6 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 className="display text-3xl">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Fechar" className="-m-2 p-2 text-muted">
              <X className="size-5" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/**
 * Segurar para confirmar. `children` recebe o progresso (0 a 1). Funciona com
 * toque, mouse e teclado (segurar Espaço ou Enter).
 */
export function Hold({ ms = 2000, onComplete, className, children, ...rest }) {
  const [progress, setProgress] = useState(0);
  const frame = useRef(0);
  const start = useRef(0);

  const stop = () => {
    cancelAnimationFrame(frame.current);
    start.current = 0;
    setProgress(0);
  };
  const begin = () => {
    if (start.current) return;
    start.current = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - start.current) / ms);
      setProgress(p);
      if (p < 1) frame.current = requestAnimationFrame(step);
      else {
        stop();
        navigator.vibrate?.(40);
        onComplete();
      }
    };
    frame.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const isKey = (e) => e.key === ' ' || e.key === 'Enter';
  return (
    <button
      type="button"
      {...rest}
      onPointerDown={(e) => e.button === 0 && begin()}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (!isKey(e)) return;
        e.preventDefault();
        begin();
      }}
      onKeyUp={(e) => isKey(e) && stop()}
      onBlur={stop}
      className={cx('touch-none select-none [-webkit-touch-callout:none]', className)}
    >
      {children(progress)}
    </button>
  );
}

export function HoldBar({ label, onComplete, tone = 'red' }) {
  return (
    <Hold
      onComplete={onComplete}
      className={cx('relative min-h-13 w-full overflow-hidden rounded-xl border px-5 py-3 font-semibold', tone === 'red' ? 'border-red/50 text-red' : 'border-cyan/50 text-cyan')}
    >
      {(p) => (
        <>
          <span className={cx('absolute inset-0 origin-left', tone === 'red' ? 'bg-red/30' : 'bg-cyan/30')} style={{ transform: `scaleX(${p})` }} />
          <span className="relative">{label}</span>
        </>
      )}
    </Hold>
  );
}
