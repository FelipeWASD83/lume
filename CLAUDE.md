# CLAUDE.md: lume

"Lume": player de música de janela que mostra o que qualquer app toca no PC (capa, título, artista, minutagem,
espectro, controles) com luz ambiente no estilo da do YouTube. Criado em 30/11/2026; o foco é ser bonito e clean.
Repositório **público** (MIT): nada pessoal entra aqui (máquina, telas, caminhos de usuário, outros projetos).

## Como é feito

- **.NET 10 + WPF + WebView2**, no molde do `matiz`: o C# faz o trabalho de sistema e uma página em `ui/` desenha
  tudo. Um processo só, sem porta (host virtual `lume.local`).
- `MediaWatcher.cs`: controles de mídia do Windows (`GlobalSystemMediaTransportControlsSessionManager`, projeção
  WinRT do TFM `net10.0-windows10.0.19041.0`). Escolhe a sessão: a que está na tela enquanto toca, senão a atual
  tocando, senão qualquer uma tocando, senão a última pausada. Sondagem de 250 ms além dos eventos (vários apps não
  disparam evento). Título com caractere invisível (filler Hangul, Braille vazio, zero-width) vira "sem título".
- `AudioEngine.cs`: WASAPI loopback na saída padrão (código vindo do `AudioSpectrum.cs` do `fundo-vivo`), FFT de
  2048, 64 bandas log de 32 Hz a 16 kHz, ~60 por segundo. Na mesma thread lê os medidores por app
  (`IAudioSessionManager2`) para o modo "app sem informações".
- Mensagens para a página: `media`, `art` (capa em data URL, mandada só quando muda, por SHA-1), `audio`, `about`,
  `update`, `update-status`. Da página: `ready`, `cmd`, `window`, `update-check`, `update-install`.
- Janela sem moldura com `WindowChrome`; a borda de 5 px em volta do WebView2 é da janela, para redimensionar
  (o WebView2 é um HWND filho e engoliria o hit-test). Arrastar pela faixa de cima é `app-region: drag` com
  `IsNonClientRegionSupportEnabled`.
- **Abas de biblioteca** (`LibraryViews.cs`, 1.1.0): Spotify e Apple Music são os players web oficiais
  (open.spotify.com e music.apple.com), cada um num WebView2 próprio por cima da página, abaixo da barra de 44 px
  (a página desenha a barra e as abas). Login e cookies ficam no perfil do WebView2 do Lume. Popups de login
  abrem numa janela WPF com WebView2 do mesmo ambiente. O DRM funciona: o WebView2 daqui tem Widevine e PlayReady.
- **Ponte** (`ui/player-bridge.js`, injetado só nas abas): guarda os handlers que o site registra na Media Session
  API, lê metadados e posição e manda `{type:"player"}` ao C#, que só aceita de páginas https dos hosts do
  serviço. Os botões do Lume chamam os mesmos handlers (`window.__lumeBridge.act`). Nada do site é alterado nem
  depende de detalhe interno dele. O `MediaWatcher` prefere a aba que toca; pausada, ela fica na tela se tocou
  depois da última sessão do Windows. O som das abas sai por processos do WebView2 do próprio Lume, que o modo
  "app sem informações" ignora (`ProcessTree`, pai do processo). O WebView2 não se registra nos controles de mídia
  do Windows (conferido), então não aparece duplicado.
- **Ordem das janelas** (1.1.1): a página e cada aba são janelas nativas separadas, e o WPF deixa a ordem de
  empilhamento pela ordem de criação, então a página ficava por cima e a aba aparecia vazia.
  `LibraryViews.BringToFront` sobe a aba visível (SetWindowPos HWND_TOP) toda vez que ela aparece e quando o menu
  fecha. O teste `library-order` do `capture.ps1` confere a ordem real (`WindowProbe`) e salva a janela composta
  em `.test\library-order.window.png`; foto de um WebView2 sozinho não pega esse tipo de erro.
- **Interface em módulos** (1.2.0, `ui/js/`, ES modules sem build): `main.js` (estado, capa, controles,
  mensagens), `light.js` (luz), `spectrum.js`, `panels.js` (gaveta de configurações, histórico e fila),
  `i18n.js` (pt/en; "auto" segue o Windows), `color.js`, `demo.js`. As configurações moram no `config.json`
  (`Settings`, como a página manda); o C# só usa `alwaysOnTop`, `history`, `serviceSkin` e `ignored`.
- **Luz** (`light.js`): dois canvases pequenos esticados pelo navegador, redesenhados a cada quadro: o de fundo
  (capa fraca + manchas de cor que andam ou orbitam a capa) e o brilho atrás da capa. Troca de faixa = giro das
  cores novas em volta da capa (`burst`). 250 fps medidos com tudo ligado.
- **Histórico** (`HistoryStore.cs`): `%APPDATA%\Lume\history.json`, 400 entradas, capa em JPEG de 96 px feita pela
  página. **Fila**: só onde o player informa (o MusicKit do Apple Music); o Spotify não expõe a fila.
- **Apple Music pelo MusicKit:** a ponte lê a instância documentada do MusicKit (`currentPlaybackTime` é relativo à
  faixa atual). O site toca as faixas num elemento de áudio só, cujo relógio continua entre faixas: era isso que
  fazia a minutagem "continuar" na troca. Teste `bridge-musickit` com `tests/fake-musickit`.
- **Apps ignorados e WebView2:** apps feitos com WebView2 aparecem nos controles do Windows como
  `msedgewebview2.exe`. O `MediaWatcher` acha os donos (primeiro processo-pai que não é WebView2) e usa os
  medidores de áudio para saber qual está com som; sem som de app não ignorado, uma sessão WebView2 é do app
  ignorado que estiver rodando (o Fundo Vivo).
- **Visual das abas** (`ui/skins/*.css`): só cores de fundo, fonte (Figtree embutida em data URL) e barras de
  rolagem; nada escondido. Se um site mudar, o pior caso é voltar ao visual dele.
- Se o processo do navegador do WebView2 morrer, a janela troca o WebView2 por um novo (até 5 vezes); morte do
  renderer só recarrega a página.

## Rodar, testar, instalar

- `tools\install.ps1` instala em `%LOCALAPPDATA%\Programs\Lume` com atalho no Menu Iniciar. **Rodar num terminal
  normal do Windows** (`run_in_terminal`): o shell do app do Claude enxerga um AppData virtual e a instalação some.
- `tools\capture.ps1 [-Only <nome>]`: compila em Debug e tira prints da janela real fora da tela (sem foco), com
  o fps medido pela página, em `.test\` (fora do git). Estados: `demo-portrait`, `demo-wide-video` (tela bem
  larga), `demo-tall` (tela em pé), `demo-landscape`, `demo-app`, `demo-idle` e `live` (o que está tocando de
  verdade; o relatório lista as sessões que o Windows vê) e `bridge` (um player de mentira, `tests/fake-player`,
  servido como open.spotify.com só nesse modo, e o botão "próxima" do Lume; tem que terminar na segunda faixa),
  `bridge-pause`, `bridge-musickit`, `library-order` e os painéis (`demo-settings`, `demo-history`, `demo-queue`,
  `demo-change` no meio da troca de faixa). O modo de captura lê as configurações do perfil de teste
  (`LUME_HOME\roaming\config.json`), então dá para testar idioma e estilos gravando lá.
- `Lume.exe --capture <png> --size LxA [--demo [1|wide|app|idle]] [--wait s]`: o modo que o script usa. Para as
  abas: `--library spotify|apple [--library-url URL] [--fake-library pasta] [--act toggle|next|prev|seek:s]`; a aba
  sai em `<png>.library.png` e as abas ficam mudas nesse modo.
  `LUME_HOME` muda as pastas de dados (o script aponta para `.test\home`). **O `LUME_HOME` não pode ficar dentro
  do AppData quando quem roda é o shell do Claude**: o WebView2 cai com 0x800700AA por causa da virtualização.
- Prévia no navegador: entrada `lume` do `launch.json` (porta 4364), roda em modo demonstração. As transições
  ficam travadas no painel do navegador quando ele está escondido; para conferir visual, usar o `capture.ps1`.
- **Quedas do motor do WebView2 nos testes:** os dumps do Crashpad (`.test\home\local\webview\EBWebView\Crashpad\reports`)
  dizem qual módulo quebrou. Overlay de fps que se injeta em todo processo (o RivaTuner, por exemplo) pode derrubar
  o `msedgewebview2.exe`; nos testes isso aparece às vezes com a janela fora da tela, e o teste que cair por isso é
  só rodar de novo.
  No uso normal a janela troca o motor morto por um novo e reabre a aba.
- fps medido em 30/11/2026: mediana igual à taxa do monitor de teste em todos os estados, inclusive na tela larga.

## Decisões

- Direção visual "sala escura": fundo #0b0b0d, a capa é a única fonte de cor (a luz, o espectro e a cor da barra
  saem dela). Escuro aqui não é reflexo: a luz ambiente só existe sobre fundo escuro. Fonte Figtree (variável,
  embutida em `ui/fonts`), sem serifa. Referência: a página do MacBook Pro da Apple (objeto aceso no escuro,
  controles numa cápsula só).
- Biblioteca (30/11/2026, pesquisa em `docs/pesquisa-biblioteca-spotify-e-apple-music.md`): a API do Spotify
  exige Premium do dono do app desde fev/2026 e o Lume tem que funcionar na conta grátis, então ficou de fora; o app Apple Music do Windows abre links
  `music://` mas **não toca** (testado); o arquivo local da biblioteca dá para ler, mas não serve para tocar.
  Por isso as abas são os players oficiais embutidos: robusto e funciona no Spotify grátis.
- Controles de mídia sem sessão são limite do Windows, não do app: jogo e chamada aparecem só com nome, ícone e
  espectro.
- Ficou de fora de propósito (entra só se for pedido): mini player, letra, volume, bandeja e abrir com o Windows.
- **Reescrever em Rust não compensou** (medido em 01/12/2026): o Lume.exe ocupa ~130 MB e o WebView2 de 270 a
  770 MB (com uma aba aberta). Rust só tiraria parte dos ~130 MB; o WebView2 continua, porque o Spotify e o Apple
  Music só existem como site.

## Versão

`version.json`, `<Version>` do `Lume.csproj` e o topo do `CHANGELOG.md` andam juntos. Publicar release é feito
à mão (`tools\publish-release.ps1`).

**Desktop Glow** (setup 1.6.0 em diante): o `desktop-glow` pega o Lume pelo `tools\publish-release.ps1 -BuildOnly
<pasta>`, que só gera o `lume-<versão>.zip` (o mesmo da release), compilado do último commit, sem falar com o GitHub.
O setup descompacta em `%LOCALAPPDATA%\Programs\Lume` com o atalho `Lume.lnk` (ícone `icon.ico`), fecha o Lume pela
janela (instância única `Local\Lume.Single`) e grava só `Settings.language` no `config.json`. Mudar a pasta, o nome
do atalho, o `icon.ico` ou o `tools\update.ps1` dentro do pacote quebra o setup ou o atualizador depois dele.
