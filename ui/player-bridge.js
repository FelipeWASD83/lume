// Injected by Lume into the Spotify and Apple Music web players it hosts (never into its own page).
// It reads what plays through public APIs only: on music.apple.com the documented MusicKit instance (position
// within the current track, duration, queue), and everywhere the standard Media Session API the sites feed for
// the Windows media keys (it remembers the action handlers they register). Lume's buttons call the same
// MusicKit methods or handlers. Nothing of the site is changed.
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

  // Which track the metadata describes; a position reported for another track does not count.
  const metaKey = () => {
    const m = session.metadata;
    return m ? `${m.title}|${m.artist}|${m.album}` : '';
  };

  let positionState = null;
  if (session.setPositionState) {
    const realSetPosition = session.setPositionState.bind(session);
    session.setPositionState = (state) => {
      positionState = state && state.duration ? { ...state, at: Date.now(), playing: undefined, key: metaKey() } : null;
      return realSetPosition(state);
    };
  }

  // Some players keep one media element across tracks (gapless), so its clock keeps counting from the first
  // track: remember where it stood when the track changed.
  let trackKey = null, trackOffset = 0;

  // ---------------------------------------------------------------- MusicKit (music.apple.com)

  function musicKit() {
    try {
      const mk = window.MusicKit && window.MusicKit.getInstance && window.MusicKit.getInstance();
      return mk && 'nowPlayingItem' in mk ? mk : null;
    } catch { return null; }
  }

  const attr = (item, name, alt) => (item && (item[name] ?? (item.attributes && item.attributes[alt || name]))) || '';
  function artUrl(item, size) {
    const a = item && (item.artwork || (item.attributes && item.attributes.artwork));
    const url = a && (a.url || a.href);
    return url ? url.replace('{w}', size).replace('{h}', size).replace('{f}', 'jpg') : null;
  }

  function snapshotMusicKit(mk) {
    const item = mk.nowPlayingItem;
    if (!item) return null;
    const items = (mk.queue && mk.queue.items) || [];
    let index = typeof mk.nowPlayingItemIndex === 'number' ? mk.nowPlayingItemIndex : (mk.queue && mk.queue.position) ?? -1;
    if (index < 0) index = items.indexOf(item);
    const duration = Number(mk.currentPlaybackDuration) || 0;
    return {
      title: attr(item, 'title', 'name'),
      artist: attr(item, 'artistName'),
      album: attr(item, 'albumName'),
      art: artUrl(item, 600),
      playing: !!mk.isPlaying,
      position: Number(mk.currentPlaybackTime) || 0,
      duration: duration || null,
      rate: mk.playbackRate || 1,
      at: Date.now(),
      canPlay: true,
      canNext: index < 0 || index < items.length - 1,
      canPrev: true,
      canSeek: duration > 0,
      queue: items.slice(Math.max(0, index), Math.max(0, index) + 40).map((it, k) => ({
        index: Math.max(0, index) + k,
        title: attr(it, 'title', 'name'),
        artist: attr(it, 'artistName'),
        art: artUrl(it, 120),
        current: k === 0 && index >= 0,
      })),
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
    const mk = musicKit();
    if (mk) {
      const fromKit = snapshotMusicKit(mk);
      if (fromKit) return fromKit;
    }
    const meta = session.metadata;
    const key = metaKey();
    if (positionState && positionState.key !== key) {
      // sites often report the new position a moment before the new metadata: keep it for the new track
      if (Date.now() - positionState.at < 1500) positionState.key = key; else positionState = null;
    }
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
      if (key !== trackKey) { trackKey = key; trackOffset = el.currentTime > 3 ? el.currentTime : 0; }
      if (el.currentTime < trackOffset) trackOffset = 0; // the element was reloaded for the new track
      rate = el.playbackRate || 1;
      position = el.currentTime - trackOffset;
      // with an offset the element's duration covers several tracks: better no bar than a wrong one
      duration = trackOffset > 0 ? null : el.duration;
      if (duration == null) position = null;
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
      || queueSignature(s) !== queueSignature(last)
      || s.at - last.at > 2000;
    if (!changed) return;
    last = s;
    window.chrome.webview.postMessage({ type: 'player', state: s });
  }, 300);

  function queueSignature(s) {
    return s.queue ? s.queue.map((q) => q.index + ':' + q.title + (q.current ? '*' : '')).join('|') : '';
  }

  window.__lumeBridge = {
    act(name, value) {
      const mk = musicKit();
      if (mk && mk.nowPlayingItem) {
        if (name === 'toggle') { if (mk.isPlaying) mk.pause(); else mk.play(); return true; }
        if (name === 'next') { mk.skipToNextItem(); return true; }
        if (name === 'prev') { mk.skipToPreviousItem(); return true; }
        if (name === 'seek') { mk.seekToTime(value); return true; }
        if (name === 'queue') { mk.changeToMediaAtIndex(value); return true; }
      }
      if (name === 'queue') return false;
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
