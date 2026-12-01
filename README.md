# Lume

Player de música para o Windows que mostra **o que qualquer app está tocando no PC**: capa, título, artista,
minutagem, um espectro do som e uma luz ambiente no estilo da do YouTube, que sai da capa, tinge a janela e respira
com o grave.

## Como usar

Abrir pelo atalho **Lume** no Menu Iniciar. Não precisa configurar nada: toque algo no Spotify, no navegador
(YouTube, SoundCloud, qualquer site), no Media Player ou em outro player e ele aparece sozinho.

- **Botões**: anterior, tocar/pausar e próxima mandam o comando para o app que está tocando.
- **Barra de tempo**: clicar ou arrastar pula para aquele ponto (quando o app deixa).
- **Teclado**: espaço pausa, Ctrl + seta troca de faixa, e com a barra de tempo selecionada as setas andam 5 s.
- **Janela**: arrasta pela faixa de cima, redimensiona pelas bordas, duplo clique na faixa de cima maximiza. Larga
  e baixa, a capa vai para a esquerda; maximizado numa tela bem larga, fica tudo grande junto.
- **Abas Spotify e Apple Music**: abrem os players oficiais dos dois dentro do Lume. Na primeira vez você entra
  com a tua conta (o login fica guardado no Lume); depois é navegar na biblioteca e tocar. O que tocar ali aparece
  na aba **Tocando**, com a luz, e os botões do Lume comandam o player da aba. O Spotify funciona na conta grátis
  (com os anúncios do próprio Spotify); o Apple Music precisa de assinatura, como no site.
- **Histórico e fila**: os botões dos lados dos controles. O histórico guarda o que tocou por pelo menos 20 s, e
  cada música tem atalho para buscar no Spotify ou no Apple Music. A fila mostra o que vem depois no Apple Music
  (o Spotify não deixa ler a fila de fora).
- **Configurações (a engrenagem)**: luz de fundo (cores andando, órbita, só a capa ou desligada) e a intensidade
  dela, espectro (barras, onda ou desligado), animações, idioma, sempre por cima, histórico, o visual das abas e
  os apps ignorados. Também tem a versão e o botão de procurar atualização, que baixa a versão nova das releases
  do GitHub, confere o SHA-256 e reinicia; se a nova não abrir, volta sozinho para a anterior.
- **Apps ignorados**: o que estiver na lista não aparece no Lume (wallpapers animados, por exemplo). Já vem com o
  Fundo Vivo, o Wallpaper Engine e o Lively.

O texto da janela sai em português ou em inglês, conforme o idioma do Windows.

## O que ele consegue ver

Título, capa, posição e botões vêm dos **controles de mídia do Windows** (a mesma lista que aparece no painel de
volume). Quase todo player e todo navegador publica ali. Quando um app faz som **sem** publicar nada (um jogo, uma
chamada), o Lume ainda mostra qual app é, com o ícone dele, e o espectro, mas sem capa nem minutagem: essa
informação simplesmente não existe fora dos controles de mídia.

O espectro ouve a saída de som padrão inteira (WASAPI loopback), então reage a tudo que toca, e troca de saída
sozinho quando você muda o dispositivo de som.

## Instalar e atualizar pelo código

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\install.ps1
```

Compila, instala em `%LOCALAPPDATA%\Programs\Lume`, cria o atalho e abre (`-NoStart` para não abrir). Pode rodar de
novo a qualquer hora. Precisa do .NET 10 e do WebView2 (já vem no Windows 11).

## Para quem mexe no código

- `src/Lume/`: o app em C# (.NET 10, WPF). `MediaWatcher.cs` lê os controles de mídia, `AudioEngine.cs` captura o
  som e calcula o espectro, `MainWindow.cs` é a janela, `Updater.cs` e `tools/update.ps1` atualizam.
- `ui/`: a interface (HTML, CSS e JS) que a janela mostra. Aberta direto no navegador (entrada `lume` do
  `launch.json`, porta 4364) ela roda em modo demonstração, com dados de mentira.
- `tools/capture.ps1`: tira prints da janela de verdade (fora da tela, sem roubar o foco) em vários tamanhos e
  estados, com o fps medido, em `.test/`.
- `tools/publish-release.ps1`: publica a versão atual como release no GitHub.

Licença: MIT (`LICENSE`). A fonte Figtree segue a SIL Open Font License (`ui/fonts/OFL.txt`).
