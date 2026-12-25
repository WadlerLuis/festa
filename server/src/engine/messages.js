/**
 * Textos do jogo. `MSG` aparece só dentro do app, para um jogador. `BROADCAST` é
 * o que sai por WhatsApp, sempre igual para a sala inteira. Nenhum aviso para a
 * vítima pode citar o caçador.
 */
import { PHASE } from './constants.js';

/**
 * WhatsApp. As mensagens saem do número de uma pessoa que também joga e que vê
 * tudo o que envia. Por isso elas não trazem nome, papel, missão, resultado nem
 * link pessoal, e nunca vão para um jogador só. A única exceção é a imagem do
 * pódio, que vai com FINISHED, quando não há mais segredo.
 */
export const BROADCAST = Object.freeze({
  STARTED: { icon: '🔥', title: 'O jogo começou!', text: 'Abra o app em segredo' },
  NEWS: { icon: '🎯', title: 'Nova missão em breve!', text: 'Abra o app para não perder o prazo' },
  ROUND: { icon: '🔄', title: 'Começou uma nova rodada!', text: 'Abra o app em segredo para ver o que mudou' },
  CLOCK: { icon: '⏰', title: 'O relógio da rodada começou!', text: 'Abra o app e cumpra a sua missão antes que ele zere' },
  ROLES: { icon: '🎭', title: 'Os papéis mudaram!', text: 'Abra o app em segredo para ver o seu' },
  FINAL_STRETCH: { icon: '⏳', title: 'Reta final!', text: 'Abra o app antes que o tempo acabe' },
  FINISHED: { icon: '🏁', title: 'O jogo acabou!', text: 'O Dossiê Final, com tudo o que aconteceu, está aberto no app' },
  TEST: { icon: '✅', title: 'Teste de WhatsApp.', text: 'Os avisos do jogo vão chegar assim, com o link da sala' },
});

export const whatsappText = (kind, link) => {
  const { icon, title, text } = BROADCAST[kind];
  return `${icon} *${title}*\n${text}:\n${link}`;
};

/**
 * Usado pelas micro-missões, pelas missões que o jogo troca de surpresa e pelo
 * Alarme do Sabotador. É o mesmo objeto de propósito: quem recebe não pode saber
 * de onde veio.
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
    title: 'Alguém diz que te pegou',
    text: `Como foi: ${missionText}`,
  }),
  proofRequested: () => ({
    kind: 'PROOF_REQUESTED',
    title: 'Sua missão foi contestada!',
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
    text: 'Um escudo bloqueou a sua missão. Ela não valeu, mas você pode tentar de novo daqui a pouco.',
  }),
  shieldUsed: () => ({
    kind: 'SHIELD_USED',
    title: 'Seu escudo te salvou',
    text: 'Alguém te pegou, mas o escudo bloqueou e você não perdeu ponto. Ele já foi gasto.',
  }),
  survivedByRetreat: () => ({
    kind: 'SURVIVED',
    title: 'O caçador recuou',
    text: 'A acusação contra você foi cancelada. Você não perdeu nada.',
  }),
  survivedByVoid: () => ({
    kind: 'SURVIVED',
    title: 'Caso encerrado',
    text: 'A acusação contra você foi arquivada. Você não perdeu nada.',
  }),
  retreated: () => ({
    kind: 'RETREATED',
    title: 'Você recuou',
    text: 'A missão não valeu. Outra chega daqui a pouco.',
  }),
  oathAgainstYou: () => ({
    kind: 'OATH',
    title: 'A vítima usou o Juramento',
    text: 'A sua missão foi anulada, e o caso vai para o Dossiê Final. Outra chega daqui a pouco.',
  }),
  clockStarted: () => ({
    kind: 'CLOCK',
    title: 'O relógio da rodada começou',
    text: 'Alguém já cumpriu uma missão. Cumpra a sua antes que o tempo acabe.',
  }),
  roundStarted: (number, outcome) => ({
    kind: 'ROUND',
    title: `Rodada ${number}`,
    text: `${{ NONE: 'Ninguém saiu na rodada anterior.', LIFE: 'Alguém perdeu uma vida na rodada anterior.', OUT: 'Uma pessoa saiu do jogo na rodada anterior.' }[outcome]} Você tem um novo alvo e uma nova missão.`,
  }),
  missionDone: (pointBack) => ({
    kind: 'MISSION_DONE',
    title: 'Missão cumprida!',
    text: `Você ganhou 2 pontos e está protegido até o fim da rodada.${pointBack ? ' Como marcou antes de ser pego, o ponto que tinha perdido voltou.' : ''}`,
  }),
  caught: ({ lostPoint, safe, byTimeout }) => ({
    kind: 'CAUGHT',
    title: lostPoint ? 'Você foi pego e perdeu 1 ponto' : 'Você foi pego, mas não perdeu nada',
    text:
      (byTimeout ? 'O tempo de resposta acabou. ' : '') +
      (lostPoint
        ? safe
          ? 'Você está protegido nesta rodada, então continua no jogo.'
          : 'Você continua no jogo. Cumpra a sua missão antes do fim da rodada para se proteger.'
        : 'Você marcou a sua missão antes, então está protegido.'),
  }),
  lifeLost: (left) => ({
    kind: 'LIFE_LOST',
    title: 'Você perdeu uma vida',
    text: `Você tinha menos pontos entre quem não cumpriu a missão. ${left === 1 ? 'Só resta 1 vida.' : `Restam ${left} vidas.`}`,
  }),
  eliminated: () => ({
    kind: 'ELIMINATED',
    title: 'Você saiu na rodada',
    text: 'Você tinha menos pontos entre quem não cumpriu a missão. Agora você é um Fantasma. Não conte para ninguém.',
  }),
  newHost: () => ({
    kind: 'HOST',
    title: 'Agora você é o anfitrião',
    text: 'O anfitrião anterior saiu do jogo. Em Opções, você pode remover quem foi embora da festa.',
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
          text: 'Missões mais rápidas. Quem demora demais para cumprir fica Marcado. Sua missão mudou.',
        }
      : {
          kind: 'PHASE',
          title: 'Fase 3: Morte Súbita',
          text: 'Missões instantâneas, uma atrás da outra. Sua missão mudou.',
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
    text: 'Faz tempo que você não cumpre uma missão. Seu caçador ganhou uma dica sobre você.',
  }),
  tiebreak: () => ({
    kind: 'TIEBREAK',
    title: 'Desempate aberto',
    text: 'O jogo está acabando. Vote em quem merece vencer se sobrar mais de um.',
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
  clock: (n) => `Rodada ${n}: a primeira missão foi cumprida e o relógio começou.`,
  roundEnded: (n, outcome) =>
    `Fim da rodada ${n}: ${{ NONE: 'ninguém saiu.', LIFE: 'alguém perdeu uma vida.', OUT: 'uma pessoa saiu do jogo.' }[outcome]}`,
  missionDone: () => 'Alguém cumpriu uma missão.',
  shielded: () => 'Um escudo salvou alguém.',
  contested: () => 'Uma missão foi contestada.',
  retreated: () => 'Um caçador recuou.',
  oath: () => 'Um Juramento foi usado. O caso vai para o Dossiê.',
  wo: () => 'Um jogador saiu do jogo. O círculo se fechou.',
  phase: (phase) => (phase === PHASE.ACCELERATION ? 'Começou a Aceleração.' : 'Começou a Morte Súbita.'),
  roles: () => 'Os papéis dos vivos foram sorteados de novo.',
  marked: (n) => (n === 1 ? 'Alguém ficou Marcado.' : `${n} jogadores ficaram Marcados.`),
  tiebreak: () => 'A votação de desempate foi aberta.',
  finished: (name) => `Fim de jogo. ${name} venceu.`,
};
