import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';

const digest = (s) => createHash('sha256').update(String(s ?? '')).digest();

/** Painel de mensagens. Sem DEBUG_KEY configurada, a rota nem existe. */
export function createDebugApi({ whatsapp, config }) {
  const router = Router();
  if (!config.debugKey) return router;
  const expected = digest(config.debugKey);
  router.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }));
  router.use((req, res, next) => {
    if (timingSafeEqual(digest(req.get('x-debug-key')), expected)) return next();
    return res.status(403).json({ error: { code: 'BAD_KEY', message: 'Chave inválida.' } });
  });
  router.get('/messages', async (_req, res) => {
    res.json({ mock: whatsapp.mock, messages: await whatsapp.recent() });
  });
  return router;
}
