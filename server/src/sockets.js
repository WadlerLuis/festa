import { Server } from 'socket.io';
import { loadSnapshot, projectFor } from './engine/view.js';
import { findByToken } from './session.js';

/**
 * Canal de mão única: o servidor empurra o estado projetado de cada jogador
 * sempre que a sala muda. Os comandos vão por HTTP.
 */
export function createSockets(httpServer, { config, clock, whatsapp }) {
  const io = new Server(httpServer, {
    cors: { origin: config.corsOrigins, credentials: true },
    // Abaixo dos 100 s de ociosidade que o Cloudflare tolera.
    pingInterval: 25_000,
    pingTimeout: 20_000,
    serveClient: false,
  });

  io.use(async (socket, next) => {
    try {
      const player = await findByToken(socket.handshake.auth?.token);
      if (!player) return next(new Error('NO_SESSION'));
      socket.data = { playerId: String(player._id), roomId: String(player.roomId) };
      return next();
    } catch (err) {
      return next(err);
    }
  });

  const send = (socket, snapshot) => {
    const state = snapshot && projectFor(snapshot, socket.data.playerId, { appName: config.appName, whatsappMode: whatsapp.mode });
    if (state) socket.emit('state', state);
    else {
      // O jogador foi removido no lobby.
      socket.emit('session:gone');
      socket.disconnect();
    }
  };

  io.on('connection', async (socket) => {
    await socket.join(socket.data.roomId);
    try {
      send(socket, await loadSnapshot(socket.data.roomId, clock()));
    } catch (err) {
      console.error('[socket] estado inicial:', err.message);
    }
  });

  const running = new Map();

  async function push(roomId) {
    const sockets = await io.in(roomId).fetchSockets();
    if (!sockets.length) return;
    const snapshot = await loadSnapshot(roomId, clock());
    for (const s of sockets) send(io.sockets.sockets.get(s.id) ?? s, snapshot);
  }

  /** Junta rajadas de mudanças: no máximo um envio em curso e um na fila por sala. */
  function broadcast(roomId) {
    const current = running.get(roomId);
    if (current) {
      current.again = true;
      return;
    }
    const job = { again: false };
    running.set(roomId, job);
    (async () => {
      do {
        job.again = false;
        await push(roomId);
      } while (job.again);
    })()
      .catch((err) => console.error('[socket] falha ao enviar estado:', err.message))
      .finally(() => running.delete(roomId));
  }

  return { io, broadcast };
}
