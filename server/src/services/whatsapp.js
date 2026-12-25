/**
 * Avisos por WhatsApp via Evolution API: o mesmo texto para a sala inteira, com o
 * link comum da sala (ver BROADCAST em engine/messages.js). O aviso de fim de jogo
 * leva a imagem do pódio.
 *
 * As mensagens passam por uma fila no MongoDB: o motor só enfileira, e este
 * serviço entrega em segundo plano, com novas tentativas. Um restart não perde
 * nem duplica avisos (cada um tem `dedupeKey` única).
 *
 * O jogo não depende dele: todo aviso também fica no app (`room.bulletins`), e o
 * anfitrião é avisado quando algo não sai (engine/delivery.js).
 */
import { nanoid } from 'nanoid';
import { Player, WhatsappMessage } from '../models/index.js';
import { lastWaveOf } from '../engine/delivery.js';
import { whatsappText } from '../engine/messages.js';
import { ignoreDuplicates } from '../engine/RoomContext.js';
import { MIN, SEC } from '../engine/constants.js';
import { pointsOf } from '../engine/points.js';

const MAX_TRIES = 5;
const BACKOFF_MS = [10 * SEC, 30 * SEC, 90 * SEC, 5 * MIN];
// Aviso velho atrapalha mais do que ajuda.
const TTL_MS = 60 * MIN;
// Intervalo entre envios reais, para o número não parecer um robô de spam.
const PACING_MS = 1200;
const TIMEOUT_MS = { sendText: 10 * SEC, sendMedia: 20 * SEC };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Por que um envio falhou:
 *  NUMBER   o número não tem WhatsApp; insistir não adianta
 *  CONFIG   faltam dados, ou a chave ou a instância foram recusadas
 *  DOWN     a Evolution API não respondeu; vale para todos, não só para este número
 *  REFUSED  qualquer outra recusa, como o celular desconectado; pode voltar
 */
class SendError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }

  get permanent() {
    return this.reason === 'NUMBER' || this.reason === 'CONFIG';
  }
}

export class WhatsappService {
  #draining = false;
  // Última imagem gerada: a sala inteira recebe a mesma.
  #podium = { roomId: null, image: null };

  constructor({ appName = '', mock, apiUrl, apiKey, instance, apiVersion = '2', appBaseUrl, clock = () => new Date(), log = console, onDelivery = () => {} }) {
    Object.assign(this, { appName, mock, apiUrl, apiKey, instance, apiVersion, appBaseUrl, clock, log, onDelivery });
    const needed = { EVOLUTION_API_URL: apiUrl, EVOLUTION_API_KEY: apiKey, EVOLUTION_INSTANCE: instance };
    // Falta de configuração desliga só o WhatsApp. O jogo continua, com os avisos no app.
    this.missing = mock ? [] : Object.keys(needed).filter((name) => !needed[name]);
  }

  /** ON: envia de verdade. MOCK: só simula. OFF: faltam dados da Evolution API. */
  get mode() {
    if (this.mock) return 'MOCK';
    return this.missing.length ? 'OFF' : 'ON';
  }

  #document(room, { player, kind, wave, dedupeKey }, now) {
    return {
      roomId: room._id,
      playerId: player._id,
      toName: player.realName,
      to: player.whatsapp,
      kind,
      body: whatsappText(kind, `${this.appBaseUrl}/room/${room.code}`),
      wave,
      nextAttemptAt: now,
      expiresAt: new Date(now.getTime() + TTL_MS),
      dedupeKey,
    };
  }

  /** Usado pelo motor. Grava na fila e acorda o entregador sem esperar por ele. */
  async enqueue(room, messages, now) {
    // Quem ainda não recebeu o aviso anterior recebe só este: depois de uma queda,
    // ninguém merece uma pilha de mensagens velhas, nem o número de quem envia.
    await WhatsappMessage.updateMany(
      { roomId: room._id, status: 'QUEUED', tries: { $gt: 0 }, wave: { $exists: true, $ne: messages[0].wave } },
      { $set: { status: 'EXPIRED' } },
    );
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
    const rooms = new Set();
    try {
      for (;;) {
        const message = await WhatsappMessage.findOne({
          status: 'QUEUED',
          nextAttemptAt: { $lte: this.clock() },
        }).sort({ _id: 1 });
        if (!message) return;
        await this.#deliver(message);
        if (message.wave) rooms.add(String(message.roomId));
        // O anfitrião fica sabendo na hora, sem esperar o resto da fila.
        if (message.wave && message.lastError) this.onDelivery(String(message.roomId));
        if (this.mode === 'ON') await sleep(PACING_MS);
      }
    } finally {
      this.#draining = false;
      for (const roomId of rooms) this.onDelivery(roomId);
    }
  }

  /** O anfitrião pediu: manda de novo o último aviso para quem não recebeu. */
  async retry(roomId) {
    const now = this.clock();
    const wave = await lastWaveOf(roomId);
    if (!wave) return;
    await WhatsappMessage.updateMany(
      { wave, status: { $in: ['QUEUED', 'FAILED', 'EXPIRED'] } },
      {
        $set: { status: 'QUEUED', tries: 0, nextAttemptAt: now, expiresAt: new Date(now.getTime() + TTL_MS) },
        $unset: { lastError: 1, reason: 1 },
      },
    );
    this.kick();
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
      message.reason = undefined;
    } catch (err) {
      const triesBefore = message.tries;
      const failure = { tries: triesBefore + 1, lastError: err.message, reason: err.reason ?? 'REFUSED' };
      if (err.permanent || failure.tries >= MAX_TRIES) failure.status = 'FAILED';
      else failure.nextAttemptAt = new Date(now.getTime() + BACKOFF_MS[triesBefore]);
      message.set(failure);
      this.log.warn(`[whatsapp] falha ao enviar ${message.kind} (tentativa ${message.tries}): ${err.message}`);
      // Sem resposta do servidor, tentar um por um só faria a fila inteira esperar.
      if (message.wave && ['DOWN', 'CONFIG'].includes(err.reason)) {
        await WhatsappMessage.updateMany({ wave: message.wave, _id: { $ne: message._id }, status: 'QUEUED', tries: triesBefore }, { $set: failure });
      }
    }
    return message.save();
  }

  /** PNG com os 3 últimos sobreviventes, ou null se não der para gerar. */
  async podium(roomId) {
    if (this.#podium.roomId === String(roomId)) return this.#podium.image;
    try {
      // Carregada só aqui: um problema na biblioteca de imagem não impede o jogo de rodar.
      const { renderPodium } = await import('./podium.js');
      const top = await Player.find({ roomId, placement: { $gte: 1, $lte: 3 } }).sort({ placement: 1 }).lean();
      const image = renderPodium({ appName: this.appName, podium: top.map((p) => ({ name: p.realName, points: pointsOf(p) })) });
      this.#podium = { roomId: String(roomId), image };
      return image;
    } catch (err) {
      this.log.error('[whatsapp] não deu para gerar a imagem do pódio:', err.message);
      return null;
    }
  }

  async #send({ to: number, body: text, kind, roomId, tries }) {
    if (this.missing.length) throw new SendError('CONFIG', `Falta preencher ${this.missing.join(', ')} no servidor.`);
    const v1 = this.apiVersion === '1';
    // Se a imagem for recusada, ou na última tentativa, o aviso vai só com o texto.
    const image = kind === 'FINISHED' && tries < MAX_TRIES - 1 ? await this.podium(roomId) : null;
    if (image) {
      const file = { mediatype: 'image', fileName: 'podio.png', caption: text, media: image.toString('base64') };
      try {
        return await this.#post('sendMedia', v1 ? { number, mediaMessage: file } : { number, mimetype: 'image/png', ...file });
      } catch (err) {
        if (err.reason !== 'REFUSED') throw err;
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
      signal: AbortSignal.timeout(TIMEOUT_MS[action]),
    }).catch((err) => {
      throw new SendError('DOWN', `A Evolution API não respondeu: ${err.cause?.code ?? err.message}`);
    });
    if (res.ok) return;
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new SendError('CONFIG', `Evolution API recusou a chave (${res.status})`);
    if (res.status === 404) throw new SendError('CONFIG', 'Instância não encontrada na Evolution API (404)');
    if (res.status === 400 && /"exists"\s*:\s*false/.test(detail)) throw new SendError('NUMBER', 'Este número não tem WhatsApp.');
    if ([502, 503, 504].includes(res.status)) throw new SendError('DOWN', `A Evolution API está fora do ar (${res.status})`);
    throw new SendError('REFUSED', `Evolution API recusou o envio (${res.status}): ${detail}`);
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
