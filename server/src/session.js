/** Sessão sem login: o token do jogador é a credencial. */
import { parseCookie, stringifySetCookie } from 'cookie';
import { Player } from './models/index.js';

export const COOKIE = 'co_session';
const MAX_AGE = 604_800;
const TOKEN = /^[A-Za-z0-9_-]{32}$/;

export function readToken(req) {
  const [scheme, bearer] = (req.headers.authorization ?? '').split(' ');
  if (scheme === 'Bearer' && TOKEN.test(bearer)) return bearer;
  const fromCookie = parseCookie(req.headers.cookie ?? '')[COOKIE];
  return TOKEN.test(fromCookie ?? '') ? fromCookie : null;
}

export const findByToken = (token) =>
  TOKEN.test(token ?? '') ? Player.findOne({ token }).select('_id roomId token').lean() : null;

export function setSessionCookie(req, res, token) {
  res.append(
    'Set-Cookie',
    stringifySetCookie({ name: COOKIE, value: token, maxAge: MAX_AGE, httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' }),
  );
}

export function clearSessionCookie(req, res) {
  res.append(
    'Set-Cookie',
    stringifySetCookie({ name: COOKIE, value: '', maxAge: 0, httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' }),
  );
}
