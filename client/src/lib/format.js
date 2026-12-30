import { createContext, useContext, useEffect, useState } from 'react';

export const GameContext = createContext(null);
export const useGameContext = () => useContext(GameContext);

/** Hora do servidor, atualizada a cada segundo. */
export function useNow() {
  const { serverNow } = useGameContext();
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(t);
  }, [serverNow]);
  return now;
}

const pad = (n) => String(n).padStart(2, '0');

/** Contagem regressiva: 31:42:10, ou 04:59 quando falta menos de uma hora. */
export function countdown(until, now) {
  const s = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  const h = Math.floor(s / 3600);
  const rest = `${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  return h ? `${h}:${rest}` : rest;
}

const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dayTime = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
export const clockTime = (date) => time.format(new Date(date));
export const dayAndTime = (date) => dayTime.format(new Date(date)).replace('.', '');

const fullDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
/** "sexta-feira, 25 de dezembro às 23:00" */
export const endLabel = (date) => fullDate.format(new Date(date)).replace(/,? (?=\d{2}:\d{2}$)/, ' às ').replace('às às', 'às');

/** Valor de <input type="datetime-local">, na hora do aparelho. */
export function toLocalInput(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function maskPhone(value) {
  let d = value.replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  const cut = d.length === 11 ? 7 : 6;
  return `(${d.slice(0, 2)}) ${d.slice(2, cut)}-${d.slice(cut)}`;
}

export const seconds = (s) => (s < 60 ? `${s} s` : `${Math.round(s / 60)} min`);
export const livesLabel = (n) => (n === 1 ? '1 vida' : `${n} vidas`);
export const pointsLabel = (n) => (Math.abs(n) === 1 ? `${n} ponto` : `${n} pontos`);
/** O que acontece com quem fica por último na rodada. */
export const exitLabel = (lives) => (lives > 1 ? 'perde uma vida' : 'sai do jogo');
/** "45 min", "1 h" ou "1 h 20 min" */
export function duration(ms) {
  const min = Math.round(ms / 60_000);
  return [min >= 60 && `${Math.floor(min / 60)} h`, (min % 60 || min < 60) && `${min % 60} min`].filter(Boolean).join(' ');
}
export const hour = (h) => `${pad(h)}h`;

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Sem HTTPS (teste na rede local) a API moderna não existe.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

export const PHASES = {
  WARMUP: { label: 'Aquecimento', tone: 'cyan' },
  ACCELERATION: { label: 'Aceleração', tone: 'amber' },
  SUDDEN_DEATH: { label: 'Morte Súbita', tone: 'red' },
};

export const ROLES = {
  SURVIVOR: {
    name: 'Sobrevivente',
    power: 'Trocar Missão',
    charges: 2,
    text: 'Não gostou da sua missão? Sorteie outra, até 2 vezes.',
    how: 'O botão Trocar Missão fica no cartão Sua missão. O alvo também muda.',
  },
  MEDIC: {
    name: 'Médico',
    power: 'Escudo',
    charges: 1,
    text: 'Na primeira vez que te pegarem, não vale: você não perde ponto, e o caçador não ganha nada.',
    how: 'O escudo funciona sozinho, você não precisa fazer nada.',
  },
  DETECTIVE: {
    name: 'Detetive',
    power: 'Radar',
    charges: 1,
    text: 'Revela 1 pista verdadeira sobre quem está te caçando.',
    how: 'A pista vale para agora: quem te caça muda sempre.',
  },
  SABOTEUR: {
    name: 'Sabotador',
    power: 'Alarme',
    charges: 2,
    text: 'O impostor da festa: troca de surpresa a missão de quem você escolher, até 2 vezes.',
    how: 'O jogo também troca missões do nada, então ninguém sabe se foi você.',
  },
};
