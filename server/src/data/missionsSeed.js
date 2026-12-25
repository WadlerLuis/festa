/**
 * Banco de missões. A chave (`key`) é estável: o seed faz upsert por ela, então
 * dá para corrigir textos aqui e reiniciar o servidor sem duplicar nada.
 *
 * Nas micro-missões, {NOME} vira o nome do colega sorteado. `freeSwap` marca as
 * missões que qualquer um pode trocar sem gastar carga.
 *
 * Cada missão de eliminação tem um tema. É ele que vira a "Dica do que evitar"
 * comprada com pontos: ajuda a vítima sem contar qual é a missão nem de quem é.
 */
export const TIPS = Object.freeze({
  charm: 'Cuidado com quem está simpático demais.',
  drink: 'Cuidado na hora de beber.',
  favor: 'Cuidado com quem te pede um favor.',
  food: 'Cuidado com o que te oferecem.',
  greet: 'Cuidado com cumprimentos.',
  hands: 'Cuidado com o que colocam na sua mão.',
  info: 'Cuidado com quem te pede uma informação.',
  look: 'Cuidado com para onde você olha.',
  move: 'Cuidado ao sair do seu lugar.',
  photo: 'Cuidado com câmeras e fotos.',
  show: 'Cuidado com quem quer te ver dando show.',
  story: 'Cuidado com quem quer saber da sua vida.',
  talk: 'Cuidado com conversas inocentes.',
  tech: 'Cuidado com a tecnologia.',
  things: 'Fique de olho nas suas coisas.',
  touch: 'Cuidado com quem chega perto demais.',
});

const WARMUP = [
  ['hands', 'Faça o alvo aceitar um copo de bebida diretamente da sua mão'],
  ['food', 'Sirva comida no prato do alvo ou entregue um petisco na mão dele'],
  ['tech', 'Mande uma mensagem no WhatsApp para o alvo e faça ele te responder (qualquer coisa)'],
  ['look', 'Faça o alvo olhar para o teto ou para o céu'],
  ['charm', 'Conte uma piada e faça o alvo dar risada'],
  ['things', 'Pegue o chinelo ou calçado do alvo, ou mude-o de lugar quando ele tirar'],
  ['tech', 'Faça o alvo segurar o seu celular por pelo menos 3 segundos'],
  ['charm', 'Faça o alvo concordar com uma opinião polêmica (ex: uva-passa no arroz é bom)'],
  ['drink', 'Faça um brinde encostando o seu copo no copo do alvo'],
  ['info', 'Faça o alvo te dizer que horas são'],
  ['photo', 'Tire uma foto ou selfie em que o alvo apareça junto com você'],
  ['talk', 'Faça o alvo falar o próprio nome ou apelido'],
  ['favor', 'Peça para o alvo te passar o sal, um guardanapo ou algum objeto da mesa'],
  ['story', 'Faça o alvo te contar uma história de quando era criança'],
  ['show', 'Faça o alvo cantar um trecho de qualquer música'],
  ['food', 'Convença o alvo a experimentar uma comida ou bebida que você escolheu'],
  ['favor', 'Faça o alvo te ajudar a carregar, abrir ou procurar alguma coisa'],
  ['tech', 'Faça o alvo te mostrar uma foto ou vídeo no celular dele'],
  ['move', 'Faça o alvo trocar de lugar ou de cadeira por sua causa'],
  ['story', 'Faça o alvo te contar uma meta ou promessa para o ano que vem'],
  ['show', 'Faça o alvo dançar com você por pelo menos 5 segundos'],
  ['talk', 'Faça o alvo te recomendar um filme, série ou música'],
  ['favor', 'Faça o alvo chamar outra pessoa pelo nome a seu pedido'],
  ['show', 'Faça o alvo imitar alguém da família ou uma pessoa famosa'],
  ['things', 'Coloque um objeto pequeno perto do alvo (na mesa, bolsa ou cadeira) e faça ele pegar'],
  // Precisa envolver o alvo, senão ele não teria como confirmar ou contestar.
  ['drink', 'Beba um gole de algo com álcool junto com o alvo, ou faça ele beber (só vale entre maiores de 18)', { freeSwap: true }],
];

const ACCELERATION = [
  ['talk', "Faça o alvo responder 'sim' para qualquer pergunta"],
  ['charm', 'Elogie a roupa ou o cabelo do alvo e faça ele agradecer'],
  ['touch', 'Toque no ombro do alvo enquanto fala com ele'],
  ['talk', "Faça o alvo dizer a palavra 'não'"],
  ['touch', 'Faça o alvo te dar um toque de mão (high five)'],
  ['talk', "Faça o alvo perguntar 'o quê?' ou pedir para você repetir"],
  ['talk', 'Faça o alvo dizer um número qualquer'],
  ['info', 'Faça o alvo apontar para alguma coisa ou alguém'],
  ['talk', 'Faça o alvo dizer o nome de uma comida'],
  ['move', 'Faça o alvo se levantar da cadeira por sua causa'],
  ['hands', 'Entregue qualquer objeto na mão do alvo'],
  ['info', 'Faça o alvo te dizer onde está outra pessoa'],
  ['photo', 'Faça o alvo sorrir para uma foto'],
  ['drink', 'Faça o alvo beber um gole logo depois de você sugerir'],
  ['story', 'Faça o alvo te contar o que comeu hoje'],
  ['talk', 'Faça o alvo dizer o nome de uma cor'],
  ['touch', 'Caminhe ao lado do alvo por pelo menos 5 passos'],
];

const SUDDEN_DEATH = [
  ['tech', 'Faça o alvo olhar para a tela do seu celular'],
  ['greet', "Diga 'feliz Natal' ou 'feliz Ano-Novo' e faça o alvo responder"],
  ['look', 'Faça o alvo olhar nos seus olhos por 2 segundos'],
  ['greet', "Diga 'oi' e faça o alvo responder"],
  ['look', 'Chame o alvo pelo nome e faça ele olhar para você'],
  ['touch', 'Encoste no braço ou no ombro do alvo'],
  ['touch', 'Fique a menos de um metro do alvo por 5 segundos'],
  ['talk', 'Faça o alvo te responder qualquer pergunta'],
  ['greet', 'Faça um sinal de joia para o alvo e receba uma reação'],
  ['greet', 'Acene para o alvo e faça ele acenar de volta'],
  ['talk', 'Faça o alvo balançar a cabeça (sim ou não)'],
  ['talk', 'Faça o alvo dizer qualquer palavra que comece com a letra A'],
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
  list.map((item, i) => {
    const key = `${prefix}-${String(i + 1).padStart(2, '0')}`;
    if (typeof item === 'string') return { key, category, text: item };
    const [theme, text, extra] = item;
    return { key, category, text, tip: TIPS[theme], ...extra };
  });

export const missionsSeed = [
  ...build('WARMUP', 'warmup', WARMUP),
  ...build('ACCELERATION', 'accel', ACCELERATION),
  ...build('SUDDEN_DEATH', 'sudden', SUDDEN_DEATH),
  ...build('MICRO', 'micro', MICRO),
  ...build('HAUNTING', 'haunt', HAUNTING),
];
