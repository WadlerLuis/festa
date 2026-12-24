import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, cx, inputClass } from '../components/ui.jsx';
import { request } from '../lib/api.js';
import { dayAndTime } from '../lib/format.js';

const KEY = 'co.debugKey';
const TONE = { SENT: 'cyan', MOCKED: 'cyan', QUEUED: 'amber', FAILED: 'red', EXPIRED: 'muted' };

/** Transforma links em <a> sem usar HTML cru: o corpo tem nomes digitados por jogadores. */
const linkify = (body) =>
  body.split(/(https?:\/\/\S+)/).map((part, i) =>
    /^https?:/.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noreferrer" className="break-all text-cyan underline">
        {part}
      </a>
    ) : (
      part
    ),
  );

export default function Debug() {
  const [key, setKey] = useState(() => sessionStorage.getItem(KEY) ?? '');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      setData(await request('GET', '/debug/messages', undefined, { 'x-debug-key': key }));
      sessionStorage.setItem(KEY, key);
      setError(null);
    } catch (err) {
      setError(err.status === 404 || err.status === 401 ? 'O painel está desligado. Defina DEBUG_KEY no servidor.' : err.message);
      setData(null);
    }
  }, [key]);

  const unlocked = Boolean(data);
  useEffect(() => {
    if (!unlocked) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [unlocked, load]);

  return (
    <main className="page max-w-2xl space-y-5">
      <h1 className="display text-4xl">Mensagens de WhatsApp</h1>
      {!data && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            load();
          }}
        >
          <label htmlFor="key" className="block text-sm font-medium">
            Chave de debug
          </label>
          <input id="key" type="password" value={key} onChange={(e) => setKey(e.target.value)} className={inputClass} autoComplete="off" />
          {error && (
            <p role="alert" className="text-red">
              {error}
            </p>
          )}
          <Button type="submit">Abrir painel</Button>
        </form>
      )}
      {data && (
        <>
          <p className="text-muted">
            {data.mock ? 'Modo simulado: nada é enviado de verdade.' : 'Evolution API ativa.'}
          </p>
          <ul className="space-y-3">
            {data.messages.map((m) => (
              <li key={m.id} className="rounded-xl bg-panel p-4">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <strong>{m.toName}</strong>
                  <span className="tnum text-muted">{m.to}</span>
                  <Badge tone={TONE[m.status]}>{m.status}</Badge>
                  <time className="tnum ml-auto text-muted">{dayAndTime(m.at)}</time>
                </div>
                <p className="text-sm whitespace-pre-wrap">{linkify(m.body)}</p>
                {m.error && <p className={cx('mt-2 text-sm text-red')}>{m.error}</p>}
              </li>
            ))}
          </ul>
          {!data.messages.length && <p className="text-muted">Nenhuma mensagem ainda.</p>}
        </>
      )}
    </main>
  );
}
