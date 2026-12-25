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
    ['O círculo', 'Todos caçam alguém e são caçados por alguém. A cada rodada, os alvos e as missões mudam. Vence quem sobrar.'],
    [
      'A rodada',
      `Ela começa sem relógio. Quando alguém cumpre a primeira missão, o relógio corre para todos. Se todos cumprirem, ninguém ${exit}. Senão, quando ele zera, 1 pessoa ${exit}: a que tiver menos pontos entre as que não cumpriram. Empate se resolve por sorteio.`,
    ],
    ['Proteção', `Cumpriu a sua missão, com confirmação? Nesta rodada você não ${exit}, nem se te pegarem. E ainda pode cumprir outras para somar pontos.`],
    [
      'Quanto dura o relógio',
      'O app calcula sozinho, para o jogo acabar perto da hora marcada. Se uma rodada demora mais, as próximas ficam mais curtas.',
    ],
    ['Cumpriu a missão?', `Toque em "Cumpri a Missão!" logo, porque ela pode mudar de surpresa. A pessoa só é avisada depois de ${delay}, para não desconfiar de você.`],
    ['Foi pego?', `Você vê como foi, nunca quem foi. Aceite ou conteste em até ${s.responseTimeoutMin} minutos, ou antes, se a rodada estiver acabando. Sem resposta, vale a acusação.`],
    [
      'Pontos',
      'Missão cumprida: +2. Micro-missão: +1. Ser pego antes de marcar a sua: −1. Com 2 pontos você compra uma dica do que evitar, como "Cuidado com a tecnologia", ou mais 1 Trocar Missão. Os pontos valem o jogo todo, então gastar te deixa mais perto da saída.',
    ],
    ['Vidas', s.lives > 1 ? `Cada um começa com ${livesLabel(s.lives)}. Quem perde todas vira fantasma.` : 'Cada um tem 1 vida só. Quem sai na rodada vira fantasma.'],
    ['Contestação', 'O caçador precisa provar com uma frase ou recuar. Depois da prova, você aceita ou usa o seu único Juramento no jogo inteiro.'],
    ['Juramento', 'Anula a missão na hora. Mas a acusação e a prova aparecem para todos no Dossiê Final.'],
    ['Missão surpresa', 'De vez em quando o jogo troca a missão de alguém sem avisar antes. O Sabotador também consegue fazer isso, e não dá para saber quem foi.'],
    ['Micro-missões', 'São ações bobas para confundir quem está de olho. Se não der para cumprir, você só deixa de ganhar o ponto.'],
    ['Marcado', 'Na Aceleração, quem passa muito tempo sem cumprir nada fica Marcado, e o caçador dele ganha uma dica.'],
    [
      'Avisos gerais',
      state.whatsapp.mode === 'ON'
        ? 'Chegam no WhatsApp e no celular de quem ligar os avisos. São iguais para todos e nunca dizem o que aconteceu com ninguém. Só no fim do jogo chega, no WhatsApp, a imagem com os 3 últimos sobreviventes. Se alguma mensagem não chegar, ela está no app, em Avisos gerais.'
        : 'Aparecem no app e chegam no celular de quem ligar os avisos, em Opções. São iguais para todos e nunca dizem o que aconteceu com ninguém.',
    ],
    ['Fantasmas', 'Não têm mais papel, não voltam ao círculo e não podem mais vencer. Continuam na brincadeira, assombrando os vivos. No ranking do fim entram só os últimos sobreviventes.'],
    ['Fim do jogo', `Termina ${endLabel(state.room.endsAt)}, ou antes, se sobrar só um.`],
    ['Reta final', 'Se ainda houver mais de um vivo perto do fim, abre a votação de desempate. Fantasmas também votam.'],
  ];
  rules.push([
    'Modo Discreto',
    'Troca o jogo por uma tela de clima. Segure 2s na temperatura para voltar. Se aparecer um aviso de tempestade, o jogo precisa da sua resposta.',
  ]);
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
