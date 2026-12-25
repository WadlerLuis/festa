import { config } from './config.js';
import { startServer } from './server.js';

if (process.argv.includes('--memory')) {
  // Só para desenvolvimento: um MongoDB de verdade, descartado ao sair.
  const { MongoMemoryServer } = await import('mongodb-memory-server-core');
  const mongo = await MongoMemoryServer.create();
  config.mongoUri = mongo.getUri();
  console.info('[db] usando MongoDB temporário: os dados somem ao encerrar.');
}

if (!config.mongoUri) {
  console.error('Defina MONGO_URI no .env (ou rode "npm run start:memory" para testar sem banco).');
  process.exit(1);
}

const running = await startServer(config).catch((err) => {
  console.error('[boot] não foi possível iniciar:', err.message);
  process.exit(1);
});
console.info(`[http] ${config.appName} na porta ${running.port} → ${config.appBaseUrl}`);
const { mode, missing } = running.whatsapp;
console.info(
  `[whatsapp] ${{
    ON: 'Evolution API ativa',
    MOCK: 'modo MOCK: nada é enviado, os avisos ficam só no app',
    OFF: `DESLIGADO: falta ${missing.join(', ')}. O jogo funciona, com os avisos só no app`,
  }[mode]}`,
);

// Um erro solto em segundo plano não pode derrubar a festa: a sala se recupera no
// próximo passo do relógio.
process.on('unhandledRejection', (err) => console.error('[processo] erro não tratado:', err));

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    console.info(`[http] ${signal}: encerrando…`);
    setTimeout(() => process.exit(1), 8000).unref();
    await running.stop();
    process.exit(0);
  });
}
