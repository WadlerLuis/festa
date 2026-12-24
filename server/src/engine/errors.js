/** Erro de regra de negócio: a mensagem é mostrada ao jogador como está. */
export class GameError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.name = 'GameError';
    this.code = code;
    this.status = status;
  }
}
