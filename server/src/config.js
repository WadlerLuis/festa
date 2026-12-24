import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(here, '../..');

dotenv.config({ path: path.join(ROOT_DIR, '.env'), quiet: true });

const bool = (value, fallback = false) => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on', 'sim'].includes(String(value).trim().toLowerCase());
};
const text = (value, fallback = '') => {
  const v = (value ?? '').trim();
  return v === '' ? fallback : v;
};
const stripSlash = (url) => url.replace(/\/+$/, '');

const env = process.env;
const appBaseUrl = stripSlash(text(env.APP_BASE_URL, 'http://localhost:3000'));

export const config = {
  appName: text(env.APP_NAME, 'Círculo Oculto'),
  port: Number(text(env.PORT, '3000')),
  isProduction: env.NODE_ENV === 'production',
  appBaseUrl,
  // Origens aceitas pelo CORS e pelo Socket.IO. A própria APP_BASE_URL sempre entra.
  corsOrigins: [
    ...new Set([
      appBaseUrl,
      ...text(env.CORS_ORIGIN)
        .split(',')
        .map((o) => stripSlash(o.trim()))
        .filter(Boolean),
    ]),
  ],
  // MONGO_URL é aceito como sinônimo, por ser o nome usado no projeto Turing.
  mongoUri: text(env.MONGO_URI, text(env.MONGO_URL)),
  mongoDbName: text(env.DB_NAME, 'Festa_db'),
  timezone: text(env.TZ, 'America/Cuiaba'),
  discreetCity: text(env.DISCREET_CITY, 'Cuiabá'),
  schedulerIntervalMs: 5000,
  debugKey: text(env.DEBUG_KEY),
  whatsapp: {
    mock: bool(env.WHATSAPP_MOCK, true),
    apiUrl: stripSlash(text(env.EVOLUTION_API_URL)),
    apiKey: text(env.EVOLUTION_API_KEY),
    instance: text(env.EVOLUTION_INSTANCE),
    apiVersion: text(env.EVOLUTION_API_VERSION, '2'),
  },
};
