# wMix — Roadmap técnico

## Implementado no repositório

- [x] Interface React + TypeScript + Vite com Preview/Program, fontes, transições, áudio e gravação local via APIs web.
- [x] Adaptador opcional OBS WebSocket v5: autenticação challenge-response, catálogo de cenas, Studio Mode, Preview, Program, CUT e TAKE remoto.
- [x] Atualização de nomes de cenas por eventos do OBS, inclusive ao alternar Studio Mode externamente.
- [x] Store OBS compartilhado entre painel avançado e switcher principal: seleção de cena, Preview, CUT e TAKE/AUTO remoto.
- [x] Runtime libobs 33.0.1 isolado em processo worker, com protocolo IPC JSON Lines, timeout e encerramento controlado.
- [x] CI de frontend (testes, TypeScript e Vite), Rust (testes e check), testes de encoder/RTMP/bridge e build Tauri/NSIS para Windows.
- [x] Smoke test separado de libobs 33.0.1 no Windows CI: módulos core, D3D11, DirectShow, dois displays nativos e CUT sintético.

## Limites atuais — não considerar concluído

- [ ] O painel e o switcher principal controlam outra instância do OBS por WebSocket; os monitores mostram os nomes das cenas, mas ainda não recebem quadros de vídeo do OBS.
- [ ] Os quadros Preview/Program principais do wMix continuam no compositor Canvas.
- [ ] O worker libobs ainda não cria fontes/cenas nem incorpora HWNDs nativos à janela Tauri.
- [ ] O smoke test de libobs valida o runtime em processo separado de teste; não comprova a integração dos dois displays na interface wMix.
- [ ] A captura física de webcam via DirectShow é opt-in e precisa de validação em uma máquina com câmera real.

## Próximos incrementos

1. Homologar OBS WebSocket real no Windows, incluindo eventos externos de Preview/Program e Studio Mode.
2. Implementar ciclo de vida nativo de fontes/cenas dentro do worker, com ownership e cleanup explícitos.
3. Criar duas superfícies obs_display independentes e incorporá-las em HWNDs filhos da janela Tauri.
4. Ligar CUT/FADE ao estado nativo e validar perda/recuperação de fontes antes de substituir o Canvas.
5. Homologar áudio, sincronização A/V, gravação, streaming, latência, desempenho e instalador em Windows 10/11.

## Regra de estabilidade

- `main` permanece estável e não recebe incrementos experimentais diretamente.
- Todo desenvolvimento de motor, integração OBS/libobs e UI segue em `develop` e deve passar pelos workflows aplicáveis antes de ser promovido.
