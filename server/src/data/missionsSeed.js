/**
 * Banco de missões. A chave (`key`) é estável: o seed faz upsert por ela, então
 * dá para corrigir textos aqui e reiniciar o servidor sem duplicar nada.
 *
 * Nas micro-missões, {NOME} vira o nome do colega sorteado. `freeSwap` marca as
 * missões que qualquer um pode trocar sem gastar carga.
 */
const WARMUP = [
  'Faça o alvo aceitar um copo de bebida diretamente da sua mão',
  'Sirva comida no prato do alvo ou entregue um petisco na mão dele',
  'Mande uma mensagem no WhatsApp para o alvo e faça ele te responder (qualquer coisa)',
  'Faça o alvo olhar para o teto ou para o céu',
  'Conte uma piada e faça o alvo dar risada',
  'Pegue o chinelo ou calçado do alvo, ou mude-o de lugar quando ele tirar',
  'Faça o alvo segurar o seu celular por pelo menos 3 segundos',
  'Faça o alvo concordar com uma opinião polêmica (ex: uva-passa no arroz é bom)',
  'Faça um brinde encostando o seu copo no copo do alvo',
  'Faça o alvo te dizer que horas são',
  'Tire uma foto ou selfie em que o alvo apareça junto com você',
  'Faça o alvo falar o próprio nome ou apelido',
  'Peça para o alvo te passar o sal, um guardanapo ou algum objeto da mesa',
  'Faça o alvo te contar uma história de quando era criança',
  'Faça o alvo cantar um trecho de qualquer música',
  'Convença o alvo a experimentar uma comida ou bebida que você escolheu',
  'Faça o alvo te ajudar a carregar, abrir ou procurar alguma coisa',
  'Faça o alvo te mostrar uma foto ou vídeo no celular dele',
  'Faça o alvo trocar de lugar ou de cadeira por sua causa',
  'Faça o alvo te contar uma meta ou promessa para o ano que vem',
  'Faça o alvo dançar com você por pelo menos 5 segundos',
  'Faça o alvo te recomendar um filme, série ou música',
  'Faça o alvo chamar outra pessoa pelo nome a seu pedido',
  'Faça o alvo imitar alguém da família ou uma pessoa famosa',
  'Coloque um objeto pequeno perto do alvo (na mesa, bolsa ou cadeira) e faça ele pegar',
  // Precisa envolver o alvo, senão ele não teria como confirmar ou contestar.
  {
    text: 'Beba um gole de algo com álcool junto com o alvo, ou faça ele beber (só vale entre maiores de 18)',
    freeSwap: true,
  },
];

const ACCELERATION = [
  "Faça o alvo responder 'sim' para qualquer pergunta",
  'Elogie a roupa ou o cabelo do alvo e faça ele agradecer',
  'Toque no ombro do alvo enquanto fala com ele',
  "Faça o alvo dizer a palavra 'não'",
  'Faça o alvo te dar um toque de mão (high five)',
  "Faça o alvo perguntar 'o quê?' ou pedir para você repetir",
  'Faça o alvo dizer um número qualquer',
  'Faça o alvo apontar para alguma coisa ou alguém',
  'Faça o alvo dizer o nome de uma comida',
  'Faça o alvo se levantar da cadeira por sua causa',
  'Entregue qualquer objeto na mão do alvo',
  'Faça o alvo te dizer onde está outra pessoa',
  'Faça o alvo sorrir para uma foto',
  'Faça o alvo beber um gole logo depois de você sugerir',
  'Faça o alvo te contar o que comeu hoje',
  'Faça o alvo dizer o nome de uma cor',
  'Caminhe ao lado do alvo por pelo menos 5 passos',
];

const SUDDEN_DEATH = [
  'Faça o alvo olhar para a tela do seu celular',
  "Diga 'feliz Natal' ou 'feliz Ano-Novo' e faça o alvo responder",
  'Faça o alvo olhar nos seus olhos por 2 segundos',
  "Diga 'oi' e faça o alvo responder",
  'Chame o alvo pelo nome e faça ele olhar para você',
  'Encoste no braço ou no ombro do alvo',
  'Fique a menos de um metro do alvo por 5 segundos',
  'Faça o alvo te responder qualquer pergunta',
  'Faça um sinal de joia para o alvo e receba uma reação',
  'Acene para o alvo e faça ele acenar de volta',
  'Faça o alvo balançar a cabeça (sim ou não)',
  'Faça o alvo dizer qualquer palavra que comece com a letra A',
];

const MICRO = [
  'Pergunte para {NOME} se vai chover hoje',
  'Mande um emoji aleatório no WhatsApp de {NOME}',
  'Olhe fixamente para o teto perto de {NOME} por 5 segundos',
  'Peça um guardanapo para {NOME}',
  'Sente ao lado de {NOME} e troque de lugar em 2 minutos',
  'Ofereça alguma coisa para {NOME} beber',
  'Pergunte para {NOME} qual é o prato favorito da festa',
  'Elogie qualquer coisa que {NOME} esteja usando',
  'Pergunte as horas para {NOME}, mesmo sabendo',
  "Diga para {NOME}: 'eu sei o que você fez' e saia andando",
  'Dê risada de alguma coisa que {NOME} falar',
  'Tire uma foto de alguma coisa perto de {NOME}',
  'Pergunte para {NOME} se já viu seu carregador por aí',
  'Cochiche algo sem importância no ouvido de {NOME}',
  'Dê um toque de mão (high five) em {NOME}',
  'Pergunte para {NOME} uma receita qualquer',
  'Passe por {NOME} duas vezes seguidas sem dizer nada',
  'Conte para {NOME} um fato inútil que você saiba',
  'Peça para {NOME} escolher um número de 1 a 10',
  'Comente com {NOME} que a festa está animada demais para ser verdade',
  'Pergunte para {NOME} qual música deveria tocar agora',
  'Finja que esqueceu o que ia falar para {NOME}',
  'Faça um brinde com {NOME}',
  'Pergunte para {NOME} quem é a pessoa mais suspeita da festa',
];

const HAUNTING = [
  'Olhe de forma muito suspeita para um jogador vivo por 10 segundos',
  'Passe atrás de alguém e solte um suspiro bem longo',
  "Diga para alguém: 'cuidado com quem te oferece bebida hoje'",
  'Cochiche com outra pessoa enquanto olha para um terceiro',
  'Siga alguém pela festa por 30 segundos e disfarce quando a pessoa olhar',
  'Anote algo no celular toda vez que uma pessoa específica falar',
  'Pergunte para alguém: "já te pegaram?" e não explique nada',
  'Balance a cabeça negativamente quando alguém aceitar um copo',
  'Faça cara de alívio quando alguém sair de perto de você',
  'Assobie uma música de suspense perto de um grupo conversando',
  'Diga "interessante..." depois de tudo que uma pessoa falar por 1 minuto',
  'Levante de repente, olhe para a porta e sente de novo como se nada tivesse acontecido',
];

const build = (category, prefix, list) =>
  list.map((item, i) => ({
    key: `${prefix}-${String(i + 1).padStart(2, '0')}`,
    category,
    ...(typeof item === 'string' ? { text: item } : item),
  }));

export const missionsSeed = [
  ...build('WARMUP', 'warmup', WARMUP),
  ...build('ACCELERATION', 'accel', ACCELERATION),
  ...build('SUDDEN_DEATH', 'sudden', SUDDEN_DEATH),
  ...build('MICRO', 'micro', MICRO),
  ...build('HAUNTING', 'haunt', HAUNTING),
];
