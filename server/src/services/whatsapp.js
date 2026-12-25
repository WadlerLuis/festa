/**
 * Avisos por WhatsApp via Evolution API: o mesmo texto para a sala inteira, com o
 * link comum da sala (ver BROADCAST em engine/messages.js). O aviso de fim de jogo
 * leva a imagem do pódio.
 *
 * As mensagens passam por uma fila no MongoDB: o motor só enfileira, e este
 * serviço entrega em segundo plano, com novas tentativas. Um restart não perde
 * nem duplica avisos (cada um tem `dedupeKey` única).
 */
import { nanoid } from 'nanoid';
import { Player, WhatsappMessage } from '../models/index.js';
import { BROADCAST } from '../engine/messages.js';
import { ignoreDuplicates } from '../engine/RoomContext.js';
import { MIN, SEC } from '../engine/constants.js';
import { pointsOf } from '../engine/points.js';

const MAX_TRIES = 5;
const BACKOFF_MS = [10 * SEC, 30 * SEC, 90 * SEC, 5 * MIN];
// Aviso velho atrapalha mais do que ajuda.
const TTL_MS = 60 * MIN;
// Intervalo entre envios reais, para o número não parecer um robô de spam.
const PACING_MS = 1200;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class PermanentError extends Error {}

export class WhatsappService {
  #draining = false;
  // Última imagem gerada: a sala inteira recebe a mesma.
  #podium = { roomId: null, base64: null };

  constructor({ appName = '', mock, apiUrl, apiKey, instance, apiVersion = '2', appBaseUrl, clock = () => new Date(), log = console }) {
    Object.assign(this, { appName, mock, apiUrl, apiKey, instance, apiVersion, appBaseUrl, clock, log });
    if (!mock && !(apiUrl && apiKey && instance)) {
      throw new Error('WHATSAPP_MOCK=false exige EVOLUTION_API_URL, EVOLUTION_API_KEY e EVOLUTION_INSTANCE.');
    }
  }

  #document(room, { player, kind, dedupeKey }, now) {
    return {
      roomId: room._id,
      playerId: player._id,
      toName: player.realName,
      to: player.whatsapp,
      kind,
      body: `${BROADCAST[kind]}\n${this.appBaseUrl}/room/${room.code}`,
      nextAttemptAt: now,
      expiresAt: new Date(now.getTime() + TTL_MS),
      dedupeKey,
    };
  }

  /** Usado pelo motor. Grava na fila e acorda o entregador sem esperar por ele. */
  async enqueue(room, messages, now) {
    await WhatsappMessage.insertMany(
      messages.map((m) => this.#document(room, m, now)),
      { ordered: false },
    ).catch(ignoreDuplicates);
    this.kick();
  }

  kick() {
    this.drain().catch((err) => this.log.error('[whatsapp] falha ao processar a fila:', err.message));
  }

  /** Entrega tudo que está vencido na fila. Só roda uma vez por vez. */
  async drain() {
    if (this.#draining) return;
    this.#draining = true;
    try {
      for (;;) {
        const message = await WhatsappMessage.findOne({
          status: 'QUEUED',
          nextAttemptAt: { $lte: this.clock() },
        }).sort({ _id: 1 });
        if (!message) return;
        await this.#deliver(message);
        if (!this.mock) await sleep(PACING_MS);
      }
    } finally {
      this.#draining = false;
    }
  }

  async #deliver(message) {
    const now = this.clock();
    if (message.expiresAt <= now) {
      message.status = 'EXPIRED';
      return message.save();
    }
    try {
      if (this.mock) {
        this.log.info(`\n[whatsapp:mock] → ${message.toName} (${message.to}) [${message.kind}]\n${message.body}\n`);
        message.status = 'MOCKED';
      } else {
        await this.#send(message);
        message.status = 'SENT';
      }
      message.sentAt = now;
      message.lastError = undefined;
    } catch (err) {
      message.tries += 1;
      message.lastError = err.message;
      if (err instanceof PermanentError || message.tries >= MAX_TRIES) message.status = 'FAILED';
      else message.nextAttemptAt = new Date(now.getTime() + BACKOFF_MS[message.tries - 1]);
      this.log.warn(`[whatsapp] falha ao enviar ${message.kind} (tentativa ${message.tries}): ${err.message}`);
    }
    return message.save();
  }

  async #podiumOf(roomId) {
    if (this.#podium.roomId === String(roomId)) return this.#podium.base64;
    try {
      // Carregada só aqui: um problema na biblioteca de imagem não impede o jogo de rodar.
      const { renderPodium } = await import('./podium.js');
      const top = await Player.find({ roomId, placement: { $gte: 1, $lte: 3 } }).sort({ placement: 1 }).lean();
      const image = renderPodium({ appName: this.appName, podium: top.map((p) => ({ name: p.realName, points: pointsOf(p) })) });
      this.#podium = { roomId: String(roomId), base64: image.toString('base64') };
      return this.#podium.base64;
    } catch (err) {
      this.log.error('[whatsapp] não deu para gerar a imagem do pódio:', err.message);
      return null;
    }
  }

  async #send({ to: number, body: text, kind, roomId, tries }) {
    const v1 = this.apiVersion === '1';
    // Se a imagem não passar, o aviso vai só com o texto.
    const media = kind === 'FINISHED' && tries < 2 ? await this.#podiumOf(roomId) : null;
    if (media) {
      const file = { mediatype: 'image', fileName: 'podio.png', caption: text, media };
      try {
        return await this.#post('sendMedia', v1 ? { number, mediaMessage: file } : { number, mimetype: 'image/png', ...file });
      } catch (err) {
        if (!(err instanceof PermanentError)) throw err;
        this.log.warn(`[whatsapp] imagem recusada, enviando só o texto: ${err.message}`);
      }
    }
    return this.#post('sendText', v1 ? { number, textMessage: { text } } : { number, text, linkPreview: false });
  }

  async #post(action, payload) {
    const res = await fetch(`${this.apiUrl}/message/${action}/${encodeURIComponent(this.instance)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return;
    const detail = (await res.text()).slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new PermanentError(`Evolution API recusou a chave (${res.status})`);
    if (res.status === 404) throw new PermanentError('Instância não encontrada na Evolution API (404)');
    if (res.status === 400) throw new PermanentError(`Evolution API recusou o envio: ${detail}`);
    throw new Error(`Evolution API respondeu ${res.status}: ${detail}`);
  }

  /** Botão "testar WhatsApp" do lobby: entrega na hora e devolve o resultado. */
  async sendTest(room, player) {
    const now = this.clock();
    const message = await WhatsappMessage.create({
      ...this.#document(room, { player, kind: 'TEST', dedupeKey: `test:${nanoid()}` }, now),
      // Fora do alcance do entregador enquanto esta chamada cuida dela.
      nextAttemptAt: new Date(now.getTime() + 5 * MIN),
      tries: MAX_TRIES - 1,
    });
    const { status, lastError } = await this.#deliver(message);
    return { ok: status !== 'FAILED', mock: this.mock, error: lastError ?? null };
  }

  /** Mensagens recentes para o painel /debug. */
  async recent(limit = 200) {
    const list = await WhatsappMessage.find().sort({ _id: -1 }).limit(limit).lean();
    return list.map((m) => ({
      id: String(m._id),
      toName: m.toName,
      to: m.to,
      kind: m.kind,
      status: m.status,
      error: m.lastError ?? null,
      at: m.createdAt,
      body: m.body,
    }));
  }
}
