// Interface text in Portuguese and English. "auto" follows the Windows language; the settings can force one.

const STRINGS = {
  pt: {
    tabNow: 'Tocando',
    idleTitle: 'Nada tocando',
    idleText: 'Toque algo em qualquer app e aparece aqui.',
    appText: 'Tocando agora, sem informações da faixa',
    unknownTitle: 'Sem título',
    settings: 'Configurações', minimize: 'Minimizar', close: 'Fechar', position: 'Posição na faixa',
    previous: 'Anterior', next: 'Próxima', play: 'Tocar ou pausar',
    queue: 'Fila', history: 'Histórico', closePanel: 'Fechar painel',
    queueEmpty: 'A fila aparece aqui quando o player informa o que vem depois.',
    queueNoInfo: (app) => `${app} não informa a fila para outros programas.`,
    queueSpotify: 'O Spotify não deixa ler a fila de fora. Ela está no próprio player:',
    openSpotifyQueue: 'Abrir a fila no Spotify',
    upNext: 'A seguir', nowPlayingLabel: 'Agora',
    historyEmpty: 'As músicas que tocarem por pelo menos 20 segundos ficam aqui.',
    historyOff: 'O histórico está desligado nas configurações.',
    searchIn: (service) => `Buscar no ${service}`,
    clearHistory: 'Apagar histórico',
    clearHistoryConfirm: 'Apagar tudo? Clique de novo para confirmar.',
    today: 'Hoje', yesterday: 'Ontem',
    // settings
    sectionLook: 'Aparência', sectionPlayback: 'Detecção', sectionApp: 'App',
    language: 'Idioma', languageAuto: 'Igual ao Windows', languagePt: 'Português', languageEn: 'English',
    lightStyle: 'Luz de fundo',
    lightDrift: 'Cores andando', lightOrbit: 'Órbita', lightCover: 'Só a capa', lightOff: 'Desligada',
    lightIntensity: 'Intensidade da luz',
    spectrumStyle: 'Espectro', spectrumBars: 'Barras', spectrumWave: 'Onda', spectrumOff: 'Desligado',
    motion: 'Animações', motionFull: 'Completas', motionReduced: 'Reduzidas',
    alwaysOnTop: 'Sempre por cima das outras janelas',
    serviceSkin: 'Spotify e Apple Music com as cores e a fonte do Lume',
    keepHistory: 'Guardar histórico',
    ignored: 'Apps ignorados',
    ignoredHint: 'O Lume finge que estes apps não existem (nome do programa, como aparece no Gerenciador de Tarefas).',
    ignoreAdd: 'Adicionar', ignorePlaceholder: 'Nome do programa',
    ignoreCurrent: (app) => `Ignorar ${app}`,
    remove: 'Remover',
    version: 'Versão',
    checkUpdate: 'Procurar atualização',
    checking: 'Procurando...',
    upToDate: 'Você já está na versão mais nova.',
    available: (v) => `A versão ${v} está disponível.`,
    install: (v) => `Instalar a ${v}`,
    downloading: 'Baixando e conferindo o pacote...',
    restarting: 'Pronto. O Lume vai fechar e abrir de novo.',
    updateFailed: 'A versão nova não abriu, então o Lume voltou para a anterior.',
    hint: 'Espaço pausa, Ctrl + setas troca de faixa. As abas Spotify e Apple Music abrem os players oficiais com o teu login.',
    errors: {
      'no-repo': 'Esta cópia não sabe de onde atualizar.',
      'no-release': 'Ainda não tem nenhuma versão publicada no GitHub.',
      'http': 'O GitHub não respondeu direito. Tente de novo mais tarde.',
      'offline': 'Sem conexão com o GitHub.',
      'no-zip': 'A versão publicada não tem o pacote do app.',
      'no-sha': 'O GitHub não informou o SHA-256 do pacote, então não instalo.',
      'bad-sha': 'O pacote baixado não confere com o SHA-256. Tente de novo.',
      'bad-zip': 'O pacote baixado está incompleto.',
      'dev': 'Esta é a cópia de desenvolvimento: atualize pelo git e rode o tools\\install.ps1.',
      'up-to-date': 'Você já está na versão mais nova.',
    },
  },
  en: {
    tabNow: 'Now playing',
    idleTitle: 'Nothing playing',
    idleText: 'Play something in any app and it shows up here.',
    appText: 'Playing now, no track details',
    unknownTitle: 'Untitled',
    settings: 'Settings', minimize: 'Minimize', close: 'Close', position: 'Track position',
    previous: 'Previous', next: 'Next', play: 'Play or pause',
    queue: 'Queue', history: 'History', closePanel: 'Close panel',
    queueEmpty: 'The queue shows up here when the player tells what comes next.',
    queueNoInfo: (app) => `${app} does not share its queue with other programs.`,
    queueSpotify: 'Spotify does not let other programs read the queue. It is in the player itself:',
    openSpotifyQueue: 'Open the queue in Spotify',
    upNext: 'Up next', nowPlayingLabel: 'Now',
    historyEmpty: 'Songs that play for at least 20 seconds show up here.',
    historyOff: 'History is turned off in the settings.',
    searchIn: (service) => `Search on ${service}`,
    clearHistory: 'Clear history',
    clearHistoryConfirm: 'Clear everything? Click again to confirm.',
    today: 'Today', yesterday: 'Yesterday',
    sectionLook: 'Look', sectionPlayback: 'Detection', sectionApp: 'App',
    language: 'Language', languageAuto: 'Same as Windows', languagePt: 'Português', languageEn: 'English',
    lightStyle: 'Background light',
    lightDrift: 'Drifting colors', lightOrbit: 'Orbit', lightCover: 'Cover only', lightOff: 'Off',
    lightIntensity: 'Light intensity',
    spectrumStyle: 'Spectrum', spectrumBars: 'Bars', spectrumWave: 'Wave', spectrumOff: 'Off',
    motion: 'Animations', motionFull: 'Full', motionReduced: 'Reduced',
    alwaysOnTop: 'Always on top of other windows',
    serviceSkin: 'Spotify and Apple Music in Lume\'s colors and font',
    keepHistory: 'Keep history',
    ignored: 'Ignored apps',
    ignoredHint: 'Lume acts as if these apps did not exist (program name, as Task Manager shows it).',
    ignoreAdd: 'Add', ignorePlaceholder: 'Program name',
    ignoreCurrent: (app) => `Ignore ${app}`,
    remove: 'Remove',
    version: 'Version',
    checkUpdate: 'Check for updates',
    checking: 'Checking...',
    upToDate: 'You are on the latest version.',
    available: (v) => `Version ${v} is available.`,
    install: (v) => `Install ${v}`,
    downloading: 'Downloading and verifying the package...',
    restarting: 'Done. Lume will close and open again.',
    updateFailed: 'The new version did not start, so Lume went back to the previous one.',
    hint: 'Space pauses, Ctrl + arrows skip tracks. The Spotify and Apple Music tabs open the official players with your login.',
    errors: {
      'no-repo': 'This copy does not know where to update from.',
      'no-release': 'No version has been published on GitHub yet.',
      'http': 'GitHub did not answer properly. Try again later.',
      'offline': 'No connection to GitHub.',
      'no-zip': 'The published version has no app package.',
      'no-sha': 'GitHub did not give the package SHA-256, so it will not be installed.',
      'bad-sha': 'The downloaded package does not match its SHA-256. Try again.',
      'bad-zip': 'The downloaded package is incomplete.',
      'dev': 'This is the development copy: update with git and run tools\\install.ps1.',
      'up-to-date': 'You are on the latest version.',
    },
  },
};

const windowsLanguage = (navigator.language || 'en').toLowerCase().startsWith('pt') ? 'pt' : 'en';

/** The live table; always read through T so a language change shows up everywhere. */
export let T = STRINGS[windowsLanguage];
export let lang = windowsLanguage;

/** "auto", "pt" or "en". Returns true when the language actually changed. */
export function setLanguage(choice) {
  const next = choice === 'pt' || choice === 'en' ? choice : windowsLanguage;
  if (next === lang && T === STRINGS[next]) return false;
  lang = next;
  T = STRINGS[next];
  document.documentElement.lang = next === 'pt' ? 'pt-BR' : 'en';
  applyStaticText();
  return true;
}

/** Fills every element marked with data-i18n (text) or data-i18n-label (tooltip and accessible name). */
export function applyStaticText(root = document) {
  for (const node of root.querySelectorAll('[data-i18n]')) node.textContent = T[node.dataset.i18n];
  for (const node of root.querySelectorAll('[data-i18n-label]')) {
    node.setAttribute('aria-label', T[node.dataset.i18nLabel]);
    node.title = T[node.dataset.i18nLabel];
  }
}

document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
