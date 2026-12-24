import { dayAndTime, endLabel, seconds, useGameContext } from '../lib/format.js';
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
  const { state } = useGameContext();
  const notices = [...state.notices].reverse().slice(0, 12);
  return (
    <div className="space-y-4">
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
  const rules = [
    ['O círculo', 'Todos caçam alguém e são caçados por alguém. Quem elimina o alvo herda o alvo dele. Vence quem sobrar.'],
    ['Cumpriu a missão?', `Toque em "Cumpri a Missão!". O aviso só chega à vítima depois de ${delay}, para ela não desconfiar de você.`],
    ['Foi pego?', `Você vê apenas a causa da morte. Aceite ou conteste em até ${s.responseTimeoutMin} minutos. Sem resposta, a eliminação vale.`],
    ['Contestação', 'O caçador precisa provar com uma frase, ou recuar e ficar 30 minutos parado. Depois da prova, você aceita ou usa o seu único Juramento.'],
    ['Juramento', 'Anula a eliminação na hora. Mas a acusação e a prova aparecem para todos no Dossiê Final.'],
    ['Micro-missões', 'São ações bobas para confundir quem está de olho. A cada 2 cumpridas, você ganha 1 Trocar Missão.'],
    ['Marcado', 'Na Aceleração, quem passa muito tempo sem eliminar ninguém fica Marcado, e o caçador dele ganha uma dica.'],
    ['Avisos no WhatsApp', 'São iguais para todos e nunca dizem o que aconteceu. Chegou um? Abra o app: pode ser com você.'],
    ['Fantasmas', 'Quem é eliminado vira fantasma: não tem mais papel, não volta ao círculo e fica fora do ranking dos ganhadores. Continua na brincadeira, assombrando os vivos.'],
    ['Fim do jogo', `Termina ${endLabel(state.room.endsAt)}, ou antes, se sobrar só um.`],
    ['Reta final', 'Se sobrar mais de um vivo, abre a votação de desempate. Fantasmas também votam.'],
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
