import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { ROOM_STATUS } from '../engine/constants.js';
import { GameError } from '../engine/errors.js';
import { loadSnapshot, projectFor } from '../engine/view.js';
import { Player, Room } from '../models/index.js';
import { clearSessionCookie, findByToken, readToken, setSessionCookie } from '../session.js';

/**
 * Atrás do Cloudflare + Traefik, `req.ip` é o servidor do Cloudflare. O
 * visitante real vem em CF-Connecting-IP. Serve só para o limite de uso.
 */
const visitorKey = (req) => ipKeyGenerator(req.get('cf-connecting-ip') || req.ip);

const limiter = (windowMs, limit, message, keyGenerator = visitorKey) =>
  rateLimit({
    windowMs,
    limit,
    keyGenerator,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message } }),
  });

export function createApi({ engine, whatsapp, push, config, clock }) {
  const api = Router();

  // Numa festa, todos saem pelo mesmo Wi-Fi: 60 pessoas abrindo o convite, errando o
  // número e recarregando a página passam fácil de 200 pedidos.
  const entryLimit = limiter(10 * 60_000, 900, 'Muitas tentativas. Espere alguns minutos.');
  const actionLimit = limiter(60_000, 90, 'Calma! Espere alguns segundos.', (req) => String(req.player._id));
  const testLimit = limiter(60_000, 4, 'Espere um minuto para testar de novo.', (req) => String(req.player._id));

  const stateOf = async (player) =>
    projectFor(await loadSnapshot(player.roomId, clock()), player._id, { appName: config.appName, whatsappMode: whatsapp.mode });

  const requireSession = async (req, res, next) => {
    const token = readToken(req);
    const player = token && (await findByToken(token));
    if (!player) {
      clearSessionCookie(req, res);
      throw new GameError('NO_SESSION', 'Sua sessão expirou. Entre de novo com o mesmo WhatsApp.', 401);
    }
    req.player = player;
    next();
  };

  /** Executa um comando do jogador e responde com o estado atualizado. */
  const command = (run) => async (req, res) => {
    const result = await run(req.player._id, req.body ?? {}, req.player);
    res.json({ result: result ?? null, state: await stateOf(req.player) });
  };

  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.get('/config', (_req, res) =>
    res.json({ appName: config.appName, baseUrl: config.appBaseUrl, timezone: config.timezone, pushKey: push.publicKey }),
  );

  /* Entrada */
  api.post('/rooms', entryLimit, async (req, res) => {
    const { player } = await engine.createRoom(req.body ?? {});
    setSessionCookie(req, res, player.token);
    res.status(201).json({ token: player.token, state: await stateOf(player) });
  });

  api.get('/rooms/:code', entryLimit, async (req, res) => {
    const room = await Room.findOne({ code: String(req.params.code).toUpperCase() }).select('code status hostPlayerId').lean();
    if (!room) throw new GameError('ROOM_NOT_FOUND', 'Não achamos essa sala. Confira o código.', 404);
    const [host, count] = await Promise.all([
      Player.findById(room.hostPlayerId).select('realName').lean(),
      Player.countDocuments({ roomId: room._id }),
    ]);
    res.json({ code: room.code, status: room.status, hostName: host?.realName ?? null, playerCount: count });
  });

  api.post('/rooms/:code/join', entryLimit, async (req, res) => {
    const { player, restored } = await engine.joinRoom(req.params.code, req.body ?? {});
    setSessionCookie(req, res, player.token);
    res.json({ token: player.token, restored, state: await stateOf(player) });
  });

  /* Sessão */
  api.get('/session', requireSession, async (req, res) => {
    setSessionCookie(req, res, req.player.token);
    res.json({ token: req.player.token, state: await stateOf(req.player) });
  });
  api.post('/session/forget', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  /* Tudo abaixo exige sessão */
  const act = Router();
  act.use(requireSession, actionLimit);

  act.patch('/room/settings', command((me, body) => engine.updateSettings(me, body)));
  act.post('/room/start', command((me) => engine.start(me)));
  act.post('/room/kick', command((me, { playerId }) => engine.kick(me, playerId)));
  act.post('/room/test-whatsapp', testLimit, async (req, res) => {
    const [player, room] = await Promise.all([Player.findById(req.player._id), Room.findById(req.player.roomId)]);
    res.json({ result: await whatsapp.sendTest(room, player) });
  });
  act.post('/room/whatsapp-retry', testLimit, async (req, res) => {
    const room = await Room.findById(req.player.roomId).select('hostPlayerId').lean();
    if (!req.player._id.equals(room?.hostPlayerId)) throw new GameError('NOT_HOST', 'Só o anfitrião pode fazer isso.', 403);
    await whatsapp.retry(room._id);
    res.json({ result: null, state: await stateOf(req.player) });
  });
  act.post('/push/subscribe', command((_me, body, player) => push.subscribe(player, body)));
  act.post('/push/unsubscribe', command((_me, body, player) => push.unsubscribe(player, body)));
  // A mesma imagem que vai por WhatsApp no fim, para quem não recebeu.
  act.get('/room/podium.png', async (req, res) => {
    const over = await Room.exists({ _id: req.player.roomId, status: ROOM_STATUS.FINISHED });
    if (!over) throw new GameError('NOT_FINISHED', 'O pódio só existe quando o jogo acaba.', 404);
    const image = await whatsapp.podium(req.player.roomId);
    if (!image) throw new GameError('NO_IMAGE', 'Não deu para gerar a imagem agora. Tente de novo.', 503);
    res.type('png').send(image);
  });
  act.post('/room/leave', async (req, res) => {
    await engine.leave(req.player._id);
    const state = await stateOf(req.player);
    if (!state) clearSessionCookie(req, res);
    res.json({ result: null, state });
  });

  act.post('/onboarded', command((me) => engine.markOnboarded(me)));
  act.post('/kill/claim', command((me, { mission }) => engine.claimKill(me, mission)));
  act.post('/kill/respond', command((me, { action, mission }) => engine.respond(me, action, mission)));
  act.post('/kill/proof', command((me, { text, mission }) => engine.submitProof(me, text, mission)));
  act.post('/kill/retreat', command((me, { mission }) => engine.retreat(me, mission)));
  act.post('/kill/verdict', command((me, { action, mission }) => engine.verdict(me, action, mission)));

  act.post('/ability/swap', command((me) => engine.swapMission(me)));
  act.post('/ability/radar', command((me) => engine.useRadar(me)));
  act.post('/ability/alarm', command((me, { playerId }) => engine.alarm(me, playerId)));
  act.post('/ability/mark-hint', command((me) => engine.useMarkHint(me)));

  act.post('/micro/complete', command((me, { mission }) => engine.completeMicro(me, mission)));
  act.post('/reward', command((me, { reward }) => engine.redeem(me, reward)));
  act.post('/haunt', command((me) => engine.haunt(me)));
  act.post('/vote', command((me, { playerId }) => engine.vote(me, playerId)));

  return { api, act };
}
