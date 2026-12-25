import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import express from 'express';
import helmet from 'helmet';
import { ROOT_DIR } from './config.js';
import { GameError } from './engine/errors.js';
import { createApi } from './routes/api.js';
import { createDebugApi } from './routes/debug.js';

const DIST = path.join(ROOT_DIR, 'client/dist');
const ROOM_CODE = /^[A-Z0-9]{5}$/;
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function corsFor(origins) {
  return (req, res, next) => {
    const { origin } = req.headers;
    if (origin && origins.includes(origin)) {
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' });
      if (req.method === 'OPTIONS') {
        res.set({
          'Access-Control-Allow-Methods': 'GET,POST,PATCH',
          'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Debug-Key',
        });
        return res.sendStatus(204);
      }
    }
    return next();
  };
}

export function createApp(deps) {
  const { config } = deps;
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const https = config.appBaseUrl.startsWith('https://');
  const wsOrigins = config.corsOrigins.map((o) => o.replace(/^http/, 'ws'));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", ...wsOrigins],
          upgradeInsecureRequests: https ? [] : null,
        },
      },
      hsts: https,
      // O token do link mágico não pode vazar por Referer.
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use(compression());
  app.use(corsFor(config.corsOrigins));
  app.use(express.json({ limit: '10kb' }));

  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const { api, act } = createApi(deps);
  app.use('/api/debug', createDebugApi(deps));
  app.use('/api', api);
  app.use('/api', act);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Rota não encontrada.' } });
  });

  app.get('/manifest.webmanifest', (req, res) => {
    // Instalado no iPhone, o app começa sem sessão: abrir já na sala poupa digitar o código.
    // O `id` fixo faz o celular tratar todas as salas como o mesmo app.
    const code = ROOM_CODE.exec(req.query.sala)?.[0];
    res.type('application/manifest+json').json({
      name: config.appName,
      short_name: config.appName,
      description: 'Missões secretas para a sua festa',
      lang: 'pt-BR',
      id: '/',
      start_url: code ? `/?sala=${code}` : '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#0B0F19',
      theme_color: '#0B0F19',
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    });
  });

  // Em produção o próprio Express serve o frontend já compilado.
  const indexFile = path.join(DIST, 'index.html');
  if (fs.existsSync(indexFile)) {
    const html = fs.readFileSync(indexFile, 'utf8').replaceAll('__APP_NAME__', escapeHtml(config.appName));
    app.use('/assets', express.static(path.join(DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(DIST, { index: false, maxAge: '1h', setHeaders: (res, file) => {
      if (file.endsWith('sw.js')) res.set('Cache-Control', 'no-cache');
    } }));
    app.get('/{*path}', (_req, res) => {
      res.set({ 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' }).type('html').send(html);
    });
  }

  app.use((err, _req, res, _next) => {
    if (err instanceof GameError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }
    const status = err.status ?? err.statusCode ?? (err.name === 'CastError' ? 400 : 500);
    if (status >= 500) console.error('[http]', err);
    return res.status(status).json({
      error: { code: 'ERROR', message: status >= 500 ? 'Algo deu errado aqui. Tente de novo.' : 'Pedido inválido.' },
    });
  });

  return app;
}
