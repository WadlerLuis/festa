/**
 * Como foi a entrega do último aviso geral por WhatsApp. Serve para o app avisar
 * o anfitrião quando algo falha. Não é segredo: todo aviso vai igual para a sala
 * inteira, então saber quem não recebeu não conta nada sobre o jogo.
 */
import { WhatsappMessage } from '../models/index.js';

/** Uma falha isolada se resolve sozinha; a partir da segunda, vale avisar alguém. */
const TRIES_TO_WORRY = 2;

const isProblem = (m) => m.status === 'FAILED' || m.status === 'EXPIRED' || (m.status === 'QUEUED' && m.tries >= TRIES_TO_WORRY);

export const lastWaveOf = async (roomId) =>
  (await WhatsappMessage.findOne({ roomId, wave: { $exists: true } }).sort({ _id: -1 }).select('wave').lean())?.wave ?? null;

export async function loadDelivery(roomId) {
  const wave = await lastWaveOf(roomId);
  if (!wave) return null;
  const messages = await WhatsappMessage.find({ wave }).sort({ _id: 1 }).lean();
  return {
    wave,
    kind: messages[0].kind,
    body: messages[0].body,
    at: messages[0].createdAt,
    total: messages.length,
    sent: messages.filter((m) => m.status === 'SENT').length,
    problems: messages.filter(isProblem).map((m) => ({ playerId: m.playerId, name: m.toName, reason: m.reason ?? null })),
  };
}
