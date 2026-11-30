# wMix

Aplicativo em desenvolvimento para produção audiovisual no Windows 10/11, com fluxo de trabalho inspirado em switchers de vídeo. **Ainda não é um produto pronto para transmissão profissional.**

## Estado real do protótipo

O frontend React + TypeScript (Vite) utiliza um motor de composição **Canvas no navegador, sem dependência do OBS**. Há captura de câmera e tela (mediante permissões), seleção Preview/Program, CUT, FADE, PiP, presets de layout, mixer Web Audio e gravação local WebM quando o navegador oferece suporte. A gravação e as capturas dependem das APIs e codecs disponíveis no ambiente.

O Preview de cenas preparadas usa Canvas independente; permite selecionar a câmera principal e uma fonte PiP. O FADE compõe a cena anterior em movimento quando a fonte anterior permanece disponível e recorre a um quadro congelado quando não permanece. A transição ainda requer testes com fontes físicas e cenários de perda de sinal.

**OBS Studio:** existe um adaptador opcional OBS WebSocket v5 com autenticação challenge-response, leitura de cenas/Studio Mode e comandos remotos para preparar Preview, executar CUT direto para Program e TAKE usando a transição selecionada no OBS. A conexão é explícita e as credenciais permanecem somente em memória. Esse controle remoto atua no OBS Studio; ele **não transporta o vídeo do OBS para os monitores do wMix** e não substitui o compositor local nem o futuro motor libobs.

**Desktop:** o workflow Windows compila e empacota o instalador Tauri/NSIS e verifica a inclusão do executável FFmpeg. Um CI verde comprova compilação e empacotamento no runner Windows; não comprova instalação, estabilidade ou compatibilidade em hardware físico.

## Desenvolvimento

Requisitos: Node.js 20+ e npm.

```bash
npm ci
npm run build
npm run dev
```

O build executa `tsc -b && vite build`. Para conferir resultados automatizados, consulte a aba Actions do GitHub; aprovação de build não equivale a teste com câmera, áudio, gravação ou OBS reais.

## Roteiro técnico

1. Homologar o adaptador OBS WebSocket v5 em uma sessão real do OBS no Windows, incluindo troca externa de cenas, Studio Mode, Preview, Program, CUT e TAKE.
2. Evoluir o worker libobs isolado para criar e destruir cenas/fontes com ownership explícito e tratamento de perda/recuperação de dispositivos.
3. Incorporar duas superfícies nativas independentes (Preview e Program) em HWNDs filhos da janela Tauri, sem transportar quadros por base64/IPC.
4. Conectar CUT/FADE do switcher às fontes e displays nativos; manter o Canvas como fallback até a validação real.
5. Homologar áudio, sincronização A/V, gravação, streaming, codecs, desempenho e empacotamento em Windows 10/11.

## Branches

- `main`: estável; não recebe alterações experimentais diretamente.
- `develop`: desenvolvimento e validação.

O projeto não incorpora código proprietário do vMix ou do OBS.

## Diagnóstico do painel libobs (17/11/2026)

O painel nativo mostra o resultado de `libobs_status` após uma tentativa de inicialização que falhe, evitando exibir um estado anterior. A mensagem **Vídeo inicializado (sem fontes nativas)** significa somente que a inicialização do pipeline de vídeo retornou sucesso; não comprova captura de webcam, renderização nos monitores nem CUT/FADE nativos. O Preview/Program operacional da interface permanece no compositor Canvas.

**Critérios para considerar a integração nativa pronta:** em Windows com OBS 33.0.1 compatível, carregar plugins e uma webcam, exibir quadros nativos no Preview, executar CUT para Program, testar perda e recuperação da fonte e registrar evidências do build e dos testes. Nenhum desses testes físicos foi executado neste incremento.
