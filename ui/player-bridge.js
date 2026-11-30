// Injected by Lume into the Spotify and Apple Music web players it hosts (never into its own page).
// It only uses the standard Media Session API that both sites already feed for the Windows media keys:
// it remembers the action handlers they register, reads the track metadata and position, and reports them to
// Lume. Lume's buttons then call the same handlers the site gave the browser. Nothing of the site is changed.
(() => {
  if (window.top !== window || window.__lumeBridge || !window.chrome || !window.chrome.webview) return;
  const session = navigator.mediaSession;
  if (!session) return;

  const handlers = {};
  const realSetHandler = session.setActionHandler.bind(session);
  session.setActionHandler = (action, handler) => {
    handlers[action] = handler || null;
    return realSetHandler(action, handler);
  };

  let positionState = null;
  if (session.setPositionState) {
    const realSetPosition = session.setPositionState.bind(session);
    session.setPositionState = (state) => {
      positionState = state && state.duration ? { ...state, at: Date.now(), playing: undefined } : null;
      return realSetPosition(state);
    };
  }

  // Media elements the site plays, even ones never attached to the page.
  const elements = new Set();
  const realPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    elements.delete(this);
    elements.add(this);
    if (elements.size > 8) elements.delete(elements.values().next().value);
    return realPlay.apply(this, args);
  };

  // The element carrying the sound: muted loops (Spotify's Canvas, animated covers) never count.
  const audible = (el) => !el.muted && el.volume > 0;
  function activeElement() {
    let last = null;
    for (const el of elements) {
      if (!audible(el)) continue;
      if (!el.paused) return el;
      last = el;
    }
    return last || [...document.querySelectorAll('audio, video')].find(audible) || null;
  }

  function biggestArtwork(list) {
    if (!list || !list.length) return null;
    const size = (a) => {
      const m = /(\d+)x(\d+)/.exec(a.sizes || '');
      return m ? Number(m[1]) * Number(m[2]) : 0;
    };
    return [...list].sort((a, b) => size(b) - size(a))[0].src || null;
  }

  function snapshot() {
    const meta = session.metadata;
    const el = activeElement();
    const declared = session.playbackState;
    const playing = declared && declared !== 'none' ? declared === 'playing' : !!(el && !el.paused);
    let position = null, duration = null, rate = 1;
    if (positionState) {
      rate = positionState.playbackRate || 1;
      duration = positionState.duration;
      // Pausing and resuming without a new setPositionState: the clock only runs while playing.
      if (positionState.playing === undefined) positionState.playing = playing;
      if (positionState.playing !== playing) {
        const now = Date.now();
        if (!playing) positionState.position += (now - positionState.at) / 1000 * rate;
        positionState.at = now;
        positionState.playing = playing;
      }
      position = positionState.position + (playing ? (Date.now() - positionState.at) / 1000 * rate : 0);
    } else if (el && Number.isFinite(el.duration) && el.duration > 0) {
      duration = el.duration;
      position = el.currentTime;
      rate = el.playbackRate || 1;
    }
    return {
      title: meta ? meta.title || '' : '',
      artist: meta ? meta.artist || '' : '',
      album: meta ? meta.album || '' : '',
      art: meta ? biggestArtwork(meta.artwork) : null,
      playing,
      position: position == null ? null : Math.max(0, Math.min(position, duration || position)),
      duration,
      rate,
      at: Date.now(),
      canPlay: !!(handlers.play || handlers.pause || el),
      canNext: !!handlers.nexttrack,
      canPrev: !!handlers.previoustrack,
      canSeek: !!(handlers.seekto || el) && !!duration,
    };
  }

  // Report on change; a position that just keeps running is not news, a jump is.
  let last = null;
  setInterval(() => {
    const s = snapshot();
    const expected = last && last.position != null && last.playing
      ? last.position + (s.at - last.at) / 1000 * last.rate : last && last.position;
    const changed = !last || s.title !== last.title || s.artist !== last.artist || s.album !== last.album
      || s.art !== last.art || s.playing !== last.playing || s.duration !== last.duration
      || s.canNext !== last.canNext || s.canPrev !== last.canPrev || s.canSeek !== last.canSeek
      || (s.position != null && expected != null && Math.abs(s.position - expected) > 1.2)
      || (s.position == null) !== (last.position == null)
      || s.at - last.at > 2000;
    if (!changed) return;
    last = s;
    window.chrome.webview.postMessage({ type: 'player', state: s });
  }, 300);

  window.__lumeBridge = {
    act(name, value) {
      if (name === 'toggle') name = snapshot().playing ? 'pause' : 'play';
      const map = { next: 'nexttrack', prev: 'previoustrack', seek: 'seekto' };
      const action = map[name] || name;
      const handler = handlers[action];
      if (handler) {
        handler(action === 'seekto' ? { action, seekTime: value, fastSeek: false } : { action });
        return true;
      }
      const el = activeElement();
      if (!el) return false;
      if (action === 'play') el.play();
      else if (action === 'pause') el.pause();
      else if (action === 'seekto') el.currentTime = value;
      else return false;
      return true;
    },
  };
})();
