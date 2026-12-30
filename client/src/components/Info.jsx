import { dayAndTime, endLabel, exitLabel, livesLabel, seconds, useGameContext } from '../lib/format.js';
import { RoleList } from './Roles.jsx';
import { Card, cx } from './ui.jsx';

function Entries({ items }) {
  return (
    <ol className="space-y-3">
      {items.map((e) => (
        <li key={e.id} className="flex gap-3 text-sm">
          <time className="tnum w-18 shrink-0 text-muted" dateTime={e.at}>
            {dayAndTime(e.at)}
          </time>
          <span>
            {e.title && <span className="block font-semibold">{e.title}</span>}
            <span className={cx(e.title && 'text-muted')}>{e.text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function LogPanel() {
  const { state, push } = useGameContext();
  const onPhone = push.status === 'ON';
  const notices = [...state.notices].reverse().slice(0, 12);
  const { mode, missedMe } = state.whatsapp;
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="display text-2xl">Avisos gerais</h2>
        <p className="mb-4 text-sm text-muted">
          {mode === 'ON' && 'Os mesmos que vão para o WhatsApp de todos.'}
          {mode !== 'ON' && (onPhone ? 'Os mesmos que chegam no seu celular.' : 'Eles aparecem só aqui. Abra o app de vez em quando.')}
          {mode === 'ON' && missedMe && <span className="text-amber"> O último não chegou no seu WhatsApp{onPhone ? '.' : ', então confira o app de vez em quando.'}</span>}
        </p>
        {state.bulletins.length ? <Entries items={state.bulletins.slice(0, 8)} /> : <p className="text-sm text-muted">Nenhum aviso ainda.</p>}
      </Card>
      <Card>
        <h2 className="display mb-4 text-2xl">Log da sala</h2>
        {state.log.length ? <Entries items={state.log} /> : <p className="text-sm text-muted">Nada aconteceu ainda.</p>}
      </Card>
      <Card>
        <h2 className="display text-2xl">Seus avisos</h2>
        <p className="mb-4 text-sm text-muted">Só você vê esta lista.</p>
        <Entries items={notices} />
      </Card>
    </div>
  );
}

export function RulesPanel() {
  const { state } = useGameContext();
  const s = state.room.settings;
  const delay = [...new Set([s.eliminationDelayMinSec, s.eliminationDelayMaxSec].map(seconds))].join(' a ');
  const exit = exitLabel(s.lives);
  const rules = [
    ['Como vencer', `Seja a última pessoa a sobrar, ou tenha mais pontos quando o tempo acabar, ${endLabel(state.room.endsAt)}.`],
    ['Alvos', 'Você caça alguém, e alguém pode estar caçando você. A cada missão nova, a pessoa muda.'],
    [
      'A rodada',
      `O tempo dela começa quando alguém cumpre a primeira missão. Quando acaba, quem tiver menos pontos ${exit}. É sempre 1 pessoa só, e empate se resolve por sorteio.`,
    ],
    [
      'Pontos',
      'A 1ª missão cumprida na rodada vale 4, a 2ª vale 3 e as outras valem 2. Missão secundária vale 1. Ser pego antes de marcar uma missão sua tira 1, no máximo uma vez por rodada. Os pontos valem o jogo todo.',
    ],
    ['Gastar pontos', 'Com 2 pontos você compra uma dica do que evitar, como "Cuidado com a tecnologia", ou mais 1 Trocar Missão. Gastar te deixa mais perto da saída.'],
    ['Cumpriu a missão?', `Toque em "Cumpri a Missão!" logo, porque ela pode mudar de surpresa. Você já recebe outra na hora. A pessoa só é avisada depois de ${delay}, para não desconfiar de você.`],
    ['Quando os pontos entram', 'Assim que a pessoa aceitar, ou quando o prazo dela acabar. Dá para ter até 3 missões esperando resposta.'],
    ['Foi pego?', `Você vê como foi, nunca quem foi. Aceite ou conteste em até ${s.responseTimeoutMin} minutos, ou antes, se a rodada estiver acabando. Sem resposta, vale a acusação.`],
    ['Vidas', s.lives > 1 ? `Cada um começa com ${livesLabel(s.lives)}. Quem perde todas vira fantasma.` : 'Cada um tem 1 vida só. Quem sai na rodada vira fantasma.'],
    ['Contestação', 'O caçador precisa provar com uma frase ou recuar. Depois da prova, você aceita ou usa o seu único Juramento no jogo inteiro.'],
    ['Juramento', 'Anula a missão na hora. Mas a acusação e a prova aparecem para todos no Dossiê Final.'],
    ['Missão surpresa', 'De vez em quando o jogo troca a missão de alguém sem avisar antes. O Sabotador também consegue fazer isso, e não dá para saber quem foi.'],
    ['Missão secundária', 'São ações bobas para confundir quem está de olho e somar 1 ponto. Ela troca sozinha de tempos em tempos.'],
    ['Marcado', 'Na Aceleração, quem passa muito tempo sem cumprir nada fica Marcado, e o caçador dele ganha uma dica.'],
    [
      'Avisos gerais',
      state.whatsapp.mode === 'ON'
        ? 'Chegam no WhatsApp e no celular de quem ligar os avisos. São iguais para todos e nunca dizem o que aconteceu com ninguém. Só no fim do jogo chega, no WhatsApp, a imagem com os 3 últimos sobreviventes. Se alguma mensagem não chegar, ela está no app, em Avisos gerais.'
        : 'Aparecem no app e chegam no celular de quem ligar os avisos, em Opções. São iguais para todos e nunca dizem o que aconteceu com ninguém.',
    ],
    ['Fantasmas', 'Não têm mais papel, não voltam ao jogo e não podem mais vencer. Continuam na brincadeira, assombrando os vivos. No ranking do fim entram só os últimos sobreviventes.'],
    ['Fim do jogo', 'As missões param de valer 6 minutos antes da hora marcada, para dar tempo de conferir. O relógio lá em cima já conta até esse momento.'],
    ['Empate', 'Só se houver empate no 1º lugar: abre uma votação rápida entre as pessoas empatadas. Quem não está na disputa vota, inclusive os fantasmas.'],
  ];
  if (s.sleepWindowEnabled) {
    rules.push(['Soneca', `Das ${s.sleepStartHour}h às ${s.sleepEndHour}h os prazos de resposta param. Missões continuam valendo.`]);
  }
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="display mb-4 text-2xl">Regras</h2>
        <dl className="space-y-4">
          {rules.map(([title, text]) => (
            <div key={title}>
              <dt className="font-semibold">{title}</dt>
              <dd className="text-sm text-muted">{text}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card>
        <h2 className="display text-2xl">Papéis e poderes</h2>
        <p className="mt-1 mb-4 text-sm text-muted">
          Cada vivo tem um papel secreto. De tempos em tempos todos são sorteados de novo, e o poder que não foi usado se perde.
        </p>
        <RoleList />
      </Card>
    </div>
  );
}
