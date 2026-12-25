import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { request, store } from './api.js';

const OFF_KEY = 'co.pushOff';
const READY_MS = 10_000;
const SUBSCRIBE_MS = 25_000;

const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const toBytes = (base64url) => Uint8Array.from(atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const sameKey = (a, b) => a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

// O navegador pode nunca responder: sem internet na primeira abertura, ou em celular
// sem os serviços do Google, por exemplo.
const within = (ms, promise) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('sem resposta do navegador')), ms))]);
const current = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();

/** Inscreve este aparelho, ou renova a inscrição que ele já tem. */
async function register(welcome) {
  const [{ pushManager }, { pushKey }] = await Promise.all([within(READY_MS, navigator.serviceWorker.ready), request('GET', '/config')]);
  const key = toBytes(pushKey);
  let subscription = await pushManager.getSubscription();
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await within(SUBSCRIBE_MS, pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  const { endpoint, keys } = subscription.toJSON();
  await request('POST', '/push/subscribe', { endpoint, keys, welcome });
}

/**
 * Avisos do jogo no celular, com o app fechado.
 * status: ON | OFF | BLOCKED | INSTALL (iPhone fora da tela de início) | UNSUPPORTED | null (conferindo)
 */
export function usePush(token) {
  const [status, setStatus] = useState(null);
  const seen = useRef(null);

  const check = useCallback(async () => {
    if (!supported) return setStatus(isApple && !installed ? 'INSTALL' : 'UNSUPPORTED');
    const { permission } = Notification;
    seen.current = permission;
    if (permission === 'denied') return setStatus('BLOCKED');
    if (permission !== 'granted' || store.get(OFF_KEY)) return setStatus('OFF');
    return register(false).then(
      () => setStatus('ON'),
      async () => setStatus((await current().catch(() => null)) ? 'ON' : 'OFF'),
    );
  }, []);

  useEffect(() => {
    if (!token) return undefined;
    check();
    // A pessoa pode ter liberado ou bloqueado os avisos nas configurações do celular.
    const wake = () => {
      if (document.visibilityState === 'visible' && supported && Notification.permission !== seen.current) check();
    };
    document.addEventListener('visibilitychange', wake);
    return () => document.removeEventListener('visibilitychange', wake);
  }, [token, check]);

  /** Precisa ser chamado direto do toque: sem isso, o celular nem mostra o pedido. */
  const enable = useCallback(async () => {
    const permission = await Notification.requestPermission();
    seen.current = permission;
    if (permission !== 'granted') return setStatus(permission === 'denied' ? 'BLOCKED' : 'OFF');
    await register(true);
    store.set(OFF_KEY, null);
    return setStatus('ON');
  }, []);

  /** Tira este aparelho da lista, sem mexer na escolha da pessoa. */
  const release = useCallback(async () => {
    if (!supported) return;
    const subscription = await current().catch(() => null);
    if (subscription) await request('POST', '/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
  }, []);

  const disable = useCallback(async () => {
    store.set(OFF_KEY, '1');
    await release();
    await (await current())?.unsubscribe();
    setStatus('OFF');
  }, [release]);

  return useMemo(() => ({ status, enable, disable, release }), [status, enable, disable, release]);
}
