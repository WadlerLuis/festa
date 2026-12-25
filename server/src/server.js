/** Monta todas as peças. Separado do index.js para os testes subirem o servidor real. */
import http from 'node:http';
import { createApp } from './app.js';
import { connectDb, disconnectDb, seedMissions } from './db.js';
import { GameEngine } from './engine/GameEngine.js';
import { startScheduler } from './scheduler.js';
import { PushService } from './services/push.js';
import { WhatsappService } from './services/whatsapp.js';
import { createSockets } from './sockets.js';

export async function startServer(config, { clock = () => new Date(), log = console } = {}) {
  let broadcast = () => {};
  const whatsapp = new WhatsappService({
    ...config.whatsapp,
    appName: config.appName,
    appBaseUrl: config.appBaseUrl,
    clock,
    log,
    onDelivery: (roomId) => broadcast(roomId),
  });
  const push = new PushService({ appBaseUrl: config.appBaseUrl, log, onChange: (roomId) => broadcast(roomId), ...config.push });
  await connectDb(config.mongoUri, config.mongoDbName);
  await seedMissions();
  await push.init();

  // Todo aviso geral sai pelos dois caminhos. Um não espera nem depende do outro.
  const messenger = {
    async enqueue(room, messages, now) {
      await whatsapp.enqueue(room, messages, now);
      await push.enqueue(room, messages);
    },
  };
  const engine = new GameEngine({
    messenger,
    clock,
    timezone: config.timezone,
    onRoomChanged: (roomId) => broadcast(roomId),
  });
  await engine.loadMissions();

  const app = createApp({ engine, whatsapp, push, config, clock });
  const server = http.createServer(app);
  const sockets = createSockets(server, { config, clock, whatsapp });
  broadcast = sockets.broadcast;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, resolve);
  });
  const scheduler = startScheduler({ engine, whatsapp, intervalMs: config.schedulerIntervalMs });

  return {
    engine,
    whatsapp,
    push,
    port: server.address().port,
    async stop() {
      await scheduler.stop();
      await sockets.io.close();
      await disconnectDb();
    },
  };
}
