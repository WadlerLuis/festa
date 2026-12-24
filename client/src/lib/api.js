/** Cliente HTTP e guarda da sessão (localStorage; o cookie é do servidor). */
const TOKEN_KEY = 'co.playerToken';
const ROOM_KEY = 'co.roomCode';

const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {
      /* navegação privada: o cookie segura a sessão */
    }
  },
};

export const session = {
  get token() {
    return store.get(TOKEN_KEY);
  },
  save(token, roomCode) {
    store.set(TOKEN_KEY, token);
    store.set(ROOM_KEY, roomCode);
  },
  clear() {
    store.set(TOKEN_KEY, null);
    store.set(ROOM_KEY, null);
  },
};

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function request(method, path, body, headers = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(session.token && { Authorization: `Bearer ${session.token}` }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Sem conexão. Confira a internet e tente de novo.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? 'Algo deu errado. Tente de novo.');
  }
  return json;
}
