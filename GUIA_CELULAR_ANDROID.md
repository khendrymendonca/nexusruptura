# Iniciar o servidor pelo celular Android (Termux)

Faz o mesmo que o `INICIAR_SERVIDOR.bat` do notebook: sobe o servidor e gera o link online (Cloudflare).

## Uma vez só (preparação)
1. Instale o **Termux** pela **F-Droid** (a versão da Play Store está desatualizada): https://f-droid.org/packages/com.termux/
2. Copie esta pasta do projeto para o celular (Google Drive, USB ou zip). Pode excluir `node_modules`, `dist` e `data`.
3. No Termux:
   ```
   termux-setup-storage
   pkg update -y
   cd ~/storage/downloads/NOME_DA_PASTA   # ajuste para onde copiou
   bash INICIAR_CELULAR_TERMUX.sh
   ```
   Na primeira execução ele instala `nodejs` e `cloudflared` sozinho.

## Todo dia
Abra o Termux e rode: `bash INICIAR_CELULAR_TERMUX.sh`
(Opcional: instale **Termux:Widget** para ter um botão na tela inicial que executa o script.)

- O link online (`https://xxxx.trycloudflare.com`) aparece no terminal e dentro do jogo, no convite da sala.
- No próprio celular, abra `http://localhost:3030` para criar a sala.
- Para a TV: abra `http://IP-DO-CELULAR:3030/tv`, na mesma rede Wi-Fi.

## Dicas importantes
- Android mata apps em segundo plano: em *Configurações > Apps > Termux > Bateria* escolha **Sem restrições**. O script já usa `termux-wake-lock` (aparece na notificação do Termux).
- Mantenha o celular carregando durante a partida.
- Parar: `Ctrl+C` no Termux (ou "Exit" na notificação do Termux).