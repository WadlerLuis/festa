# Círculo Oculto

Jogo social de missões secretas para festas, no estilo Battle Royale. Cada convidado tem um alvo e uma missão na vida real; quem elimina o alvo herda o alvo dele. Vence quem sobrar.

Cada vivo também tem um papel secreto, com um poder, que muda de tempos em tempos:

| Papel | Poder |
| --- | --- |
| Médico | Escudo: bloqueia a primeira tentativa de eliminação contra ele |
| Detetive | Radar: 1 pista verdadeira sobre quem o está caçando |
| Sabotador | Falso Alarme: 2 avisos falsos de nova missão para quem ele escolher |
| Sobrevivente | Trocar Missão: sorteia outra missão, até 2 vezes |

Quem é eliminado vira fantasma: perde o papel, assombra os vivos e fica fora do ranking dos ganhadores.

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
│   ├── attemptMachine.js   tabela pura de transições da eliminação
│   ├── GameEngine.js       comandos dos jogadores e tick do scheduler
│   ├── RoomContext.js      carrega e grava a sala em ordem segura
│   ├── view.js             o que cada jogador pode ver
│   ├── time.js             fases, prazos e janela de soneca
│   └── messages.js         textos do app, avisos de WhatsApp e log
├── services/whatsapp.js    fila persistente e envio pela Evolution API
├── data/missionsSeed.js    91 missões
└── models/                 schemas do MongoDB
client/src
├── screens/                uma tela por estado (`state.screen` vem do servidor)
└── components/
```

- **O servidor decide tudo.** O navegador recebe o estado já projetado e a tela a mostrar. A vítima nunca recebe nada sobre o caçador.
- **Nenhum timer em memória.** Todos os prazos são datas no MongoDB, verificadas a cada 5 segundos.
- **Queda no meio de uma ação não corrompe a partida.** A transição é gravada primeiro com `settled: false`; os efeitos são idempotentes e o próximo tick termina o que faltou.
- **WhatsApp sem pistas.** Os envios saem do número de alguém que também joga, então a mensagem é a mesma para a sala inteira, sem nome, papel, missão ou resultado, e leva só o link comum da sala. Avisos próximos são agrupados (no máximo um a cada 15 min) e esperam o fim da soneca.
- **Soneca.** O prazo já é calculado pulando a janela, então não há nada para pausar ou retomar.

### Estados de uma eliminação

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

Qualquer estado aberto vai para `VOIDED` quando a tentativa perde o sentido: W.O. de um dos lados, morte do caçador ou fim da partida.

### Regras que o código define além do básico

- Cooldown após eliminação: 15 min no Aquecimento, 5 min na Aceleração, nenhum na Morte Súbita.
- Fica Marcado quem passa 20% da partida sem eliminar ninguém, a partir da Aceleração.
- O desempate abre 30 min antes do fim, ou no início da Morte Súbita em partidas curtas. A votação fecha 1 min antes do fim. Empate se resolve por eliminações, depois por Juramento guardado, depois por ordem de entrada.
- No desempate, os prazos de resposta caem para 3 min e os cooldowns para no máximo 1 min.
- O fim do jogo tem data e hora exatas, entre 1 h e 72 h depois do início. As fases são calculadas sobre esse intervalo.
- Os papéis dos vivos são sorteados de novo a cada 1/6 da partida, entre 20 min e 4 h. Nunca na soneca nem depois que o desempate abre. Ninguém repete o papel, a não ser que seja impossível, e o poder não usado se perde. As trocas ganhas em micro-missões ficam.
- O ranking final tem só quem chegou vivo ao fim. Os fantasmas aparecem numa lista à parte e ainda podem ganhar medalhas.
- Micro-missões chegam em ondas, iguais para todos, e nunca durante a soneca.
- A missão com álcool pode ser trocada de graça por qualquer jogador (`freeSwap` no seed).
- A lista de nomes da sala some depois do sorteio. Só o anfitrião (para remover alguém) e o Sabotador (para escolher o alvo do alarme) ainda a recebem.
- O Falso Alarme lista todos os participantes, inclusive fantasmas, para não revelar quem já morreu.

Os valores ficam em `server/src/engine/constants.js`.

## Segurança

- O link `/j/:token` dá acesso total à conta do jogador. Ele só aparece no app do próprio jogador, em Opções, e nunca é enviado por WhatsApp.
- Quem souber o código da sala e o WhatsApp de outra pessoa consegue abrir a sessão dela, porque é assim que se volta ao jogo sem senha. O dono recebe um aviso no app quando isso acontece.
