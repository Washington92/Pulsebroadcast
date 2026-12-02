# OBS Studio — integração WebSocket v5

## Estado implementado

O wMix possui um cliente OBS WebSocket v5 e um store compartilhado em `src/integrations/obs/`. O painel em **Controles avançados → Motor e conexões** e o switcher principal usam a mesma conexão; não existem duas sessões independentes.

O painel permite:

- Conectar explicitamente ao servidor OBS WebSocket v5 (padrão local `ws://127.0.0.1:4455`).
- Autenticar por challenge-response SHA-256 quando o OBS exigir senha.
- Consultar a lista de cenas, Studio Mode, Preview e Program.
- Ativar/desativar Studio Mode.
- Preparar uma cena no Preview do OBS.
- Executar CUT direto para Program com `SetCurrentProgramScene`.
- Executar TAKE usando a transição atualmente selecionada no OBS Studio.
- Alimentar o switcher principal com a lista e os nomes atuais de Preview/Program do OBS.
- Enviar CUT e TAKE/AUTO do switcher principal para a mesma sessão OBS.
- Ignorar respostas antigas de refresh quando eventos mais recentes de Preview, Program ou Studio Mode já chegaram.
- Atualizar os nomes de Preview e Program quando o OBS envia eventos de mudança.
- Acompanhar alterações externas de Studio Mode; ao reativá-lo, consultar novamente a cena atual de Preview e ignorar respostas atrasadas se uma mudança mais recente já chegou.

A senha é mantida somente em memória durante a tentativa de conexão; não é persistida nem registrada em logs.

## Preparação

1. Instale OBS Studio 28 ou superior.
2. Em **Ferramentas → Configurações do servidor WebSocket**, habilite o servidor.
3. Configure uma senha forte no OBS e mantenha a porta 4455 restrita à rede local.
4. No wMix, abra **Controles avançados → Motor e conexões → OBS Studio**.
5. Informe o endereço e a senha e conecte.

Para preparar Preview e usar TAKE, o **Studio Mode** do OBS precisa estar ativo. No switcher principal, selecionar uma cena prepara o Preview; **CUT** envia `SetCurrentProgramScene` e altera Program diretamente; **TAKE/AUTO** prepara a cena e chama `TriggerStudioModeTransition`, respeitando a transição selecionada no próprio OBS. O T-Bar manual fica desabilitado nesse modo.

O destino dos comandos é resolvido pelo estado confirmado do OBS: com Studio Mode ativo, CUT/TAKE só podem usar a cena informada em `obsPreview`; a seleção local do wMix nunca é usada como fallback. Com Studio Mode desligado, o operador precisa selecionar explicitamente uma cena na grade; essa seleção remota é armazenada separadamente do Preview local, recebe o marcador CUT e habilita o envio direto ao Program. TAKE permanece desabilitado. Os botões CUT/TAKE ficam bloqueados enquanto o store compartilhado executa uma operação. No modo OBS remoto, o duplo clique na grade não dispara um segundo comando: selecione a cena e use CUT/TAKE no console central. Isso evita a corrida entre preparar Preview e cortar diretamente para Program.

## Limites importantes

- O painel e o switcher principal controlam o OBS remotamente; não recebem nem incorporam quadros de vídeo do OBS nos monitores Preview/Program do wMix. Os monitores mostram os nomes das cenas e um estado visual explícito **OBS REMOTO**, não uma imagem de vídeo simulada.
- Os monitores e o compositor local do wMix continuam independentes.
- O controle remoto não transforma o OBS em um segundo motor interno do wMix nem cria duas saídas de vídeo independentes.
- Não há reconexão automática; após perda da conexão, conecte novamente.
- A gravação, a transmissão e o estado de saída do OBS ainda não são sincronizados; os controles correspondentes ficam desabilitados no modo remoto.
- A conexão WebSocket real com uma instalação OBS e o uso de CUT/TAKE em hardware ainda exigem homologação manual em Windows 10/11.
- A integração libobs nativa continua experimental; o smoke test isolado não equivale à incorporação de HWND no Tauri.

## Segurança

- Nunca publique senha WebSocket nem stream key.
- Não exponha a porta 4455 diretamente à internet.
- Prefira `127.0.0.1` quando OBS e wMix estiverem na mesma máquina.
- Em aplicações web HTTPS, o navegador pode bloquear `ws://` por conteúdo misto; valide a conexão no desktop Tauri.

## Testes

`tests/obs.test.mjs` cobre handshake, autenticação/validação de URL, consulta de cenas, comandos Preview/Program/TAKE, eventos externos, descarte de respostas atrasadas, store compartilhado e roteamento do switcher principal com WebSocket simulado. Esses testes validam o protocolo e o roteamento do cliente, não uma sessão com OBS Studio real.
