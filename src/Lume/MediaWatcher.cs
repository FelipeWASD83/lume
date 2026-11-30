using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Windows.Threading;
using Windows.Media.Control;
using Windows.Storage.Streams;
using MediaManager = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager;
using MediaSession = Windows.Media.Control.GlobalSystemMediaTransportControlsSession;
using PlaybackStatus = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus;

namespace Lume;

/// <summary>
/// Decides what Lume shows and keeps it current. The source is the Windows media controls (the same list the volume
/// flyout shows: Spotify, browsers, the Media Player and most players), which carry title, artist, cover, position
/// and the play/pause buttons. When something else is making sound without publishing there (a game, a call), the
/// per-app audio meters still name the app, so Lume shows that instead of pretending nothing is playing.
/// Runs on the UI thread; WinRT events only mark things dirty.
/// </summary>
internal sealed class MediaWatcher
{
    readonly Dispatcher _ui;
    readonly Action<string> _send;
    MediaManager? _manager;
    readonly Dictionary<MediaSession, Props> _props = new();
    MediaSession? _shown;
    string _lastState = "";
    string _artKey = "", _artHash = "", _artRequested = "";
    int _artToken;
    List<AudibleApp> _audible = new();
    AudibleApp? _fallback;
    DateTime _fallbackSeen = DateTime.MinValue;
    DateTime _lastPropsPoll = DateTime.MinValue;

    sealed class Props
    {
        public string Title = "", Artist = "", Album = "";
        public IRandomAccessStreamReference? Thumbnail;
        public bool Loaded, Dirty = true, Loading;
        public Action? Unhook;
        // For apps that report no update time: when the reported position last changed.
        public double RawPosition = double.NaN;
        public long PositionStamp;
    }

    public MediaWatcher(Dispatcher ui, Action<string> send)
    {
        _ui = ui;
        _send = send;
    }

    public async Task StartAsync()
    {
        try
        {
            _manager = await MediaManager.RequestAsync();
            _manager.SessionsChanged += (_, _) => _ui.BeginInvoke(HookSessions);
            _manager.CurrentSessionChanged += (_, _) => _ui.BeginInvoke(Refresh);
            HookSessions();
        }
        catch (Exception e) { Log.Write("media controls unavailable: " + e.Message); }

        var timer = new DispatcherTimer(DispatcherPriority.Background, _ui) { Interval = TimeSpan.FromMilliseconds(250) };
        timer.Tick += (_, _) => Refresh();
        timer.Start();
        Refresh();
    }

    /// <summary>Called from the audio thread a few times a second.</summary>
    public void SetAudibleApps(List<AudibleApp> apps) => _ui.BeginInvoke(() => _audible = apps);

    void HookSessions()
    {
        if (_manager == null) return;
        IReadOnlyList<MediaSession> sessions;
        try { sessions = _manager.GetSessions(); }
        catch { return; }
        foreach (var gone in _props.Keys.Where(k => !sessions.Contains(k)).ToList())
        {
            try { _props[gone].Unhook?.Invoke(); } catch { }
            _props.Remove(gone);
        }
        foreach (var s in sessions)
        {
            if (_props.ContainsKey(s)) continue;
            var props = new Props();
            _props[s] = props;
            var session = s;
            Windows.Foundation.TypedEventHandler<MediaSession, MediaPropertiesChangedEventArgs> onProps =
                (_, _) => _ui.BeginInvoke(() => { if (_props.TryGetValue(session, out var p)) p.Dirty = true; Refresh(); });
            Windows.Foundation.TypedEventHandler<MediaSession, PlaybackInfoChangedEventArgs> onPlayback =
                (_, _) => _ui.BeginInvoke(Refresh);
            Windows.Foundation.TypedEventHandler<MediaSession, TimelinePropertiesChangedEventArgs> onTimeline =
                (_, _) => _ui.BeginInvoke(Refresh);
            s.MediaPropertiesChanged += onProps;
            s.PlaybackInfoChanged += onPlayback;
            s.TimelinePropertiesChanged += onTimeline;
            props.Unhook = () =>
            {
                session.MediaPropertiesChanged -= onProps;
                session.PlaybackInfoChanged -= onPlayback;
                session.TimelinePropertiesChanged -= onTimeline;
            };
        }
        Refresh();
    }

    static PlaybackStatus Status(MediaSession s)
    {
        try { return s.GetPlaybackInfo().PlaybackStatus; }
        catch { return PlaybackStatus.Closed; }
    }

    MediaSession? Choose()
    {
        if (_manager == null) return null;
        IReadOnlyList<MediaSession> sessions;
        MediaSession? current = null;
        try
        {
            sessions = _manager.GetSessions();
            current = _manager.GetCurrentSession();
        }
        catch { return null; }
        // Stick with what is on screen while it keeps playing, so two players do not make it flicker.
        if (_shown != null && sessions.Contains(_shown) && Status(_shown) == PlaybackStatus.Playing) return _shown;
        if (current != null && Status(current) == PlaybackStatus.Playing) return current;
        var playing = sessions.FirstOrDefault(s => Status(s) == PlaybackStatus.Playing);
        if (playing != null) return playing;
        if (_shown != null && sessions.Contains(_shown)) return _shown;
        return current ?? sessions.FirstOrDefault();
    }

    void Refresh()
    {
        try { RefreshCore(); }
        catch (Exception e) { Log.Write("refresh: " + e.Message); }
    }

    void RefreshCore()
    {
        var session = Choose();
        bool sessionPlaying = session != null && Status(session) == PlaybackStatus.Playing;

        // Something audible that is not the chosen media session gets the screen when that session is not playing.
        AudibleApp? loud = null;
        if (!sessionPlaying)
        {
            string skip = session != null ? AppIdentity.ForMediaSession(session.SourceAppUserModelId).Key : "";
            loud = _audible.Where(a => a.Peak > 0.01f && AppIdentity.Normalize(a.ProcessName) != skip)
                           .OrderByDescending(a => a.Peak).FirstOrDefault();
            if (loud != null) { _fallback = loud; _fallbackSeen = DateTime.UtcNow; }
            else if (_fallback != null && (DateTime.UtcNow - _fallbackSeen).TotalSeconds < 3) loud = _fallback;
            else _fallback = null;
        }

        JsonObject state;
        if (loud != null)
        {
            _shown = null;
            var label = AppIdentity.ForProcess(loud.ProcessId, loud.ProcessName);
            state = new JsonObject
            {
                ["type"] = "media",
                ["kind"] = "app",
                ["id"] = "app:" + label.Key,
                ["title"] = label.Name,
                ["app"] = new JsonObject { ["name"] = label.Name, ["icon"] = label.Icon },
                ["playing"] = true,
            };
            SendArt("app:" + label.Key, null);
        }
        else if (session != null)
        {
            _shown = session;
            state = Describe(session);
        }
        else
        {
            _shown = null;
            state = new JsonObject { ["type"] = "media", ["kind"] = "idle", ["id"] = "idle" };
            SendArt("idle", null);
        }

        string json = state.ToJsonString();
        if (json != _lastState)
        {
            _lastState = json;
            _send(json);
        }
    }

    JsonObject Describe(MediaSession s)
    {
        if (!_props.TryGetValue(s, out var p)) _props[s] = p = new Props();
        // Some apps change the song without raising the event; a light poll catches them.
        if ((DateTime.UtcNow - _lastPropsPoll).TotalSeconds > 2) { _lastPropsPoll = DateTime.UtcNow; p.Dirty = true; }
        if (p.Dirty && !p.Loading) _ = LoadProps(s, p);

        var label = AppIdentity.ForMediaSession(s.SourceAppUserModelId);
        var info = s.GetPlaybackInfo();
        var tl = s.GetTimelineProperties();
        double start = tl.StartTime.TotalSeconds, end = tl.EndTime.TotalSeconds;
        double duration = Math.Max(0, end - start);
        double position = Math.Clamp(tl.Position.TotalSeconds - start, 0, duration > 0 ? duration : double.MaxValue);
        long updated;
        if (tl.LastUpdatedTime.Year >= 2000) updated = tl.LastUpdatedTime.ToUnixTimeMilliseconds();
        else
        {
            // No update time from this app: date the position by when it last changed, so the value stays stable.
            if (p.RawPosition != position) { p.RawPosition = position; p.PositionStamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); }
            updated = p.PositionStamp;
        }
        string id = label.Key + "|" + p.Title + "|" + p.Artist + "|" + p.Album;
        if (p.Loaded && id != _artRequested)
        {
            _artRequested = id;
            _ = LoadArt(id, p.Thumbnail);
        }

        return new JsonObject
        {
            ["type"] = "media",
            ["kind"] = "session",
            ["id"] = id,
            ["loaded"] = p.Loaded,
            ["title"] = p.Title,
            ["artist"] = p.Artist,
            ["album"] = p.Album,
            ["app"] = new JsonObject { ["name"] = label.Name, ["icon"] = label.Icon },
            ["playing"] = info.PlaybackStatus == PlaybackStatus.Playing,
            ["position"] = Math.Round(position, 2),
            ["duration"] = Math.Round(duration, 2),
            ["updatedAt"] = updated,
            ["rate"] = info.PlaybackRate ?? 1.0,
            ["canPlayPause"] = info.Controls.IsPlayPauseToggleEnabled || info.Controls.IsPlayEnabled || info.Controls.IsPauseEnabled,
            ["canNext"] = info.Controls.IsNextEnabled,
            ["canPrev"] = info.Controls.IsPreviousEnabled,
            ["canSeek"] = info.Controls.IsPlaybackPositionEnabled && duration > 0,
        };
    }

    async Task LoadProps(MediaSession s, Props p)
    {
        p.Loading = true;
        p.Dirty = false;
        try
        {
            var m = await s.TryGetMediaPropertiesAsync();
            if (m != null)
            {
                p.Title = Clean(m.Title);
                p.Artist = Clean(string.IsNullOrWhiteSpace(Clean(m.Artist)) ? m.AlbumArtist : m.Artist);
                p.Album = Clean(m.AlbumTitle);
                p.Thumbnail = m.Thumbnail;
                p.Loaded = true;
            }
        }
        catch (Exception e) { Log.Write("media properties: " + e.Message); }
        finally { p.Loading = false; }

        if (s == _shown)
        {
            var label = AppIdentity.ForMediaSession(s.SourceAppUserModelId);
            _artRequested = label.Key + "|" + p.Title + "|" + p.Artist + "|" + p.Album;
            await LoadArt(_artRequested, p.Thumbnail);
        }
        Refresh();
    }

    async Task LoadArt(string key, IRandomAccessStreamReference? thumb)
    {
        int token = ++_artToken;
        if (thumb == null) { SendArt(key, null); return; }
        try
        {
            using var stream = await thumb.OpenReadAsync();
            if (stream.Size == 0 || stream.Size > 16 * 1024 * 1024) { SendArt(key, null); return; }
            var bytes = new byte[stream.Size];
            int read = 0;
            using (var s = stream.AsStreamForRead())
            {
                while (read < bytes.Length)
                {
                    int n = await s.ReadAsync(bytes.AsMemory(read));
                    if (n == 0) break;
                    read += n;
                }
            }
            if (token != _artToken) return;
            if (read < bytes.Length) throw new IOException($"cover stream ended at {read} of {bytes.Length} bytes");
            string hash = Convert.ToHexString(SHA1.HashData(bytes));
            if (key == _artKey && hash == _artHash) return;
            string type = bytes.Length > 3 && bytes[0] == 0x89 && bytes[1] == 0x50 ? "image/png"
                : bytes.Length > 3 && bytes[0] == 0x52 && bytes[1] == 0x49 ? "image/webp" : "image/jpeg";
            _artHash = hash;
            SendArt(key, $"data:{type};base64,{Convert.ToBase64String(bytes)}", force: true);
        }
        catch (Exception e)
        {
            Log.Write("cover: " + e.Message);
            SendArt(key, null);
        }
    }

    void SendArt(string key, string? src, bool force = false)
    {
        if (!force && key == _artKey) return;
        _artKey = key;
        _artRequested = key;
        if (src == null) _artHash = "";
        _send(new JsonObject { ["type"] = "art", ["id"] = key, ["src"] = src }.ToJsonString());
    }

    /// <summary>
    /// Trims the text and drops the invisible fillers some sites put in titles (Hangul filler, blank Braille,
    /// zero-width marks); a title made only of them counts as no title.
    /// </summary>
    static string Clean(string? text)
    {
        if (string.IsNullOrEmpty(text)) return "";
        var b = new System.Text.StringBuilder(text.Length);
        foreach (char c in text)
        {
            if (c is '\u3164' or '\u115F' or '\u1160' or '\uFFA0' or '\u2800' or '\u200B' or '\u200C' or '\u200D' or '\u2060' or '\uFEFF') continue;
            b.Append(c);
        }
        var s = b.ToString().Trim();
        return s.Any(char.IsLetterOrDigit) ? s : "";
    }

    /// <summary>Play/pause, next, previous and seek, aimed at the media session on screen.</summary>
    public async Task Command(string name, double value)
    {
        var s = _shown;
        if (s == null) return;
        try
        {
            switch (name)
            {
                case "toggle": await s.TryTogglePlayPauseAsync(); break;
                case "next": await s.TrySkipNextAsync(); break;
                case "prev": await s.TrySkipPreviousAsync(); break;
                case "seek":
                    var tl = s.GetTimelineProperties();
                    var target = tl.StartTime + TimeSpan.FromSeconds(Math.Max(0, value));
                    await s.TryChangePlaybackPositionAsync(target.Ticks);
                    break;
            }
        }
        catch (Exception e) { Log.Write($"command {name}: {e.Message}"); }
        // The page already flipped its buttons; resend the real state even if nothing changed (a player can
        // ignore a command), now and once more after the player had time to react.
        _lastState = "";
        Refresh();
        await Task.Delay(1500);
        _lastState = "";
        Refresh();
    }

    /// <summary>Everything Lume can see right now, for the self-test.</summary>
    public async Task<JsonArray> DescribeAll()
    {
        var list = new JsonArray();
        if (_manager == null) return list;
        foreach (var s in _manager.GetSessions())
        {
            var o = new JsonObject { ["app"] = s.SourceAppUserModelId, ["status"] = Status(s).ToString() };
            try
            {
                var m = await s.TryGetMediaPropertiesAsync();
                o["title"] = m?.Title;
                o["artist"] = m?.Artist;
                o["hasCover"] = m?.Thumbnail != null;
                var tl = s.GetTimelineProperties();
                o["position"] = tl.Position.TotalSeconds;
                o["end"] = tl.EndTime.TotalSeconds;
                o["name"] = AppIdentity.ForMediaSession(s.SourceAppUserModelId).Name;
            }
            catch (Exception e) { o["error"] = e.Message; }
            list.Add(o);
        }
        return list;
    }

    public string LastState => _lastState;
}
