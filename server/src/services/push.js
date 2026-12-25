/**
 * Notificações no celular (Web Push), para quem permitir: o mesmo aviso geral do
 * WhatsApp, com o app fechado. Chegam pelo Google, pela Apple ou pela Mozilla,
 * conforme o navegador, e só o aparelho consegue ler o conteúdo.
 *
 * As chaves do servidor são criadas no primeiro uso e ficam no banco: trocá-las
 * desligaria os avisos de todo mundo.
 */
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { GameError } from '../engine/errors.js';
import { BROADCAST } from '../engine/messages.js';
import { AppSecret, PushDevice } from '../models/index.js';

const MAX_DEVICES = 5;
const TTL_SEC = 60 * 60; // aviso velho atrapalha mais do que ajuda
const TIMEOUT_MS = 10_000;

// O endereço vem do navegador: sem esta lista, daria para usar o servidor para
// chamar qualquer endereço da rede.
const PUSH_SERVICES = [
  /\.googleapis\.com$/,
  /\.google\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.push\.apple\.com$/,
  /\.notify\.windows\.com$/,
];
const isPushService = (endpoint) => {
  const { protocol, hostname, port } = URL.parse(endpoint) ?? {};
  return protocol === 'https:' && !port && PUSH_SERVICES.some((re) => re.test(hostname));
};
const bytes = (value) => (typeof value === 'string' && /^[\w-]+=*$/.test(value) ? Buffer.from(value, 'base64url').length : 0);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref());

export class PushService {
  #keys = null;
  #lastWave = new Map();

  constructor({ appBaseUrl, log = console, onChange = () => {}, isAllowed = isPushService, retryMs = [5_000, 30_000] }) {
    // Quem opera o servidor de push só vê o endereço do site.
    const subject = appBaseUrl.startsWith('https://') ? appBaseUrl : 'mailto:avisos@example.com';
    Object.assign(this, { subject, log, onChange, isAllowed, retryMs });
  }

  async init() {
    const { publicKey, privateKey } = await AppSecret.findOneAndUpdate(
      { _id: 'vapid' },
      { $setOnInsert: generateVAPIDKeys() },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    this.#keys = { publicKey, privateKey };
  }

  get publicKey() {
    return this.#keys?.publicKey ?? null;
  }

  /** Um aparelho recebe os avisos de quem está usando o app nele agora. */
  async subscribe(player, { endpoint, keys, welcome }) {
    const valid = typeof endpoint === 'string' && endpoint.length < 1000 && this.isAllowed(endpoint) && bytes(keys?.p256dh) === 65 && bytes(keys?.auth) === 16;
    if (!valid) throw new GameError('INVALID_DEVICE', 'Este navegador não aceita os avisos do jogo.', 400);
    const device = { playerId: player._id, roomId: player.roomId, keys: { p256dh: keys.p256dh, auth: keys.auth }, seenAt: new Date() };
    const before = await PushDevice.findOneAndUpdate({ endpoint }, { $set: device }, { upsert: true, returnDocument: 'before' }).lean();
    const extra = await PushDevice.find({ playerId: player._id }).sort({ seenAt: -1 }).skip(MAX_DEVICES).select('_id').lean();
    if (extra.length) await PushDevice.deleteMany({ _id: { $in: extra } });
    // O app renova a inscrição toda vez que abre: só avisa a sala quando muda algo.
    if (!before?.playerId.equals(player._id)) this.onChange(String(player.roomId));
    if (welcome) {
      this.#deliver([{ endpoint, ...device }], { title: '🔔 Avisos ligados', body: 'É assim que os avisos do jogo vão chegar.', url: '/' });
    }
  }

  async unsubscribe(player, { endpoint }) {
    await PushDevice.deleteOne({ endpoint: String(endpoint), playerId: player._id });
    this.onChange(String(player.roomId));
  }

  /** Usado pelo motor. Não espera a entrega nem devolve erro: o jogo nunca depende dela. */
  async enqueue(room, messages) {
    // Se saírem dois avisos juntos, o celular mostra o mais novo. Os dois estão no app.
    const { wave, kind } = messages.at(-1);
    const roomId = String(room._id);
    // O motor repete o aviso quando uma gravação falha no meio.
    if (this.#lastWave.get(roomId) === wave) return;
    this.#lastWave.set(roomId, wave);
    try {
      const people = messages.filter((m) => m.wave === wave).map((m) => m.player._id);
      const { icon, title, text } = BROADCAST[kind];
      const devices = await PushDevice.find({ playerId: { $in: people } }).lean();
      this.#deliver(devices, { title: `${icon} ${title}`, body: `${text}.`, url: `/room/${room.code}` });
    } catch (err) {
      this.log.warn(`[push] aviso não enviado: ${err.message}`);
    }
  }

  #deliver(devices, content) {
    const payload = JSON.stringify(content);
    this.idle = Promise.all(
      devices.map((d) => this.#send(d, payload).catch((err) => this.log.warn(`[push] aviso não entregue: ${err.message}`))),
    );
  }

  async #send(device, payload, attempt = 0) {
    try {
      const { endpoint, method, headers, body } = generateRequestDetails({ endpoint: device.endpoint, keys: device.keys }, payload, {
        TTL: TTL_SEC,
        urgency: 'high',
        // Com o celular sem sinal, o aviso novo toma o lugar do anterior.
        topic: 'novidade',
        vapidDetails: { subject: this.subject, ...this.#keys },
      });
      delete headers['Content-Length'];
      const res = await fetch(endpoint, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) return;
      // A pessoa bloqueou os avisos ou desinstalou o app.
      if (res.status === 404 || res.status === 410) {
        await PushDevice.deleteOne({ _id: device._id });
        return;
      }
      const refused = res.status < 500 && res.status !== 429;
      throw Object.assign(new Error(`${new URL(endpoint).hostname} respondeu ${res.status}`), { refused });
    } catch (err) {
      if (err.refused || attempt >= this.retryMs.length) throw err;
      await sleep(this.retryMs[attempt]);
      await this.#send(device, payload, attempt + 1);
    }
  }
}
