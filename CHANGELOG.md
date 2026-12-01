# Changelog

## 1.2.0 (01/12/2026)

### Novo

- Luz de fundo com movimento: cores da capa andando pela janela, ou girando em volta da capa (órbita), além do
  estilo de antes (só a capa). Na troca de faixa, as cores novas giram em volta da capa e assentam.
- Animação de troca de faixa: a capa nova entra deslizando do lado do botão apertado, o título e o artista trocam
  com um fade, e a cor de tudo (espectro, barra, luz) passa para a da música nova.
- Histórico das músicas que tocaram (pelo menos 20 segundos), separado por dia, com botão para buscar a música
  no Spotify ou no Apple Music.
- Fila: mostra o que vem depois no Apple Music e deixa pular para qualquer faixa dela. O Spotify não deixa ler a
  fila de fora; o painel leva para a fila dele.
- Configurações: estilo e intensidade da luz, espectro em barras, onda ou desligado, animações completas ou
  reduzidas, idioma (igual ao Windows, português ou inglês), sempre por cima das outras janelas, guardar
  histórico e apps ignorados.
- Apps ignorados: o Lume finge que eles não existem. Já vem com o Fundo Vivo e os wallpapers animados mais comuns,
  e tem um botão para ignorar o que está tocando agora.
- Spotify e Apple Music com o fundo, a fonte e as barras de rolagem do Lume (dá para desligar nas configurações).

### Corrigido

- No Apple Music, ao passar para a próxima música, a minutagem continuava contando em vez de voltar para o começo.
- Apps feitos com WebView2 (como o Fundo Vivo) apareciam como "Microsoft Edge WebView2"; agora aparecem com o nome
  do app, quando dá para saber qual é.

### Mudou

- O botão de três pontos virou a engrenagem das configurações, e a versão e a atualização foram para lá.

## 1.1.1 (01/12/2026)

### Corrigido

- As abas Spotify e Apple Music abriam vazias: o site carregava, mas ficava escondido atrás da tela do Lume.

## 1.1.0 (30/11/2026)

### Novo

- Abas Spotify e Apple Music na barra de cima: abrem os players oficiais dos dois dentro do Lume, com o teu login,
  para navegar na biblioteca e tocar qualquer música ou playlist. Funciona com o Spotify grátis.
- O que toca nessas abas aparece na tela Tocando com capa, tempo, espectro e luz, e os botões do Lume (tocar,
  pausar, anterior, próxima e pular na barra) comandam a aba.
- Telas de login que os sites abrem (Apple ID e afins) abrem numa janelinha própria.

### Mudou

- O nome do app que está tocando saiu da barra de cima e foi para baixo do artista.

## 1.0.0 (30/11/2026)

### Novo

- Primeira versão. Mostra o que qualquer app está tocando no PC: capa, título, artista e minutagem, lidos dos
  controles de mídia do Windows.
- Luz ambiente no estilo da do YouTube: a capa, desfocada, vaza em volta dela e tinge a janela, troca devagar a
  cada música e respira com o grave.
- Espectro do som de tudo que toca, nas cores tiradas da capa.
- Tocar, pausar, anterior, próxima e pular pela barra de tempo, mandando o comando para o app que está tocando.
- App que faz som sem publicar nos controles de mídia (jogo, chamada) aparece com nome e ícone.
- Capa feita na hora, com as cores do título, para faixa que vem sem capa.
- Janela sem moldura, de cantos arredondados, que lembra posição e tamanho e se reorganiza larga ou alta.
- Procurar e instalar atualização pelo menu, pelas releases do GitHub, com volta automática se a nova não abrir.
- Texto em português e em inglês, conforme o idioma do Windows.
