# Círculo Oculto

Jogo social de missões secretas para festas, no estilo Battle Royale. Cada convidado tem um alvo e uma missão na vida real; a cada rodada, uma pessoa sai do jogo. Vence quem sobrar, ou quem tiver mais pontos quando o tempo acabar.

### Como é uma rodada

1. Todos recebem um alvo e uma missão novos.
2. Quem cumpre a missão marca no app e já recebe outra, contra outra pessoa. A 1ª missão da rodada vale 4 pontos, a 2ª vale 3 e as outras valem 2.
3. O tempo da rodada só começa a correr depois da primeira missão.
4. Quem é pego antes de marcar uma missão perde 1 ponto (no máximo uma vez por rodada) e continua no jogo.
5. Quando o tempo da rodada acaba, perde uma vida quem tem menos pontos no total. É sempre 1 pessoa, e empate se resolve por sorteio.

O anfitrião escolhe se cada um começa com 1 (padrão), 2 ou 3 vidas.

### Papéis

Cada vivo também tem um papel secreto, com um poder, que muda de tempos em tempos:

| Papel | Poder |
| --- | --- |
| Médico | Escudo: anula a primeira acusação contra ele |
| Detetive | Radar: 1 pista verdadeira sobre quem o está caçando |
| Sabotador | Alarme: troca de surpresa a missão de quem ele escolher, até 2 vezes |
| Sobrevivente | Trocar Missão: sorteia outra missão, até 2 vezes |

Quem perde todas as vidas vira fantasma: perde o papel, assombra os vivos e não pode mais vencer.

App web mobile-first (PWA), sem login. Um único container serve a API, o WebSocket e o frontend na porta 3000.

## Rodar localmente

Requer Node 22 ou mais novo.

```bash
npm install
npm run build
npm run start:memory   # usa um MongoDB temporário; os dados somem ao encerrar
```

Abra http://localhost:3000. Para simular a festa sozinho, entre com números diferentes em abas anônimas ou em outros navegadores. Com `WHATSAPP_MOCK=true` e uma `DEBUG_KEY` no `.env`, o painel `/debug` mostra os avisos simulados.

| Comando | O que faz |
| --- | --- |
| `npm start` | Produção. Exige `MONGO_URI` |
| `npm run start:memory` | Igual, com MongoDB temporário |
| `npm run dev:memory` | Desenvolvimento, com recarga em http://localhost:5173 |
| `npm test` | Todos os testes, contra um MongoDB real |

Na primeira execução, os testes e o modo `memory` baixam um binário do MongoDB (cerca de 600 MB) para o cache do usuário.

## Deploy no Dokploy

1. Crie um serviço **Compose** apontando para este repositório, com o arquivo `docker-compose.yml`.
2. Em **Environment**, cole as variáveis do `.env.example` já preenchidas.
3. Em **Domains**, adicione `festa.playturing.com.br`: serviço `festa`, porta `3000`, HTTPS ligado.
4. No Cloudflare, crie o registro DNS de `festa` com o proxy ativo, SSL em **Full (strict)** e WebSockets ligados.
5. Se o banco for o MongoDB Atlas, libere o IP da VPS em **Network Access**.
6. Faça o deploy. No lobby, use **Testar WhatsApp** antes de chamar os convidados.

Mantenha **1 réplica**: a ordem das ações de cada sala é garantida dentro do processo.

## Como funciona

```
server/src
├── engine/
│   ├── attemptMachine.js   tabela pura de transições de uma acusação
│   ├── GameEngine.js       comandos dos jogadores e tick do scheduler
│   ├── RoomContext.js      carrega e grava a sala em ordem segura
│   ├── delivery.js         quem recebeu o último aviso por WhatsApp
│   ├── view.js             o que cada jogador pode ver
│   ├── time.js             fases, relógio das rodadas, prazos e soneca
│   └── messages.js         textos do app, avisos de WhatsApp e log
├── services/whatsapp.js    fila persistente e envio pela Evolution API
├── services/push.js        avisos no celular (Web Push)
├── services/podium.js      imagem com os 3 últimos sobreviventes
├── data/missionsSeed.js    383 missões
└── models/                 schemas do MongoDB
client/src
├── screens/                uma tela por estado (`state.screen` vem do servidor)
└── components/
```

- **O servidor decide tudo.** O navegador recebe o estado já projetado e a tela a mostrar. A vítima nunca recebe nada sobre o caçador.
- **Nenhum timer em memória.** Todos os prazos são datas no MongoDB, verificadas a cada 5 segundos.
- **Queda no meio de uma ação não corrompe a partida.** A transição é gravada primeiro com `settled: false`; os efeitos são idempotentes e o próximo tick termina o que faltou.
- **WhatsApp sem pistas.** Os envios saem do número de alguém que também joga, então a mensagem é a mesma para a sala inteira, sem nome, papel, missão ou resultado, e leva só o link comum da sala. Avisos próximos são agrupados (cerca de um a cada 15 min, ou menos se a rodada for curta) e esperam o fim da soneca. A única exceção é o fim do jogo, quando todos recebem a imagem do pódio. Se a imagem falhar, vai só o texto.
- **O jogo não depende do WhatsApp.** Todo aviso geral também fica no app, em Log da Sala, igual para todos, e a imagem do pódio pode ser aberta no Dossiê Final por qualquer pessoa da sala. Quando um envio falha, o anfitrião vê para quem não chegou e pode tentar de novo ou mandar a mesma mensagem no grupo. Sem os dados da Evolution API, o servidor sobe do mesmo jeito, com os avisos só no app.
- **Avisos no celular.** Quem permitir recebe os avisos gerais como notificação, mesmo com o app fechado e mesmo se o WhatsApp falhar. É o mesmo texto genérico, na mesma hora, para todos. No Android funciona direto no Chrome; no iPhone (iOS 16.4 ou mais novo), só com o app na Tela de Início, e o próprio app mostra os passos. Não precisa configurar nada: o servidor cria as chaves no primeiro uso e guarda no banco (coleção `appsecrets`). Apagar essa coleção desliga os avisos de cada pessoa até ela abrir o app de novo.
- **Conexão ruim.** Se o WebSocket cair, o app busca o estado por HTTP a cada 15 s e sempre que a tela volta a ficar visível.
- **Soneca.** O prazo já é calculado pulando a janela, então não há nada para pausar ou retomar.

### Estados de uma acusação

```
PENDING_DELAY ─┬─ escudo ──────────────► BLOCKED_BY_SHIELD
               └─► AWAITING_VICTIM_RESPONSE ─┬─ aceita ou prazo ─► CONFIRMED
                                             └─ contesta
                                                  ▼
                   DISPUTE_AWAITING_HUNTER_PROOF ── recua ou prazo ─► CANCELLED_BY_HUNTER
                                                  │ prova
                                                  ▼
                   DISPUTE_AWAITING_VICTIM_VERDICT ─┬─ aceita ou prazo ─► CONFIRMED
                                                    └─ Juramento ───────► OVERTURNED_BY_OATH
```

Qualquer estado aberto vai para `VOIDED` quando a tentativa perde o sentido, como na saída de quem marcou.

### Regras que o código define além do básico

- A vítima é avisada entre 3 e 5 min depois da marcação, em um momento sorteado, em todas as fases.
- O relógio da rodada só aparece junto com esse aviso, para não entregar o minuto da cena. A duração dele é calculada de novo a cada rodada: divide o tempo acordado que resta pelas rodadas que faltam e desconta a espera até a primeira missão, medida nas rodadas anteriores. O mínimo são 5 min.
- Missão marcada antes de o relógio zerar ainda vale. A rodada espera as respostas em aberto, com prazo de pelo menos 5 min.
- Quem marcou uma missão antes de ser pego não perde o ponto. Se a confirmação vier depois, o ponto volta.
- O valor (4, 3 ou 2) é definido na marcação, mas só aparece na confirmação, para não contar que alguém já marcou.
- Missão marcada e ainda sem resposta não se perde: se a partida acabar ou o alvo sair do jogo, ela vale.
- W.O. tira do jogo na hora, com qualquer número de vidas, e não conta como a pessoa da rodada.
- Toda missão nova (cumprida, trocada, surpresa, Alarme ou rodada) vem com outro alvo, de preferência alguém que a pessoa ainda não caçou. Só repete quando restam 2 vivos. Não há tempo de espera, e até 3 missões podem aguardar resposta ao mesmo tempo.
- Várias pessoas podem acusar o mesmo alvo. As acusações são respondidas uma de cada vez.
- O próprio jogo também troca missões de surpresa, com o mesmo aviso do Alarme do Sabotador e na mesma quantidade, para ninguém saber se foi uma pessoa. Nada disso passa pelo WhatsApp.
- Cada pessoa tem 1 Juramento para a partida inteira.
- Fica Marcado quem passa 20% da partida (sem contar a soneca) sem cumprir nenhuma missão, a partir da Aceleração.
- Nos 30 min finais (ou desde o início da Morte Súbita, em partidas curtas) os prazos de resposta caem para 3 min.
- As missões param de valer 6 min antes da hora marcada, e é para esse momento que o relógio do app conta. As últimas respostas vão até 4 min antes. Vence quem tem mais pontos.
- Só se houver empate no 1º lugar abre uma votação, até 1 min antes do fim. Quem está empatado não vota; os outros vivos e os fantasmas votam. Se os votos empatarem, vale quem cumpriu mais missões, depois quem chegou a esse total primeiro.
- O fim do jogo tem data e hora exatas, entre 1 h e 72 h depois do início. As fases são calculadas sobre esse intervalo.
- Os papéis dos vivos são sorteados de novo a cada 1/6 da partida, entre 20 min e 4 h. Nunca na soneca nem na reta final. Ninguém repete o papel, a não ser que seja impossível, e o poder não usado se perde. As trocas compradas com pontos ficam.
- O ranking final tem quem chegou vivo ao fim. Se forem menos de 3, os últimos a cair completam o pódio. Os outros fantasmas aparecem numa lista à parte e ainda podem ganhar medalhas.
- Missão secundária vale 1 ponto, e não cumprir não tira nada. O total de pontos pode ficar negativo e vale a partida inteira. Com 2 pontos se compra uma dica do que evitar (o tema da missão que um caçador tem naquele momento, sem citar a missão nem quem caça) ou uma Trocar Missão.
- Missões secundárias chegam em ondas, iguais para todos, e nunca durante a soneca.
- A missão com álcool pode ser trocada de graça por qualquer jogador (`freeSwap` no seed).
- A lista de nomes da sala some depois do sorteio. Só o anfitrião (para remover alguém) e o Sabotador (para escolher o alvo do alarme) ainda a recebem.
- O Alarme lista todos os participantes, inclusive fantasmas, para não revelar quem já morreu.

Os valores ficam em `server/src/engine/constants.js`.

## Segurança

- O link `/j/:token` dá acesso total à conta do jogador. Ele só aparece no app do próprio jogador, em Opções, e nunca é enviado por WhatsApp.
- Quem souber o código da sala e o WhatsApp de outra pessoa consegue abrir a sessão dela, porque é assim que se volta ao jogo sem senha. O dono recebe um aviso no app quando isso acontece.
