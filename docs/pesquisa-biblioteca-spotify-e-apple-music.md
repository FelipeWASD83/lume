# Pesquisa: biblioteca do Spotify e do Apple Music dentro do Lume
Data: 2026-11-30 · Projeto: lume

## Pergunta

Como o Lume pode mostrar a biblioteca do Spotify e do Apple Music e tocar qualquer música ou playlist de lá, num PC
com o Spotify desktop e o app Apple Music da Microsoft Store (sem iTunes).

## Recomendação

**Spotify:** Web API oficial, com login PKCE pelo navegador e o Spotify desktop tocando (Spotify Connect). É o caminho
estável e suportado. Exige duas coisas que só a pessoa faz: **Premium** na conta e criar um "app" de desenvolvedor no
site do Spotify (5 minutos, gratuito) para ter um Client ID.

**Apple Music:** não existe caminho oficial gratuito. O que funciona sem pagar é ler a biblioteca do arquivo local do
app (testado aqui: deu certo) e pedir ao app do Windows para abrir o item; se o app só abre e não toca, o próximo
passo é o player web da Apple dentro do Lume (o WebView2 daqui tem o DRM que ele usa). O oficial é o MusicKit, que
exige o Apple Developer Program (US$ 99 por ano).

## Decisão tomada (30/11/2026)

A Web API do Spotify só serve a quem tem Premium (o dono do app precisa ser Premium), e o Lume tem que funcionar
na conta grátis. O teste do link no app Apple Music
mostrou que ele **abre mas não toca** (nenhuma sessão de mídia apareceu). A escolha, delegada, foi embutir os
players web oficiais dos dois no Lume, com uma ponte pela Media Session API: funciona no Spotify grátis, toca
qualquer coisa e não depende de detalhe interno dos sites. Testado com um player de mentira servido no lugar do
site: o Lume leu título, posição e estado, e próxima, pausar e pular no tempo funcionaram.

## Candidatos avaliados

### Spotify Web API (recomendado)
- Login: Authorization Code com PKCE (sem segredo no app). O endereço de retorno tem que ser `http://127.0.0.1:PORTA`
  (desde 27/11/2025 `localhost` não vale mais).
- Desde 11/02/2026, app novo em modo de desenvolvimento: **o dono precisa ter Premium**, no máximo 5 usuários,
  sumiram as buscas em lote, "Browse" e vários dados de artista. As faixas de uma playlist (`/playlists/{id}/items`)
  só vêm se a playlist for **da pessoa ou colaborativa**; playlists seguidas aparecem na lista e tocam inteiras, mas
  não dá para listar as faixas delas.
- Tocar (`PUT /me/player/play`) exige Premium e um aparelho ativo: o Spotify desktop serve.
- Cota de julho/2026: contada por conta de desenvolvedor; estourar devolve 429 `QUOTA_EXCEEDED`. Uso de uma pessoa
  só fica longe disso.

### Spotify Web Playback SDK (alternativa, não escolhida agora)
Faria o próprio Lume virar um aparelho do Spotify (toca dentro dele, sem o app aberto). Usa Widevine, que o WebView2
daqui oferece (testado). Também exige Premium. Fica para depois: controlar o Spotify desktop é mais simples e o Lume
já mostra o que ele toca.

### Apple Music: arquivo local + app do Windows (grátis, primeira tentativa)
- `Music\Apple Music\Apple Music Library.musiclibrary\Library.musicdb`: cabeçalho `hfma`, parte inicial cifrada em
  AES-128 ECB com uma chave que circula em projetos de engenharia reversa, e o resto em zlib. **Testado aqui:** abriu
  e lista faixas, álbuns e playlists. É formato não documentado: pode mudar numa atualização do app.
- O app do Windows registra `music://`, `musics://` e `itms://` (conferido no registro). **Não achei fonte** dizendo
  se um link de música faz o app tocar sozinho ou só abrir a página. Precisa de teste com o app aberto.

### Apple Music: player web dentro do Lume
O site music.apple.com roda o MusicKit da própria Apple. Dentro de um WebView2 escondido no Lume, com login feito
pela pessoa, daria para tocar qualquer coisa do catálogo e da biblioteca. **Contras:** depende de detalhe interno do
site (pode quebrar sem aviso) e usa o token do site da Apple fora do uso previsto. O DRM funciona aqui (Widevine e
PlayReady disponíveis no WebView2, testado).

### Apple Music: MusicKit oficial
Developer token assinado com chave do Apple Developer Program (US$ 99/ano) e login da pessoa para o Music User Token.
Há relatos recentes nos fóruns da Apple de `authorize()` falhando na web sem motivo documentado. Só vale se ele
quiser pagar.

## O que eu testei

- Máquina de teste com o Spotify desktop e o app Apple Music da Microsoft Store, sem iTunes.
- Registro: `music`, `musics` e `itms` existem em `HKEY_CLASSES_ROOT`.
- `Library.musicdb`: decifrado e descompactado, com os blocos de faixa (`itma`), de álbum (`iama`) e as listas de
  playlist legíveis. Nada foi alterado no arquivo.
- DRM no WebView2 do Lume (`requestMediaKeySystemAccess`): Widevine sim, PlayReady sim, FairPlay não.
- Não testei login nem chamadas no Spotify (falta o Client ID) nem link tocando no app Apple Music (abriria o app e
  tocaria som na máquina).

## Riscos e o que pode dar errado

- Spotify pode endurecer o modo de desenvolvimento de novo (já fez em fevereiro e julho de 2026).
- O formato do `Library.musicdb` não é documentado; uma atualização do Apple Music pode quebrar a leitura. O Lume
  precisa falhar com aviso, nunca travar.
- O player web da Apple pode mudar a qualquer momento.

## Confirmado / inferência / incerto

Confirmado: regras do Spotify (blog e guia de migração oficiais), loopback no lugar de localhost, DRM do WebView2,
leitura do `Library.musicdb`, protocolos registrados.
Inferência: o Spotify desktop serve como aparelho para `/me/player/play` (é o uso normal do Connect).
Incerto: se o app Apple Music do Windows toca a partir de um link; se a busca do Spotify mudou de limite em 2026.

## Fontes

- Spotify, mudanças de fevereiro/2026: https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide
- Spotify, changelog de fevereiro/2026: https://developer.spotify.com/documentation/web-api/references/changes/february-2026
- Spotify, cota de julho/2026: https://developer.spotify.com/blog/2026-07-23-web-api-quota-updates
- Spotify, endereço de retorno: https://developer.spotify.com/documentation/web-api/concepts/redirect_uri
- Spotify, PKCE: https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow
- TechCrunch sobre Premium e 5 usuários: https://techcrunch.com/2026/02/06/spotify-changes-developer-mode-api-to-require-premium-accounts-limits-test-users/
- MusicKit na web (developer token do programa pago): https://js-cdn.music.apple.com/musickit/v1/index.html
- Fórum da Apple, `authorize()` falhando: https://developer.apple.com/forums/thread/837028
- Comunidade da Apple, links abrindo no navegador no Windows: https://discussions-kr-prz.apple.com/en/thread/255578039
