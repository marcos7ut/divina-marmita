# Arquitetura

Site 100% estático (GitHub Pages) + Firebase (Auth e Firestore). **Sem etapa de build**: ES Modules direto no navegador.

```
index.html            site do cliente
painel/index.html     painel da cozinha (noindex)
data/menu.json        catálogo: pratos, preços, categorias, plano padrão da semana
assets/js/
  lib/                lógica PURA (sem DOM), toda testada em Node
    cart.js           carrinho, totais, mínimo, taxa
    menuState.js      plano da semana × edição do dia → ativo | esgotado | oculto
    eta.js            previsão de prazo a partir da fila
    validate.js       monta/valida pedido e lead (preço sempre do catálogo)
    stats.js          métricas do dia (faturamento, ticket, preparo médio, top pratos…)
    cmv.js            CMV teórico: custo dos itens vendidos, CMV %, lucro bruto, margem por prato
    ficha.js          ficha técnica: custo da marmita pelos ingredientes, zero a zero, preço sugerido, cor
    status.js         máquina de estados do pedido
  data/
    store.js          escolhe o armazenamento
    firebase.js       Auth + Firestore (produção)
    local.js          localStorage + BroadcastChannel (demonstração/testes)
  site/               telas do cliente (menu, carrinho, rastreio, reserva, VIP)
  painel/             telas da cozinha (login, quadro de pedidos, entregas, cardápio, custos, relatórios, ajustes)
firebase/             regras e índices do Firestore
tests/                lógica · regras+integração (emuladores) · ponta a ponta (Playwright)
```

## Modelo de dados (Firestore)

| Caminho | Quem escreve | Conteúdo |
|---|---|---|
| `config/menu` | dono | `{ day: 'AAAA-MM-DD', on: [ids], out: [ids] }` — vale só no dia em que foi salvo |
| `config/plan` | dono | `{ dias: { 1: [ids], … } }` — cardápio padrão de cada dia |
| `config/ops` | dono | `{ aberto, base, porPedido, cozinheiros, deslocamento, fila }` — prazo e pausa |
| `orders/{id}` | cliente (criar) · dono (status) | pedido; `rec` = hora do **servidor** em que chegou (define a fila); `ts` = hora de cada etapa; `moto` = entregador; `pago` = Pix conferido |
| `staff/team` | dono | `{ motos: ['João', 'Pedro'] }` — nomes dos entregadores (só o dono lê) |
| `staff/ficha` | dono | `{ ing: { id: { n, u: 'kg'\|'L'\|'un', qtd, preco } }, rec: { 'parm\|M': [{ i, q }] }, fixos: { mes, marmitas, taxa } }` — ficha técnica (só o dono lê) |
| `staff/costs` | dono | `{ custos: { 'parm|M': 9.5, … }, meta: 35 }` — custo de cada prato/tamanho e meta de CMV (só o dono lê) |
| `leads/{id}` | cliente (criar) · dono (ler) | cadastro VIP |

## Decisões que valem explicar

- **O cardápio "expira" sozinho à meia-noite.** `config/menu.day` guarda o dia; se não for hoje, vale o plano da semana. O dono nunca precisa "resetar" nada, e esquecer um prato ligado não vaza para o dia seguinte. (O bug do protótipo original: dependia de uma API que só existe dentro do Claude, por isso nada salvava fora dele.)
- **Três estados, não dois.** *Esgotou* é diferente de *Oculto*: o prato continua na vitrine, riscado, e o cliente entende que "foi hoje, volta outro dia".
- **Prazo calculado, não chutado.** `preparo = base + (fila ÷ cozinheiros) × minutos por pedido`; entrega soma o deslocamento. O painel publica `fila` em `config/ops`; o site usa para mostrar a faixa ao cliente. O dono ajusta os 4 números em **Ajustes**.
- **Fila justa.** O número do pedido (Nº 1, 2, 3…) e a ordem de atendimento vêm de `rec`, gravado com `serverTimestamp()` e **exigido pelas regras** (`d.rec == request.time`). O relógio do celular do cliente não consegue furar a fila. O painel marca o **▶ PRÓXIMO** e pede confirmação se alguém tentar começar outro pedido antes.
- **Fluxo com entregador.** Entrega: novo → em preparo → pronto → **saiu (com entregador)** → entregue. Retirada pula a rua. Ao sair, o painel pergunta quem leva; a aba **Entregas** mostra, por entregador, o que está na rua, quanto cobrar, taxas e o dinheiro a acertar no fim do dia.
- **CMV teórico, sob demanda.** O custo de cada prato fica em `staff/costs` (o cliente nunca lê). O CMV do dia sai dos pedidos já carregados; o do mês só é buscado quando o dono toca em *Ver o mês*, para não gastar a cota gratuita do Firestore. Base = valor dos itens, sem taxa de entrega; itens sem custo ficam fora do % e são avisados.
- **Ficha técnica manda no custo.** Se um prato tem ficha, o CMV usa o custo calculado pelos ingredientes; o custo digitado à mão só vale para pratos sem ficha. Cores: vermelho = preço não cobre ingredientes + parte dos fixos + taxa; amarelo = cobre, mas CMV acima de 30%; verde = CMV até 30%.
- **Primeira impressão rápida.** A primeira foto do topo vem direto no HTML com prioridade (não espera o JavaScript nem o cardápio), as fontes ficam em `assets/fonts/` (sem Google Fonts) e o deploy compacta JS e CSS em `_site/` (`tools/minify.mjs`); o código do repositório continua legível.
- **Compartilhamento e Google.** `index.html` tem Open Graph (imagem `assets/img/og-image.jpg`, 1200×630) para o link sair com foto no WhatsApp, e uma ficha `Restaurant` em JSON-LD (endereço, horário, telefone). O `npm run check` valida o JSON-LD e a existência da imagem.
- **Página enxuta e com ícones próprios.** O cardápio vem logo depois do topo (a feijoada é um cartão compacto e o formulário só abre ao tocar em "Reservar"); itens sem foto viram linha compacta; a página usa os ícones de `assets/img/icons.svg` (função `icon()` em `lib/dom.js`) em vez de emoji. Emoji ficam só nas mensagens enviadas pelo WhatsApp.
- **Painel à prova de esquecimento.** Navegadores bloqueiam som até alguém tocar na tela: se o painel abrir assim, aparece uma faixa vermelha "toque para ativar" (e há "Testar o som" em Ajustes). As dicas ficam abertas nas 5 primeiras visitas e depois recolhem. Ações raras (voltar etapa, cancelar) ficam no menu **Mais** do pedido. **Modo cozinha**: tela cheia, só a fila, tela sempre ligada.
- **Relatórios sob demanda.** A aba **Relatórios** (`lib/report.js`) lê os pedidos de 7/30/90 dias só quando é aberta — vendas por dia, clientes que mais pedem (agrupados pelo telefone) e busca no histórico. Leituras de período (`loadOnce`) esperam a resposta do servidor, não o cache, para não mostrar números pela metade.
- **Rastreio sem login.** O id do pedido (128 bits) é o segredo: `get` é público, `list` é do dono.
- **Mesma interface para dois armazenamentos** (`store`): permite demonstrar o produto sem Firebase e testar o fluxo inteiro em CI sem rede.
