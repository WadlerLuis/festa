/**
 * Imagem do pódio enviada no fim da partida: os 3 últimos sobreviventes. É a única
 * coisa com nomes que sai por WhatsApp, e só existe quando não há mais segredo.
 */
import { createRequire } from 'node:module';
import { GlobalFonts, createCanvas } from '@napi-rs/canvas';

const { resolve } = createRequire(import.meta.url);
for (const [family, file] of [
  ['Podium Display', 'big-shoulders/files/big-shoulders-latin-wght-normal.woff2'],
  ['Podium Text', 'instrument-sans/files/instrument-sans-latin-wght-normal.woff2'],
]) {
  GlobalFonts.registerFromPath(resolve(`@fontsource-variable/${file}`), family);
}

const SIZE = 1080;
// As mesmas cores do app (client/src/index.css).
const COLOR = { ink: '#0b0f19', panel: '#1c2539', line: '#2a354f', text: '#e9edf7', muted: '#97a3be', amber: '#f6b13d' };
// 2º, 1º, 3º: a ordem de um pódio de verdade.
const STEPS = [
  { place: 2, x: 70, height: 250, fill: COLOR.panel, ink: COLOR.text },
  { place: 1, x: 390, height: 350, fill: COLOR.amber, ink: COLOR.ink },
  { place: 3, x: 710, height: 180, fill: COLOR.panel, ink: COLOR.text },
];
const STEP_WIDTH = 300;
const FLOOR = 960;

const display = (size) => `800 ${size}px "Podium Display"`;
const text = (size, weight = 500) => `${weight} ${size}px "Podium Text"`;

/** As fontes só têm letras latinas: um emoji no nome viraria um quadrado vazio. */
const printable = (name) => name.replace(/[^\p{Script=Latin}\p{N}\p{P}\p{Zs}\p{M}]/gu, '').replace(/\s+/g, ' ').trim() || 'Sem nome';

/** Quebra em até 3 linhas e diminui a letra até caber. */
function fitName(g, name, width) {
  for (let size = 76; size >= 28; size -= 4) {
    g.font = display(size);
    const lines = [''];
    for (const word of name.split(' ')) {
      const longer = `${lines.at(-1)} ${word}`.trim();
      if (!lines.at(-1) || g.measureText(longer).width <= width) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    if (lines.length <= 3 && lines.every((line) => g.measureText(line).width <= width)) return { size, lines };
  }
  let short = name;
  while (g.measureText(`${short}…`).width > width) short = short.slice(0, -1);
  return { size: 28, lines: [`${short}…`] };
}

/** @param {{appName: string, podium: {name: string, points: number}[]}} data do 1º ao 3º lugar */
export function renderPodium({ appName, podium }) {
  const canvas = createCanvas(SIZE, SIZE);
  const g = canvas.getContext('2d');
  g.fillStyle = COLOR.ink;
  g.fillRect(0, 0, SIZE, SIZE);
  g.textAlign = 'center';

  // O círculo do jogo, tracejado, atrás do pódio.
  g.strokeStyle = COLOR.line;
  g.lineWidth = 5;
  g.setLineDash([10, 22]);
  g.lineCap = 'round';
  g.beginPath();
  g.arc(SIZE / 2, 670, 415, 0, 2 * Math.PI);
  g.stroke();
  g.setLineDash([]);
  g.fillRect(0, FLOOR, SIZE, SIZE - FLOOR);

  g.fillStyle = COLOR.muted;
  g.font = text(34);
  g.fillText(printable(appName), SIZE / 2, 90);
  g.fillStyle = COLOR.text;
  g.font = display(92);
  g.fillText(podium.length < 3 ? 'Os últimos sobreviventes' : 'Os 3 últimos sobreviventes', SIZE / 2, 185);

  for (const { place, x, height, fill, ink } of STEPS) {
    const person = podium[place - 1];
    if (!person) continue;
    const center = x + STEP_WIDTH / 2;
    const top = FLOOR - height;
    g.fillStyle = fill;
    g.beginPath();
    g.roundRect(x, top, STEP_WIDTH, height, [28, 28, 0, 0]);
    g.fill();
    g.fillStyle = ink;
    g.font = display(150);
    g.fillText(String(place), center, top + 145);

    g.fillStyle = COLOR.muted;
    g.font = text(30);
    g.fillText(Math.abs(person.points) === 1 ? `${person.points} ponto` : `${person.points} pontos`, center, top - 26);
    const { size, lines } = fitName(g, printable(person.name), STEP_WIDTH);
    g.fillStyle = place === 1 ? COLOR.amber : COLOR.text;
    lines.toReversed().forEach((line, i) => g.fillText(line, center, top - 78 - i * size));
  }
  return canvas.toBuffer('image/png');
}
