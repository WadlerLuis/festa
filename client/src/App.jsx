import { WifiOff } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Toasts } from './components/Toasts.jsx';
import { Button } from './components/ui.jsx';
import { GameContext } from './lib/format.js';
import { useGame } from './lib/useGame.js';
import { usePush } from './lib/usePush.js';
import { Dashboard } from './screens/Dashboard.jsx';
import { HunterProof, VictimAlert, VictimVerdict } from './screens/Dispute.jsx';
import { Entry } from './screens/Entry.jsx';
import { Ghost } from './screens/Ghost.jsx';
import { Lobby } from './screens/Lobby.jsx';
import { Onboarding } from './screens/Onboarding.jsx';
import { VoteScreen } from './screens/Vote.jsx';

const Dossier = lazy(() => import('./screens/Dossier.jsx'));
const Debug = lazy(() => import('./screens/Debug.jsx'));

// Quem decide a tela é o servidor (`state.screen`).
const SCREENS = {
  LOBBY: Lobby,
  ONBOARDING: Onboarding,
  DASHBOARD: Dashboard,
  VICTIM_ALERT: VictimAlert,
  VICTIM_VERDICT: VictimVerdict,
  HUNTER_PROOF: HunterProof,
  GHOST: Ghost,
  VOTE: VoteScreen,
  DOSSIER: Dossier,
};

const Splash = ({ children }) => (
  <main className="page flex min-h-dvh flex-col items-center justify-center gap-5 text-center text-muted">{children}</main>
);

const invitedTo = () => window.location.pathname.match(/^\/room\/([A-Za-z0-9]+)/)?.[1]?.toUpperCase() ?? null;
// App instalado no iPhone: começa sem sessão, mas já sabe em qual sala entrar.
const installedFor = () => new URLSearchParams(window.location.search).get('sala');

export function App() {
  if (window.location.pathname === '/debug') {
    return (
      <Suspense fallback={<Splash>Carregando…</Splash>}>
        <Debug />
      </Suspense>
    );
  }
  return <Game />;
}

function Game() {
  const game = useGame();
  const { state, status, open, act } = game;
  const push = usePush(game.token);
  const [invite, setInvite] = useState(invitedTo);
  const [suggested] = useState(installedFor);
  const [flash, setFlash] = useState(null);

  /** Executa um comando e mostra o erro, se houver. Devolve undefined em caso de erro. */
  const run = useCallback(
    async (...args) => {
      try {
        return (await act(...args)) ?? true;
      } catch (err) {
        setFlash({ id: Date.now(), title: err.message, tone: 'red' });
        return undefined;
      }
    },
    [act],
  );

  const context = useMemo(
    () => ({
      ...game,
      run,
      push,
      flash: setFlash,
      // Quem sai do aparelho não deixa os avisos chegando nele.
      forget: () => push.release().finally(game.forget),
    }),
    [game, run, push],
  );

  const code = state?.room.code;
  const otherRoom = Boolean(invite && code && invite !== code);
  useEffect(() => {
    if (code && !otherRoom) window.history.replaceState(null, '', `/room/${code}`);
  }, [code, otherRoom]);

  const roomForIcon = code ?? invite;
  useEffect(() => {
    document.querySelector('link[rel=manifest]').href = `/manifest.webmanifest${roomForIcon ? `?sala=${roomForIcon}` : ''}`;
  }, [roomForIcon]);

  useEffect(() => {
    document.title = state?.appName ?? document.title;
  }, [state?.appName]);
  const caseText = { VICTIM_ALERT: state?.accused, VICTIM_VERDICT: state?.accused, HUNTER_PROOF: state?.proof }[state?.screen]?.missionText ?? '';
  useEffect(() => {
    if (state?.screen === 'VICTIM_ALERT') navigator.vibrate?.([200, 100, 200, 100, 400]);
  }, [state?.screen, caseText]);

  // Duas acusações seguidas usam a mesma tela: a segunda precisa começar do zero.
  let content;
  if (status === 'loading') content = <Splash>Carregando…</Splash>;
  else if (status === 'offline') {
    content = (
      <Splash>
        <WifiOff className="size-8" aria-hidden />
        <p>Não conseguimos falar com o servidor. Tentando de novo…</p>
        <Button variant="quiet" className="max-w-60" onClick={game.refresh}>
          Tentar agora
        </Button>
      </Splash>
    );
  } else if (status === 'none' || otherRoom) {
    content = (
      <Entry
        invite={invite}
        suggested={suggested}
        farewell={game.farewell}
        currentRoom={otherRoom ? code : null}
        onStay={() => setInvite(null)}
        onEnter={(token, next) => {
          setInvite(null);
          open(token, next);
        }}
      />
    );
  } else {
    const Screen = SCREENS[state.screen];
    content = (
      <Suspense fallback={<Splash>Abrindo o dossiê…</Splash>}>
        <Screen key={`${state.screen}:${caseText}`} />
      </Suspense>
    );
  }

  return (
    <GameContext.Provider value={context}>
      {content}
      <Toasts flash={flash} notices={status === 'ready' && !otherRoom ? state.notices : null} />
    </GameContext.Provider>
  );
}
