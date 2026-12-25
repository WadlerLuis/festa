import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { request, session } from './api.js';

/**
 * Estado da partida. O servidor manda a tela pronta (`state.screen`); aqui só
 * guardamos o último estado recebido e a diferença entre os relógios.
 */
export function useGame() {
  const [state, setState] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | ready | none | offline
  const [connected, setConnected] = useState(false);
  const [token, setToken] = useState(null);
  const [farewell, setFarewell] = useState(null);
  const offset = useRef(0);
  const latest = useRef(0);

  const receive = useCallback((next) => {
    const at = Date.parse(next.serverNow);
    // HTTP e socket podem chegar fora de ordem: o mais novo ganha.
    if (at < latest.current) return;
    latest.current = at;
    offset.current = at - Date.now();
    setState(next);
    setStatus('ready');
  }, []);

  const open = useCallback(
    (nextToken, nextState) => {
      latest.current = 0;
      session.save(nextToken, nextState.room.code);
      setToken(nextToken);
      setFarewell(null);
      receive(nextState);
    },
    [receive],
  );

  const drop = useCallback((message = null) => {
    session.clear();
    latest.current = 0;
    setToken(null);
    setState(null);
    setStatus('none');
    setFarewell(message);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const { token: t, state: s } = await request('GET', '/session');
      session.save(t, s.room.code);
      setToken(t);
      receive(s);
    } catch (err) {
      if (err.status === 401) drop();
      else setStatus((x) => (x === 'loading' ? 'offline' : x));
    }
  }, [receive, drop]);

  useEffect(() => {
    // Link mágico do WhatsApp: guarda o token e tira ele da barra de endereço.
    const magic = window.location.pathname.match(/^\/j\/([A-Za-z0-9_-]+)$/);
    if (magic) {
      session.save(magic[1], null);
      window.history.replaceState(null, '', '/');
    }
    refresh();
  }, [refresh]);

  // Servidor fora do ar por um instante (uma atualização, por exemplo): volta sozinho.
  useEffect(() => {
    if (status !== 'offline') return undefined;
    const retry = setInterval(refresh, 5_000);
    return () => clearInterval(retry);
  }, [status, refresh]);

  useEffect(() => {
    if (!token) return undefined;
    const socket = io({ auth: { token } });
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('state', receive);
    socket.on('session:gone', () => drop('Você não está mais nessa sala.'));
    // Celular volta do bolso com o socket morto: busca o estado na hora.
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      if (!socket.connected) socket.connect();
      refresh();
    };
    document.addEventListener('visibilitychange', wake);
    const poll = setInterval(() => {
      if (socket.connected) return;
      // Se o servidor recusou a conexão, o socket desiste de vez até alguém chamar.
      if (!socket.active) socket.connect();
      refresh();
    }, 15_000);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      clearInterval(poll);
      socket.disconnect();
      setConnected(false);
    };
  }, [token, receive, refresh, drop]);

  const act = useCallback(
    async (path, body = {}, method = 'POST') => {
      try {
        const { result, state: next } = await request(method, path, body);
        if (next) receive(next);
        return result;
      } catch (err) {
        if (err.status === 401) drop(err.message);
        // O estado mudou por baixo (prazo venceu, por exemplo), ou a conexão caiu e
        // não sabemos se o servidor recebeu: mostra o que vale de verdade.
        else if (err.status === 409 || err.status === 0) refresh();
        throw err;
      }
    },
    [receive, refresh, drop],
  );

  const forget = useCallback(async () => {
    await request('POST', '/session/forget', {}).catch(() => {});
    drop();
  }, [drop]);

  const serverNow = useCallback(() => Date.now() + offset.current, []);

  return { state, status, connected, farewell, token, open, act, forget, refresh, serverNow };
}
