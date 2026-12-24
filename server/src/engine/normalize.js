import { GameError } from './errors.js';

/**
 * Normaliza um celular brasileiro para 55DD9XXXXXXXX.
 * Aceita com ou sem +55, com ou sem o nono dígito, com ou sem máscara.
 */
export function normalizeWhatsapp(input) {
  let d = String(input ?? '').replace(/\D/g, '');
  // Prefixo de discagem (0 + DDD + número). Fora desse tamanho, o zero é erro de digitação.
  if (d.startsWith('0') && d.length === 12) d = d.slice(1);
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  // Celular antigo sem o 9: DD + 8 dígitos começando em 6–9.
  if (/^\d{2}[6-9]\d{7}$/.test(d)) d = `${d.slice(0, 2)}9${d.slice(2)}`;
  if (!/^[1-9][1-9]9\d{8}$/.test(d)) {
    throw new GameError('INVALID_WHATSAPP', 'Informe um celular com DDD, por exemplo (65) 99999-9999.', 400);
  }
  return `55${d}`;
}

export function normalizeName(input) {
  const name = String(input ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length < 2 || name.length > 40) {
    throw new GameError('INVALID_NAME', 'O nome precisa ter entre 2 e 40 letras.', 400);
  }
  return name;
}

/** Forma comparável: sem acento, sem caixa. */
export const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
