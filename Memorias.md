# Memórias e Regras do Projeto — Nexus: Ruptura Virtual

Este documento registra as regras imutáveis, decisões de design, arquitetura e restrições do projeto **Nexus: Ruptura Virtual**. Toda alteração futura deve respeitar estas diretrizes.

---

## Regra de Ouro Visual
- **NÃO USAR ÍCONES QUE NÃO SEJAM TECH:** É proibido usar emojis comuns na interface (como `📖`, `📷`, `👁`, `✏️`, `🔐`, `📋`, `🎲` soltos em botões/portais quando houver alternativa vetorial). Todos os ícones de ação, setores e ferramentas devem ser **SVG vetoriais com temática tech / holográfica** (`stroke="currentColor"`, brilho/glow compatível com a cor do setor).

---

## Identidade e Fluxo de Entrada
1. **Sem escolha de "Modo Normal vs Modo TV" na abertura:** Ao abrir o jogo, pergunta-se o **codinome** do agente, exibe-se o briefing do **Projeto Escathon** e segue direto para os **4 Setores**.
2. **4 Setores com Cores Padronizadas (alinhamento uniforme e mesma altura):**
   - **Setor 01 — Nova Partida** (`#38bdf8` Azul/Ciano): campo opcional *Nome da Equipe* + botão *Criar Sala* (conexão com TV ocorre apenas *depois* de abrir a sala).
   - **Setor 02 — Entrar numa Sala** (`#facc15` Dourado): *Digitar o Código* ou *Ler QR Code (TV)*.
   - **Setor 03 — Streaming** (`#a855f7` Roxo): lista todas as salas abertas no servidor (as salas permanecem abertas enquanto não forem encerradas explicitamente pelo botão `✕` do Host ou pelo painel Admin; clicar em `←` apenas volta para a tela inicial sem apagar a sala). Clicar em uma sala entra como espectador.
   - **Setor 04 — Boas-Vindas ao Projeto** (`#10b981` Verde Esmeralda): ícone `?` holográfico + *Resumo Rápido das Regras* (guia curto apresentado pela Nebula).
3. **Crachá do Agente:** Exibe `PROJETO ESCATHON · CREDENCIAL DE ACESSO`, o nome do agente e um lápis tech ao lado do nome para editar o codinome inline, sem voltar para a tela inicial.
4. **Admin (`Gerenciar / Fechar Salas`)**: Botão discreto **apenas no canto superior direito**, protegido pela senha de administrador (`070812` / `ADMIN_PASSWORD`).
5. **Centralização:** A caixa de entrada inicial (codinome/briefing) deve permanecer centralizada na tela em qualquer tamanho ou orientação.

---

## Modo TV, Modo Horizon e Celular
- **PC:** Sempre entra no **Modo Tabuleiro** normal (nunca força Modo Horizon no computador).
- **Celular:** Ao criar ou entrar em uma sala, pergunta ao jogador:
  - **Modo Horizon (Controle):** Indicado para quando estiver jogando pela TV ou transmitindo a tela.
  - **Modo Tabuleiro:** Indicado caso vá jogar vendo o tabuleiro diretamente pelo celular.
- **Tela da TV (`/tv`):** A TV **não cria salas**; ela aguarda o Host abrir uma sala exibindo um **código numérico de 4 dígitos** (`0–9`). Quando o Host digita esse código na TV, a TV conecta na sala e exibe o **QR Code da sala** para todos os jogadores escanearem e entrarem juntos.
- **Responsividade Mobile (Vertical e Horizontal):**
  - Cabeçalho compacto sem ícones entulhados: apenas Logo + Código + botão **☰ Ajustes**.
  - Menu lateral (**☰ Ajustes**) reúne: Copiar Código, Copiar Link, Screencast (TV), Guia Rápido, Jogadores na Partida, Encerrar Sala (Host) e Sair.
  - Na horizontal (landscape), o grid de personagens e a ficha/arte ficam lado a lado para evitar rolagem excessiva.

---

## Lobby e Seleção de Personagens
- **Sem textos de cor ou ordem:** Não exibir cores dos meeples (ex.: *"Orion - Azul"*) nem explicações longas sobre sorteio de ordem de turnos.
- **Grid de Cartas 3D:** No PC, o grid usa 4 colunas para caber sem rolagem vertical. Os cards exibem apenas o ícone e o nome do personagem (sem rótulos como *"Livre"* ou *"Seu"*). Quando outro jogador escolhe um personagem, a carta **vira para trás em 3D** mostrando o verso.
- **Na Sorte:** Ao escolher *Na Sorte*, o personagem **não** é revelado no Lobby — só é sorteado e revelado ao iniciar a partida.
- **Tooltips Responsivos:** Termos de jogo nas habilidades (como *Evento Nexus*, *Despertar Nexus*, *Ponto de Ruptura*, *Constante*, *Único*) exibem explicações flutuantes que sempre respeitam os limites da tela.
- **Botões Pronto / Iniciar:** Posicionados de forma sutil à direita; o botão de iniciar exibe apenas **Iniciar** (sem contadores extensos) e libera quando todos estiverem prontos.
- **Introdução da Missão:** Estilo militar **datilografado** exibindo o nome da equipe e o universo da missão (ex.: `EQUIPE <NOME> — MODO DE TESTE ATIVADO! MISSÃO: O ALERTA!`).

---

## Regras de Jogo, Vitória, Logs e Servidor
1. **Códigos de Sala:** Sempre **4 caracteres alfanuméricos** (`A–Z` e `0–9`, evitando ambíguos).
2. **Efeitos das Casas:** Os efeitos das casas (como `?`) **só são ativados ao se mover normalmente para elas**, nunca por efeitos de recuo ou avanço.
3. **Condições de Fim de Partida:**
   - **O Alerta / Ira de Gaia / Elísia:** Quem chegar à casa **80** vence.
   - **Ablon-13:** Se todos forem eliminados pelo meteoro, a partida termina em derrota; se coletarem as 6 peças do Canhão e alcançarem a casa **80**, todos vencem.
   - **A Praga:** Se um sobrevivente chegar à casa **80**, os Sobreviventes vencem; se todos virarem Zumbis, os Zumbis vencem.
4. **Pós-Partida:** Exibe **Partida Finalizada** + vencedor(es) e pergunta **Jogar Novamente** ou **Voltar para o Lobby**. Ao clicar em *Jogar Novamente*, abre votação (Manter vs Trocar personagens): maioria *Trocar* volta todos ao Lobby; maioria *Manter* permite que quem quis trocar escolha entre os personagens restantes (se não sobrar nenhum, mantém o atual).
5. **Logs e Espectador:** Partidas gravam logs persistentes em `data/match_logs/` exportáveis (JSON/TXT) e excluíveis apenas com a senha de administrador. O Admin pode assistir a qualquer sala ativa em modo espectador.
6. **Testes Locais antes do GitHub:** Sempre garantir que o servidor local (`INICIAR_SERVIDOR.bat` / `server.js`) esteja atualizado e testado antes de subir alterações para o GitHub.

## Refatorações Recentes de UI/UX (15/12/2026)
- **HUD do Modo Tabuleiro (`#gameView.fullscreen-board-mode` / `#fsDock`):**
  - Container principal travado em `grid-template-rows: minmax(0, 1fr) auto; height: 100dvh; overflow: hidden;` (zero barras de rolagem).
  - Palco superior dedicado ao `#boardSvg` (`viewBox="-8 -36 1456 856"`, `padding-top: 26px`) com pílula flutuante discreta no canto superior esquerdo (`#fsFloatingPill`).
  - Dock Tático Inferior fixo (`height: 84px`) em 3 colunas (`auto 1fr auto`): Fila de Agentes com casa e rolagem abaixo de cada avatar, Status + Ferramentas (`Regras`, `Evento` com hexágono `?`, `Duelo`, `Gaia`, `Mapa`) sem sobreposição, e Estação de Dados/Turno contextual (`1D | 2D` + `ROLAR DADOS` que alterna para `PASSAR VEZ`).
  - Faixas duplicadas inferiores ocultadas no modo tabuleiro e emojis substituídos por ícones SVG inline.
- **Modal de Evento Nexus (`#ruptureRouletteModal`):**
  - Revelação progressiva em 2 etapas dentro de `max-height: 88dvh; width: min(92vw, 640px); overflow: hidden;` e `z-index: 120` (acima do `.audio-panel` em `z-index: 40`).
  - Etapa 1 (Antes da rolagem): Grelha `2–12` oculta por padrão, foco nos 2 dados 3D, botão `ROLAR 2D6` (`min-height: 48px`) + `IGNORAR EVENTO` (Orion) + botão discreto `Ver Tabela (2–12)`.
  - Etapa 2 (Após a rolagem): Recolhe os controles de rolagem e destaca apenas a carta sorteada com botão único de confirmação.
- **Detector Automático de Viewport (`syncViewportLayout`):**
  - Calcula `vw`/`vh` via `window.visualViewport` (ou `innerWidth`/`innerHeight`) no carregamento, `resize`, `orientationchange` e `visualViewport.resize`.
  - Injeta `--app-vw` e `--app-vh` no `:root` e aplica classes no `<body>`: `vp-mobile-landscape` (`vh <= 500 && vw > vh`), `vp-mobile-portrait` (`vw <= 600 && vh >= vw`), `vp-compact-width` (`vw <= 920`) e `vp-desktop`.
  - Em `vp-mobile-landscape` / `vp-compact-width`, o dock inferior reduz para `68–74px`, oculta rótulos de texto secundários nos botões do centro (`36x36px` apenas SVG) e compacta avatares não-ativos; em `vp-mobile-portrait`, empilha o dock em 2 linhas confortáveis.

## Fundo Hexagonal Neon Reativo (18/12/2026)
- **Camada Canvas + Glassmorphism (`#hex-neon-bg` em `public/index.html` e `public/styles.css`):**
  - Canvas fixo em tela cheia (`z-index: 0; pointer-events: none;`) com fundo radial escuro (`#0c162b` → `#050811` → `#02040a`), painel `.cine-entry-box` em glassmorphism (`rgba(9, 14, 28, 0.72)` + `backdrop-filter: blur(6px)`) e elevação `translateY(-4px)` no `:hover` dos 4 setores.
- **Motor Hexagonal (`public/hex-bg.js`):**
  - Malha hexagonal responsiva ao `resize`, com rastro neon no cursor/toque (`190px`), ondas circulares (*ripples*) ao clicar, transição suave (*lerp*) da cor global conforme o hover dos 4 Setores (`#38bdf8`, `#facc15`, `#a855f7`, `#10b981`) e pausa automática do `requestAnimationFrame` via `MutationObserver`/`visibilitychange` ao sair da tela inicial.
- **Reatividade à Trilha Sonora (`Web Audio API`):**
  - `window.NexusHexBg.attachAudio(sound.musicEl)` reutiliza o nó `createMediaElementSource` (sem duplicar áudio), conecta `AnalyserNode` (`fftSize = 256`) e lê a energia dos graves (índices `0–6`) para modular `fillAlpha`, `strokeAlpha`, `lineWidth` e pulso radial central, com fallback silencioso para ondulação matemática quando pausado ou bloqueado.
- **Fundo Hexagonal RGB & Sala de Treinamento (18/12/2026):**
  - `public/hex-bg.js` opera em modo **RGB contínuo** (`hslToRgb`) com transição suave para a cor do setor em hover.
  - Adicionado botão **Sala de Treinamento** no **Setor 04** (`#btnStartTrainingEntry`) com escolha de personagem (`#trainingCharModal`), fase solo local de **30 casas** (`0–30`) e HUD tutorial dinâmico em 6 etapas (`#trainingGuideHud`) cobrindo controles online, Pontos de Ruptura (`?`), Eventos Nexus, habilidades e os 6 Universos.
- **Portal Nexus II: Galaxy Incursion (21/12/2026):**
  - Adicionado um **Buraco Negro** discreto no canto inferior esquerdo da tela inicial (`#btnGalaxyIncursionPortal`) que abre a seção isolada `#galaxyView` (`public/galaxy/galaxy.js` + `public/galaxy/logo.png`).
  - Roda no mesmo servidor e mesmo link sem interferir nos testes/salas do **Nexus: Ruptura**. Os arquivos-fonte de design/planilhas do Galaxy Incursion ficam em `D:\Meu Drive\Criação de Jogos\Nexus Galaxy Incursion`.

## Refatoração v2.0 — Experiência de Jogo Online & Regras Fechadas dos Universos (23/12/2026)
- **Alinhamento 1:1 Absoluto do Tabuleiro:** arte de fundo unificada como `<image id="boardBgSvgImage" x="0" y="0" width="1440" height="810" />` dentro do próprio `#boardSvg` (`viewBox="0 0 1440 810"`), eliminando qualquer desalinhamento entre hexágonos e arte em qualquer resolução/DPI/zoom, e Service Worker ajustado para respeitar query strings de versão nos assets.
- **Carta 3D Interativa do Personagem:** bloco esquerdo substituído pela carta oficial (`public/assets/cards/front_orion.png` e `back_personagens.png` recortados em `227×339`), com **zoom flutuante no hover** e **flip 3D no clique** (removidos os botões manuais de "Ver Habilidades" para agentes constantes e o botão "Passar Vez").
- **Ações de Posição & Turno Automático:** formalizados `MOVIMENTO`, `AVANCO`, `RECUO` e `TROCA` em `server.js` (casas especiais só ativam em `MOVIMENTO`). Rolagem de movimento anda automaticamente, **Orion** recebe prompt exclusivo *Sim/Não* ao cair em `?` (e +1 casa automática ao ultrapassar após troca de universo), **Zumbi** escolhe 1 dos 2 dados no `2d6`, Eventos Nexus rolam direto com animação ao vivo para toda a sala (incluindo espectadores) e aplicam os efeitos após o fechamento do popup, passando a vez automaticamente.
- **Abalo Dimensional:** removido de todas as trocas normais de universo (Casa `30` e Eventos `2`/`12`), mantido **somente na Incursão Final (Casa `79`, ao tirar `4–6`)**.
- **Regras Fechadas dos Universos:**
  - **O Alerta:** eventos `3` a `11` 100% automatizados (incluindo rolagem `1d6`, teste coletivo e seleção de alvo).
  - **Ablon-13:** **Pânico** (`2d6` somados + habilidades comuns bloqueadas, mantendo apenas Despertares Nexus), Canhão de Antimatéria com **slots numerados `1–6`**, rolagem `2d6` ao passar/parar em ficha com coleta de trás pra frente, fichas atingidas pelo meteoro saem do tabuleiro e exigem `2×` acertos (`1×` conserta, `1×` coleta), meteoro avança `+1` toda rodada, `+1` no movimento após a 3ª rodada, eventos `2–12` automatizados (incluindo Supressão Global até tirar `4`) e sem Abalo Dimensional.
  - **Overdrive:** limite máximo de **2 peças**, coleta por passagem ou parada, colisão apenas contra quem tem peças (`-5` casas + perde 1 peça rerolada, com prioridade antes da passiva da Venus), chegada na Casa `80` sem 2 peças retorna à peça mais atrás no mapa (ou 1 casa atrás do jogador com peças mais próximo), sem regra do `6`.
  - **Ira de Gaia:** Cataclisma rolado automaticamente ao final de cada rodada (sem repetição do anterior), efeitos/animações disparando somente **após** o overlay do dado fechar, **Terremoto** `-1` (mín. 1, escapa com `6`, sem piscar após passar), **Erupção** (`par +2 / ímpar -1`), **Tsunami** (curto-circuito nos `?`), **Tornado** com escudo único na casa `+1`.
  - **A Praga:** **Paciente Zero** garantido na ativação (último da trilha; empate = último da ordem de turno) posicionado `1` casa atrás do pelotão sem ativar efeito de casa, toque do Zumbi infecta **Venus** antes da passiva dela, fuga de sobrevivente `+1` / Zumbi `-3` (ou Casa `0` ao tirar `6`), eventos `3–12` automatizados.
