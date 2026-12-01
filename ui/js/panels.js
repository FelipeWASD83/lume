// The side sheet: settings, history and queue. One sheet, three contents; opening one replaces the other.

import { T, lang } from './i18n.js';

export const DEFAULT_SETTINGS = {
  language: 'auto',
  lightStyle: 'drift',
  lightIntensity: 1,
  spectrum: 'bars',
  motion: 'full',
  alwaysOnTop: false,
  history: true,
  serviceSkin: true,
  ignored: ['FundoVivo', 'wallpaper32', 'wallpaper64', 'Lively'],
};

const SERVICES = { spotify: 'Spotify', apple: 'Apple Music' };

const ICONS = {
  search: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5"/><path d="M12.5 12.5l4 4"/></svg>',
  x: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>',
};

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
}

export function createPanels({ post, getMedia, getSettings, setSettings, openIn, onOpenChange }) {
  const sheet = document.getElementById('sheet');
  const titleEl = document.getElementById('sheet-title');
  const bodyEl = document.getElementById('sheet-body');
  let current = null;
  let history = [];
  let version = '';
  let pendingVersion = null;
  let updateText = '';
  let clearArmed = false;
  let lastQueueSig = '';

  document.getElementById('sheet-close').addEventListener('click', () => close());
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) close(); });

  function open(name) {
    if (current === name) { close(); return; }
    current = name;
    clearArmed = false;
    render();
    sheet.classList.add('is-open');
    sheet.setAttribute('aria-hidden', 'false');
    for (const b of document.querySelectorAll('[data-panel]')) b.classList.toggle('is-active', b.dataset.panel === name);
    if (name === 'history') post({ type: 'history-get' });
    onOpenChange(true);
  }

  function close() {
    if (!current) return;
    current = null;
    sheet.classList.remove('is-open');
    sheet.setAttribute('aria-hidden', 'true');
    for (const b of document.querySelectorAll('[data-panel]')) b.classList.remove('is-active');
    onOpenChange(false);
  }

  function render() {
    if (!current) return;
    titleEl.textContent = current === 'settings' ? T.settings : current === 'history' ? T.history : T.queue;
    bodyEl.replaceChildren(...(current === 'settings' ? settingsView() : current === 'history' ? historyView() : queueView()));
  }

  // ------------------------------------------------------------ settings

  function choice(key, options) {
    const s = getSettings();
    return h('div', { class: 'segmented', role: 'radiogroup' },
      options.map(([value, label]) => h('button', {
        class: 'segment' + (s[key] === value ? ' is-active' : ''), role: 'radio', 'aria-checked': String(s[key] === value),
        onclick: () => setSettings({ [key]: value }),
      }, label)));
  }

  function toggle(key, label) {
    const s = getSettings();
    return h('label', { class: 'switch-row' },
      h('span', {}, label),
      h('input', { type: 'checkbox', class: 'switch', checked: s[key], onchange: (e) => setSettings({ [key]: e.target.checked }) }));
  }

  function field(label, control) {
    return h('div', { class: 'field' }, h('div', { class: 'field-label' }, label), control);
  }

  function settingsView() {
    const s = getSettings();
    const media = getMedia();
    const intensity = h('input', {
      type: 'range', min: '0', max: '1.6', step: '0.05', value: String(s.lightIntensity), class: 'range',
      oninput: (e) => setSettings({ lightIntensity: Number(e.target.value) }, { quiet: true }),
      onchange: (e) => setSettings({ lightIntensity: Number(e.target.value) }),
    });
    const input = h('input', { class: 'text-input', placeholder: T.ignorePlaceholder, maxlength: '80' });
    const addIgnored = (name) => {
      name = (name || '').trim().replace(/\.exe$/i, '');
      if (!name || s.ignored.some((x) => x.toLowerCase() === name.toLowerCase())) return;
      setSettings({ ignored: [...s.ignored, name] });
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') addIgnored(input.value); });
    // a library tab is Lume's own player: nothing to ignore there
    const currentKey = media && media.kind !== 'idle' && !media.embedded && media.app && (media.app.process || media.app.name);

    const update = h('button', { class: 'button' + (pendingVersion ? ' is-primary' : ''), onclick: onUpdateClick },
      pendingVersion ? T.install(pendingVersion) : T.checkUpdate);
    const status = h('p', { class: 'status', role: 'status' }, updateText);

    return [
      h('section', { class: 'group' },
        h('h3', {}, T.sectionLook),
        field(T.lightStyle, choice('lightStyle', [['drift', T.lightDrift], ['orbit', T.lightOrbit], ['cover', T.lightCover], ['off', T.lightOff]])),
        field(T.lightIntensity, intensity),
        field(T.spectrumStyle, choice('spectrum', [['bars', T.spectrumBars], ['wave', T.spectrumWave], ['off', T.spectrumOff]])),
        field(T.motion, choice('motion', [['full', T.motionFull], ['reduced', T.motionReduced]])),
        field(T.language, choice('language', [['auto', T.languageAuto], ['pt', T.languagePt], ['en', T.languageEn]]))),
      h('section', { class: 'group' },
        h('h3', {}, T.sectionPlayback),
        h('div', { class: 'field-label' }, T.ignored),
        h('p', { class: 'hint' }, T.ignoredHint),
        h('ul', { class: 'chips' }, s.ignored.map((name) => h('li', { class: 'chip' }, name,
          h('button', { class: 'chip-x', 'aria-label': `${T.remove} ${name}`, title: T.remove, html: ICONS.x,
            onclick: () => setSettings({ ignored: s.ignored.filter((x) => x !== name) }) })))),
        h('div', { class: 'inline' }, input, h('button', { class: 'button', onclick: () => addIgnored(input.value) }, T.ignoreAdd)),
        currentKey ? h('button', { class: 'button is-quiet', onclick: () => addIgnored(media.app.process || media.app.name) }, T.ignoreCurrent(media.app.name)) : null),
      h('section', { class: 'group' },
        h('h3', {}, T.sectionApp),
        toggle('alwaysOnTop', T.alwaysOnTop),
        toggle('serviceSkin', T.serviceSkin),
        toggle('history', T.keepHistory),
        h('p', { class: 'hint' }, T.hint),
        h('div', { class: 'about' }, h('span', {}, `Lume ${version}`)),
        update, status),
    ];
  }

  function onUpdateClick() {
    if (pendingVersion) {
      updateText = T.downloading;
      post({ type: 'update-install' });
    } else {
      updateText = T.checking;
      post({ type: 'update-check' });
    }
    render();
  }

  // ------------------------------------------------------------ history

  function dayLabel(ms) {
    const d = new Date(ms), today = new Date();
    const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((start(today) - start(d)) / 86400000);
    if (diff === 0) return T.today;
    if (diff === 1) return T.yesterday;
    return new Intl.DateTimeFormat(lang === 'pt' ? 'pt-BR' : 'en', { day: 'numeric', month: 'long' }).format(d);
  }

  function historyView() {
    if (!getSettings().history) return [h('p', { class: 'empty' }, T.historyOff)];
    if (!history.length) return [h('p', { class: 'empty' }, T.historyEmpty)];
    const time = new Intl.DateTimeFormat(lang === 'pt' ? 'pt-BR' : 'en', { hour: '2-digit', minute: '2-digit' });
    const out = [];
    let lastDay = '';
    for (const item of history) {
      const day = dayLabel(item.at);
      if (day !== lastDay) { out.push(h('h4', { class: 'day' }, day)); lastDay = day; }
      const query = [item.title, item.artist].filter(Boolean).join(' ');
      out.push(h('div', { class: 'row' },
        item.cover ? h('img', { class: 'row-art', src: item.cover, alt: '' }) : h('div', { class: 'row-art is-blank' }),
        h('div', { class: 'row-text' },
          h('div', { class: 'row-title' }, item.title || T.unknownTitle),
          h('div', { class: 'row-sub' }, [item.artist, item.app].filter(Boolean).join(' · '))),
        h('span', { class: 'row-time' }, time.format(new Date(item.at))),
        h('div', { class: 'row-actions' },
          Object.entries(SERVICES).map(([id, name]) => h('button', {
            class: 'mini', title: T.searchIn(name), 'aria-label': T.searchIn(name),
            onclick: () => openIn(id, query),
          }, h('span', { class: 'mini-icon', html: ICONS.search }), name)))));
    }
    const clear = h('button', { class: 'button is-quiet is-danger', onclick: () => {
      if (!clearArmed) { clearArmed = true; clear.textContent = T.clearHistoryConfirm; return; }
      history = [];
      post({ type: 'history-clear' });
      render();
    } }, T.clearHistory);
    out.push(h('div', { class: 'footer' }, clear));
    return out;
  }

  // ------------------------------------------------------------ queue

  function queueView() {
    const media = getMedia();
    if (media.queue && media.queue.length) {
      const out = [];
      const currentIndex = media.queue.findIndex((q) => q.current);
      media.queue.forEach((item, i) => {
        if (i === currentIndex) out.push(h('h4', { class: 'day' }, T.nowPlayingLabel));
        else if (i === currentIndex + 1 || (currentIndex < 0 && i === 0)) out.push(h('h4', { class: 'day' }, T.upNext));
        if (i < currentIndex) return;
        out.push(h('button', {
          class: 'row is-button' + (item.current ? ' is-current' : ''),
          onclick: () => { if (!item.current) post({ type: 'cmd', name: 'queue', value: item.index }); },
        },
        item.art ? h('img', { class: 'row-art', src: item.art, alt: '', referrerpolicy: 'no-referrer' }) : h('div', { class: 'row-art is-blank' }),
        h('div', { class: 'row-text' },
          h('div', { class: 'row-title' }, item.title || T.unknownTitle),
          h('div', { class: 'row-sub' }, item.artist || ''))));
      });
      return out;
    }
    if (media.embedded === 'spotify') {
      return [h('p', { class: 'empty' }, T.queueSpotify),
        h('button', { class: 'button', onclick: () => openIn('spotify', null, 'https://open.spotify.com/queue') }, T.openSpotifyQueue)];
    }
    if (media.kind !== 'idle' && media.app && media.app.name) return [h('p', { class: 'empty' }, T.queueNoInfo(media.app.name))];
    return [h('p', { class: 'empty' }, T.queueEmpty)];
  }

  return {
    open, close, render,
    get current() { return current; },
    setHistory(list) { history = Array.isArray(list) ? list : []; if (current === 'history') render(); },
    setVersion(v) { version = v; },
    onUpdate(u) {
      if (u.error) updateText = T.errors[u.error] || T.errors.offline;
      else if (u.newer) { pendingVersion = u.latest; updateText = T.available(u.latest); }
      else updateText = T.upToDate;
      if (current === 'settings') render();
    },
    onUpdateStatus(u) {
      if (u.step === 'downloading') updateText = T.downloading;
      else if (u.step === 'restarting') updateText = T.restarting;
      else if (u.step === 'failed') updateText = T.errors[u.error] || T.errors.offline;
      if (current === 'settings') render();
    },
    showUpdateFailed() { updateText = T.updateFailed; open('settings'); },
    mediaChanged() {
      // only when what the queue shows changed, so hover and clicks are not disturbed by every report
      const m = getMedia();
      const sig = (m.id || '') + '#' + (m.queue ? m.queue.map((q) => q.index + q.title + (q.current ? '*' : '')).join('|') : '') + '#' + (m.embedded || '');
      if (sig === lastQueueSig) return;
      lastQueueSig = sig;
      if (current === 'queue') render();
    },
  };
}
