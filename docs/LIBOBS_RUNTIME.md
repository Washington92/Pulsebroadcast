# wMix + libobs — runtime isolado

## Arquitetura deste incremento

A interface React continua no processo desktop Tauri. Ao solicitar Inicializar, o backend inicia uma segunda instância do próprio executável wMix em modo --wmix-engine-sidecar. Essa instância não abre janela: lê comandos JSON Lines pelo stdin, responde pelo stdout e hospeda o ciclo de vida da libobs.

O processo principal mantém o canal IPC, aplica timeout de 30 segundos às respostas e encerra o worker de forma ordenada ao fechar o aplicativo. Se o canal falhar ou exceder o timeout, o worker é terminado e removido do estado do aplicativo. libobs_status não inicia o worker desnecessariamente.

## Protocolo IPC atual

Cada linha é um objeto JSON com um comando:

    {"command":"start","path":"C:\\Program Files\\obs-studio\\bin\\64bit\\obs.dll"}
    {"command":"status"}
    {"command":"stop"}
    {"command":"shutdown"}

Cada resposta contém ok e, em caso de sucesso, o objeto status; erros retornam error. O protocolo é privado entre os dois processos e não expõe uma porta TCP.

## Estado funcional

O worker ainda executa somente o ciclo de vida experimental da libobs:

- Carrega uma instalação confiável pelo caminho absoluto de obs.dll.
- Verifica a versão de vídeo validada (OBS 33.0.1).
- Inicializa libobs e configura D3D11 em 1280×720 a 30 FPS no Windows.
- Mantém a DLL carregada até o comando de encerramento ou saída do worker.

Isso ainda não é um pipeline de produção. Não cria cenas ou fontes, não recebe webcam, não cria obs_display, não incorpora HWND e não executa CUT/FADE nativo. O Preview/Program da interface continua usando Canvas; o painel informa essa limitação explicitamente.

## Validação no Windows

O workflow wMix develop validation executa cargo test e cargo check; o workflow Windows desktop build compila e empacota o mesmo executável que será reutilizado no modo worker.

Validação manual futura:

1. Instalar o OBS Studio 33.0.1 x64 de uma origem confiável.
2. Abrir o wMix desktop e informar o caminho absoluto para obs.dll.
3. Inicializar e confirmar a versão/estado no painel.
4. Consultar o estado várias vezes, encerrar e inicializar novamente.
5. Fechar o wMix com libobs ativa e verificar que o processo worker também termina.
6. Testar caminho inválido, DLL incompatível, dependência ausente e encerramento inesperado do worker.

Carregar uma DLL executa código nativo com as permissões do aplicativo. Utilize somente binários confiáveis e compatíveis. A integração de vídeo está validada apenas para OBS 33.0.1 x64.

## Próximo marco obrigatório

- Criar cenas/inputs e gerenciar ownership/referências nativas dentro do worker.
- Expor duas superfícies de renderização independentes para Preview e Program.
- Incorporar os displays aos HWND da janela Tauri sem transportar quadros em base64 pelo IPC.
- Conectar CUT/FADE ao estado real das fontes libobs.
- Migrar áudio, gravação e streaming por etapas.
- Testar Windows 10/11 com GPU e dispositivos físicos e revisar empacotamento/licenças dos componentes OBS.

A branch main permanece estável e não recebe este incremento.
