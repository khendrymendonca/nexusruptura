# Como Compartilhar o Nexus: Ruptura Virtual

Você tem **duas formas** prontas para compartilhar o jogo com testadores:

---

## Opção 1: Executável Único para Windows (`Nexus-Ruptura.exe`)

- O arquivo pronto fica em: `dist/Nexus-Ruptura.exe`.
- **Para o testador:** basta baixar esse único arquivo e dar **dois cliques**.
  - Não precisa ter Node.js instalado.
  - Não precisa descompactar nenhuma pasta.
  - O jogo abre automaticamente no navegador (`http://localhost:3030`) e gera um link Cloudflare público (`https://....trycloudflare.com`) para convidar amigos de qualquer lugar.
  - *Aviso do Windows SmartScreen:* como o `.exe` não tem certificado digital pago, o Windows pode mostrar *"O Windows protegeu o computador"*. Basta o testador clicar em **"Mais informações" → "Executar assim mesmo"**.
- **Para gerar uma nova versão** sempre que você atualizar o jogo:
  - Dê dois cliques em `GERAR_EXE.bat` (ou rode `npm run build:exe`).
  - Se quiser uma versão mais leve (~55 MB menor, usando SSH do Windows em vez de embutir o Cloudflare), rode `npm run build:exe:lite`.

---

## Opção 2: Link Online Permanente e Gratuito (Render.com)

Ideal para testes onde ninguém precisa baixar nada (funciona no PC, Mac e Celular) e sem aviso do Windows:

1. Crie uma conta gratuita no [GitHub](https://github.com) e crie um repositório (pode ser privado ou público).
2. Envie **apenas o conteúdo da pasta `Nexus - Ruptura Virtual`** para esse repositório (o `.gitignore` já ignora arquivos pesados como `dist/`, `data/` e `tools/cloudflared.exe`).
3. Crie uma conta gratuita no [Render.com](https://render.com) usando seu GitHub.
4. No Render, clique em **New + → Blueprint** (ou **Web Service**), selecione o repositório do jogo e confirme.
   - O arquivo `render.yaml` já configura tudo automaticamente (`node server.js`, healthcheck `/health` e `SKIP_TUNNEL=1`).
5. Em cerca de 1 minuto o Render gera um link fixo (ex.: `https://nexus-ruptura-virtual.onrender.com`).
6. Basta mandar esse link para os testadores!

> **Nota sobre o plano gratuito do Render:** se ninguém acessar o site por 15 minutos, o servidor "dorme" e leva ~30 segundos para acordar no próximo acesso. As salas criadas também são limpas quando o servidor reinicia. Para sessões de playtest funciona perfeitamente!
