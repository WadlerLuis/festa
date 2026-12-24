/**
 * Relógio do jogo. Não guarda nada: a cada passo o motor compara os timestamps
 * do banco com a hora atual, então reiniciar o container só atrasa um passo.
 */
export function startScheduler({ engine, whatsapp, intervalMs }) {
  let stopped = false;
  let timer = null;
  let current = Promise.resolve();

  const step = async () => {
    try {
      await engine.tickAll();
      whatsapp.kick();
    } catch (err) {
      console.error('[scheduler]', err.message);
    }
    if (!stopped) timer = setTimeout(run, intervalMs);
  };
  const run = () => {
    current = step();
  };
  run();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await current;
    },
  };
}
