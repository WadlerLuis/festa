import { useEffect, useState } from 'react';
import { Banner, Button, Field, cx, inputClass } from '../components/ui.jsx';
import { request } from '../lib/api.js';
import { maskPhone } from '../lib/format.js';

const appName = () => document.querySelector('meta[name="application-name"]').content;

/** Círculo incompleto: falta a sua parte. */
function Mark() {
  return (
    <svg viewBox="0 0 64 64" className="size-16" aria-hidden>
      <circle cx="32" cy="32" r="25" fill="none" stroke="var(--color-cyan)" strokeWidth="5" strokeDasharray="5.6 7.49" transform="rotate(-90 32 32)" />
      <circle cx="32" cy="7" r="6.5" fill="var(--color-red)" />
    </svg>
  );
}

export function Entry({ invite, suggested, farewell, currentRoom, onStay, onEnter }) {
  const [mode, setMode] = useState(invite || suggested ? 'join' : null);
  const [code, setCode] = useState(invite ?? suggested ?? '');
  const [realName, setRealName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [room, setRoom] = useState(null);

  useEffect(() => {
    if (!invite) return;
    request('GET', `/rooms/${invite}`)
      .then(setRoom)
      .catch((err) => setError(err.message));
  }, [invite]);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const body = { realName, whatsapp };
      const res = await request('POST', mode === 'create' ? '/rooms' : `/rooms/${encodeURIComponent(code.trim())}/join`, body);
      onEnter(res.token, res.state);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const joining = mode === 'join';
  return (
    <main className="page flex min-h-dvh flex-col justify-center gap-8">
      <header>
        <Mark />
        <h1 className="display mt-5 text-6xl">{appName()}</h1>
        <p className="mt-3 text-lg text-muted">Cada convidado tem um alvo e uma missão secreta. A cada rodada sai no máximo 1. Vence quem sobrar.</p>
      </header>

      {farewell && <Banner>{farewell}</Banner>}
      {currentRoom && (
        <Banner tone="cyan">
          Você já está na sala {currentRoom}. Entrar em outra troca a sala deste aparelho.{' '}
          <button type="button" onClick={onStay} className="font-semibold underline">
            Voltar para a sala {currentRoom}
          </button>
        </Banner>
      )}

      {!mode && (
        <div className="space-y-3">
          <Button onClick={() => setMode('join')}>Entrar em uma sala</Button>
          <Button variant="outline" onClick={() => setMode('create')}>
            Criar Nova Sala
          </Button>
        </div>
      )}

      {mode && (
        <form onSubmit={submit} className="rise space-y-4">
          {room && (
            <p className="text-muted">
              Convite de <strong className="text-text">{room.hostName}</strong>, com {room.playerCount}{' '}
              {room.playerCount === 1 ? 'pessoa' : 'pessoas'} na sala.
              {room.status !== 'LOBBY' && ' A partida já começou: use o WhatsApp cadastrado para voltar.'}
            </p>
          )}
          {joining && (
            <Field label="Código da sala">
              {(id) => (
                <input
                  id={id}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  className={cx(inputClass, 'display text-3xl tracking-[0.2em]')}
                  placeholder="ABC23"
                  maxLength={5}
                  autoComplete="off"
                  autoCapitalize="characters"
                  required
                />
              )}
            </Field>
          )}
          <Field label="Seu nome" hint="Use o nome que todos conhecem: é ele que aparece para o seu caçador.">
            {(id) => (
              <input id={id} value={realName} onChange={(e) => setRealName(e.target.value)} className={inputClass} placeholder="Tia Conceição" maxLength={40} autoComplete="name" required />
            )}
          </Field>
          <Field label="WhatsApp" hint="Cada pessoa usa o seu. Confira bem: é com ele que você volta se o app fechar ou o celular mudar.">
            {(id) => (
              <input
                id={id}
                value={whatsapp}
                onChange={(e) => setWhatsapp(maskPhone(e.target.value))}
                className={cx(inputClass, 'tnum')}
                placeholder="(65) 99999-9999"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                required
              />
            )}
          </Field>
          {error && (
            <p role="alert" className="text-red">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {joining ? 'Entrar na sala' : 'Criar sala'}
          </Button>
          {!invite && (
            <Button
              variant="outline"
              onClick={() => {
                setMode(null);
                setError(null);
              }}
            >
              Voltar
            </Button>
          )}
        </form>
      )}
    </main>
  );
}
