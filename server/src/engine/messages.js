/**
 * Textos do jogo. `MSG` aparece só dentro do app, para um jogador. `BROADCAST` é
 * o que sai por WhatsApp, sempre igual para a sala inteira. Nenhum aviso para a
 * vítima pode citar o caçador.
 */
import { PHASE } from './constants.js';

/**
 * WhatsApp. As mensagens saem do número de uma pessoa que também joga e que vê
 * tudo o que envia. Por isso elas não trazem nome, papel, missão, resultado nem
 * link pessoal, e nunca vão para um jogador só.
 */
export const BROADCAST = Object.freeze({
  STARTED: '🔥 *O jogo começou!*\nAbra o app em segredo:',
  NEWS: '🎯 *Nova missão em breve!*\nAbra o app para não perder o prazo:',
  ROLES: '🎭 *Os papéis mudaram!*\nAbra o app em segredo para ver o seu:',
  FINAL_STRETCH: '⏳ *Reta final!*\nAbra o app antes que o tempo acabe:',
  FINISHED: '🏁 *O jogo acabou!*\nO Dossiê Final está aberto no app:',
  TEST: '✅ *Teste de WhatsApp.*\nSe você recebeu esta mensagem, os avisos do jogo estão funcionando.',
});

/**
 * Usado tanto pelas micro-missões reais quanto pelo Falso Alarme do Sabotador.
 * É o mesmo objeto de propósito: os dois avisos têm que ser indistinguíveis.
 */
export const NEW_MISSION = Object.freeze({
  kind: 'NEW_MISSION',
  title: 'Você tem uma nova missão!',
  text: 'Abra a aba Missão para conferir.',
});

export const MSG = {
  welcome: (roomCode) => ({
    kind: 'WELCOME',
    title: 'Você entrou na sala',
    text: `Sala ${roomCode}. Aguarde o anfitrião iniciar.`,
  }),
  sessionReopened: () => ({
    kind: 'SESSION',
    title: 'Sua conta foi aberta de novo',
    text: 'Alguém entrou com o seu número de WhatsApp. Se não foi você, avise o anfitrião.',
  }),
  gameStarted: () => ({
    kind: 'GAME_STARTED',
    title: 'O jogo começou',
    text: 'Veja seu papel e seu alvo em segredo.',
  }),
  victimAlert: (missionText) => ({
    kind: 'VICTIM_ALERT',
    title: 'Você foi eliminado?',
    text: `Causa da morte: ${missionText}`,
  }),
  proofRequested: () => ({
    kind: 'PROOF_REQUESTED',
    title: 'Sua eliminação foi contestada!',
    text: 'Escreva em 1 frase curta um detalhe da cena para provar que realmente aconteceu.',
  }),
  verdictRequested: () => ({
    kind: 'VERDICT_REQUESTED',
    title: 'O caçador apresentou uma prova',
    text: 'Leia a frase anônima e dê o seu veredito.',
  }),
  shieldBlockedHunter: () => ({
    kind: 'SHIELD',
    title: 'O alvo estava protegido',
    text: 'Um escudo bloqueou a eliminação. Espere o cooldown acabar para tentar de novo.',
  }),
  shieldUsed: () => ({
    kind: 'SHIELD_USED',
    title: 'Seu escudo te salvou',
    text: 'Alguém tentou te eliminar e o escudo bloqueou. Ele não volta mais.',
  }),
  survivedByRetreat: () => ({
    kind: 'SURVIVED',
    title: 'Você continua vivo',
    text: 'O caçador recuou. A tentativa foi cancelada.',
  }),
  survivedByVoid: () => ({
    kind: 'SURVIVED',
    title: 'Caso encerrado',
    text: 'A acusação contra você foi arquivada. Você continua vivo.',
  }),
  retreated: () => ({
    kind: 'RETREATED',
    title: 'Tentativa cancelada',
    text: 'Sua próxima missão chega quando o cooldown acabar.',
  }),
  oathAgainstYou: () => ({
    kind: 'OATH',
    title: 'A vítima usou o Juramento',
    text: 'A eliminação foi anulada. Uma nova missão chega no fim do cooldown, e o caso vai para o Dossiê Final.',
  }),
  eliminated: (byTimeout) => ({
    kind: 'ELIMINATED',
    title: 'Você foi eliminado',
    text: byTimeout ? 'O tempo de resposta acabou. Agora você é um Fantasma.' : 'Agora você é um Fantasma. Não conte para ninguém.',
  }),
  newTargetByKill: () => ({
    kind: 'NEW_TARGET',
    title: 'Eliminação confirmada!',
    text: 'Você herdou um novo alvo e uma nova missão.',
  }),
  newTargetByWO: () => ({
    kind: 'NEW_TARGET',
    title: 'Seu alvo saiu do jogo',
    text: 'O círculo se fechou: você tem um novo alvo e uma nova missão.',
  }),
  newPhase: (phase) =>
    phase === PHASE.ACCELERATION
      ? {
          kind: 'PHASE',
          title: 'Fase 2: Aceleração',
          text: 'Missões mais rápidas. Quem não elimina ninguém fica Marcado. Sua missão mudou.',
        }
      : {
          kind: 'PHASE',
          title: 'Fase 3: Morte Súbita',
          text: 'Missões instantâneas e quase sem espera. Sua missão mudou.',
        },
  rolesChanged: () => ({
    kind: 'ROLES',
    title: 'Os papéis mudaram',
    text: 'Veja na aba Missão quem você é agora e qual é o seu poder.',
  }),
  targetMarked: () => ({
    kind: 'TARGET_MARKED',
    title: 'Seu alvo está Marcado',
    text: 'Você ganhou 1 dica gratuita sobre ele.',
  }),
  youAreMarked: () => ({
    kind: 'MARKED',
    title: 'Você está Marcado',
    text: 'Faz tempo que você não elimina ninguém. Seu caçador ganhou uma dica sobre você.',
  }),
  tiebreak: () => ({
    kind: 'TIEBREAK',
    title: 'Desempate aberto',
    text: 'Eliminações rápidas liberadas. Vote em quem merece vencer se sobrar mais de um.',
  }),
  gameOver: (winnerName) => ({
    kind: 'GAME_OVER',
    title: 'Fim de jogo',
    text: `${winnerName} venceu. O Dossiê Final está aberto.`,
  }),
};

/** Log da sala: visível para todos, por isso nunca cita nomes nem missões. */
export const LOG = {
  started: (n) => `O jogo começou com ${n} jogadores.`,
  killed: () => 'Alguém foi eliminado em silêncio.',
  shielded: () => 'Um escudo salvou alguém.',
  contested: () => 'Uma eliminação foi contestada.',
  retreated: () => 'Um caçador recuou.',
  oath: () => 'Um Juramento foi usado. O caso vai para o Dossiê.',
  wo: () => 'Um jogador saiu do jogo. O círculo se fechou.',
  phase: (phase) => (phase === PHASE.ACCELERATION ? 'Começou a Aceleração.' : 'Começou a Morte Súbita.'),
  roles: () => 'Os papéis dos vivos foram sorteados de novo.',
  marked: (n) => (n === 1 ? 'Alguém ficou Marcado.' : `${n} jogadores ficaram Marcados.`),
  tiebreak: () => 'A votação de desempate foi aberta.',
  finished: (name) => `Fim de jogo. ${name} venceu.`,
};
