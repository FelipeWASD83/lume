using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Windows.Threading;
using Windows.Media.Control;
using Windows.Storage.Streams;
using MediaManager = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager;
using MediaSession = Windows.Media.Control.GlobalSystemMediaTransportControlsSession;
using PlaybackStatus = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus;

namespace Lume;

/// <summary>What one of Lume's own library tabs (the Spotify or Apple Music web player) is playing.</summary>
internal sealed record EmbeddedState(
    string Service, string Name, string Title, string Artist, string Album, string? Art,
    bool Playing, double? Position, double? Duration, double Rate, long At,
    bool CanPlay, bool CanNext, bool CanPrev, bool CanSeek, JsonArray? Queue = null);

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
    readonly Dictionary<string, EmbeddedState> _embedded = new();
    readonly Dictionary<string, DateTime> _embeddedSeen = new();
    readonly Dictionary<string, DateTime> _embeddedPlayedAt = new();
    readonly Dictionary<string, string> _serviceIcons = new();
    DateTime _sessionPlayedAt = DateTime.MinValue;
    string? _shownEmbedded;
    string _embeddedArtKey = "";
    static readonly System.Net.Http.HttpClient ArtHttp = new() { Timeout = TimeSpan.FromSeconds(15) };

    /// <summary>Runs a button on a library tab (service id, action, value); set by <see cref="LibraryViews"/>.</summary>
    public Func<string, string, double, Task<bool>>? EmbeddedCommand { get; set; }

    /// <summary>Apps the user told Lume to ignore (normalized names, matched as substrings).</summary>
    public IReadOnlyList<string> Ignored { get; set; } = Array.Empty<string>();

    bool IsIgnoredName(string? name)
    {
        if (string.IsNullOrEmpty(name) || Ignored.Count == 0) return false;
        // the name itself, or an app id that starts with it ("spotify.exe", "FundoVivo!App"); never any substring
        string n = AppIdentity.Normalize(name);
        return n.Length > 0 && Ignored.Any(i => i.Length > 0 && (n == i || n.StartsWith(i) && n.Length - i.Length <= 4));
    }

    bool IsIgnoredSession(MediaSession s)
    {
        string id = s.SourceAppUserModelId ?? "";
        if (IsIgnoredName(id)) return true;
        if (IsWebViewSession(s))
        {
            // The media list does not say which WebView2 app a session belongs to. If an app that is not ignored is
            // making sound through WebView2, it is that one; otherwise, with an ignored app running WebView2 (a
            // wallpaper's muted video, for instance), the session is taken as the ignored app's.
            if (AudibleOwners().Any(o => !IsIgnoredName(o.Name))) return false;
            if (OtherOwners().Any(o => IsIgnoredName(o.Name))) return true;
        }
        var label = AppIdentity.ForMediaSession(id);
        return IsIgnoredName(label.Process) || IsIgnoredName(label.Name);
    }

    /// <summary>The app itself or what started it (a wallpaper app's WebView2, for instance) is on the list.</summary>
    bool IsIgnoredProcess(int pid, string name)
    {
        if (IsIgnoredName(name)) return true;
        for (int i = 0, p = ProcessTree.Parent(pid); i < 3 && p > 0; i++, p = ProcessTree.Parent(p))
        {
            string parentName = ProcessTree.Name(p);
            if (parentName == "") break;
            if (IsIgnoredName(parentName)) return true;
        }
        return false;
    }

    /// <summary>True for processes of Lume's own WebView2 (their sound is a library tab, not another app).</summary>
    public Func<int, bool> IsOwnProcess { get; set; } = _ => false;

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
            sessions = _manager.GetSessions().Where(s => !IsLumeSession(s) && !IsIgnoredSession(s)).ToList();
            current = _manager.GetCurrentSession();
            if (current != null && (IsLumeSession(current) || IsIgnoredSession(current))) current = null;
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

    bool IsLumeSession(MediaSession s)
    {
        string id = s.SourceAppUserModelId ?? "";
        if (id.Equals("Lume", StringComparison.OrdinalIgnoreCase) || id.Equals("Lume.exe", StringComparison.OrdinalIgnoreCase)
            || id.EndsWith("\\Lume.exe", StringComparison.OrdinalIgnoreCase)) return true;
        if (!IsWebViewSession(s)) return false;
        // A WebView2 session with no other WebView2 app around, or showing what one of Lume's tabs plays, is a tab.
        if (OtherOwners().Count == 0) return true;
        string title = _props.TryGetValue(s, out var p) ? p.Title : "";
        return title != "" && _embedded.Values.Any(e => e.Title == title);
    }

    // ---------------------------------------------------------------- apps built on WebView2

    // Apps built on WebView2 (Fundo Vivo's wallpapers, Teams...) show up in the media list as "msedgewebview2.exe";
    // the program behind them is the first parent that is not a WebView2 process.
    static bool IsWebViewSession(MediaSession s) =>
        AppIdentity.Normalize(s.SourceAppUserModelId ?? "") is "msedgewebview2exe" or "msedgewebview2";

    List<(int Pid, string Name)> _webViewOwners = new();
    DateTime _webViewOwnersAt = DateTime.MinValue;

    /// <summary>The programs (other than Lume) that run WebView2 right now, refreshed every few seconds.</summary>
    List<(int Pid, string Name)> WebViewOwners()
    {
        if ((DateTime.UtcNow - _webViewOwnersAt).TotalSeconds < 4) return _webViewOwners;
        _webViewOwnersAt = DateTime.UtcNow;
        var owners = new Dictionary<int, string>();
        System.Diagnostics.Process[] all;
        try { all = System.Diagnostics.Process.GetProcessesByName("msedgewebview2"); }
        catch { return _webViewOwners; }
        foreach (var process in all)
        {
            using (process)
            {
                int current = process.Id;
                for (int i = 0; i < 6; i++)
                {
                    int parent = ProcessTree.Parent(current);
                    if (parent <= 0) break;
                    string name = ProcessTree.Name(parent);
                    if (name == "") break;
                    if (!name.Equals("msedgewebview2", StringComparison.OrdinalIgnoreCase))
                    {
                        if (parent != Environment.ProcessId) owners[parent] = name;
                        break;
                    }
                    current = parent;
                }
            }
        }
        _webViewOwners = owners.Select(o => (o.Key, o.Value)).ToList();
        return _webViewOwners;
    }

    /// <summary>WebView2 hosts other than any Lume (this one or another copy).</summary>
    List<(int Pid, string Name)> OtherOwners() =>
        WebViewOwners().Where(o => !o.Name.Equals("Lume", StringComparison.OrdinalIgnoreCase)).ToList();

    /// <summary>The hosts whose WebView2 is making sound right now (from the per-app audio meters).</summary>
    List<(int Pid, string Name)> AudibleOwners()
    {
        var hosts = OtherOwners();
        var result = new List<(int Pid, string Name)>();
        foreach (var a in _audible)
        {
            if (!a.ProcessName.Equals("msedgewebview2", StringComparison.OrdinalIgnoreCase) || a.Peak < 0.002f) continue;
            for (int i = 0, p = ProcessTree.Parent(a.ProcessId); i < 6 && p > 0; i++, p = ProcessTree.Parent(p))
            {
                var host = hosts.FirstOrDefault(h => h.Pid == p);
                if (host.Pid != 0) { if (!result.Contains(host)) result.Add(host); break; }
            }
        }
        return result;
    }

    /// <summary>The label of a media session; a WebView2 one is named after the app behind it when that is clear.</summary>
    AppLabel LabelFor(MediaSession s)
    {
        if (IsWebViewSession(s))
        {
            var audible = AudibleOwners();
            var owners = audible.Count > 0 ? audible : OtherOwners();
            if (owners.Count == 1) return AppIdentity.ForProcess(owners[0].Pid, owners[0].Name);
        }
        return AppIdentity.ForMediaSession(s.SourceAppUserModelId);
    }

    /// <summary>Called on the UI thread with each report from a library tab.</summary>
    public void SetEmbedded(EmbeddedState state)
    {
        _embedded[state.Service] = state;
        _embeddedSeen[state.Service] = DateTime.UtcNow;
        if (state.Playing) _embeddedPlayedAt[state.Service] = DateTime.UtcNow;
        Refresh();
    }

    /// <summary>The tab left its site, crashed or was closed: what it reported no longer holds.</summary>
    public void ClearEmbedded(string? service = null)
    {
        foreach (var key in _embedded.Keys.Where(k => service == null || k == service).ToList())
        {
            _embedded.Remove(key);
            _embeddedSeen.Remove(key);
        }
        Refresh();
    }

    public void SetServiceIcon(string service, string dataUrl)
    {
        _serviceIcons[service] = dataUrl;
        Refresh();
    }

    /// <summary>The library tab to show: one that plays, else the last one that played if nothing else did since.</summary>
    EmbeddedState? ChooseEmbedded(bool sessionPlaying)
    {
        // The bridge reports at least every 2 s; a tab silent for longer is no longer playing (it hung or died).
        var withTrack = _embedded.Values.Where(e => e.Title != "")
            .Select(e => _embeddedSeen.TryGetValue(e.Service, out var seen) && (DateTime.UtcNow - seen).TotalSeconds > 5 && e.Playing
                ? e with { Playing = false } : e)
            .ToList();
        var playing = withTrack.Where(e => e.Playing)
            .OrderByDescending(e => e.Service == _shownEmbedded).FirstOrDefault();
        if (playing != null) return playing;
        if (sessionPlaying) return null;
        var recent = withTrack
            .Select(e => (e, at: _embeddedPlayedAt.TryGetValue(e.Service, out var t) ? t : DateTime.MinValue))
            .Where(x => x.at > DateTime.MinValue && x.at >= _sessionPlayedAt)
            .OrderByDescending(x => x.at).FirstOrDefault();
        return recent.e;
    }

    JsonObject DescribeEmbedded(EmbeddedState e)
    {
        string id = "embed:" + e.Service + "|" + e.Title + "|" + e.Artist + "|" + e.Album;
        string artKey = id + "|" + e.Art;
        if (artKey != _embeddedArtKey)
        {
            _embeddedArtKey = artKey;
            _artRequested = id;
            _ = LoadArt(id, e.Art == null ? null : () => DownloadArt(e.Art), force: true);
        }
        double duration = e.Duration is > 0 ? e.Duration.Value : 0;
        return new JsonObject
        {
            ["type"] = "media",
            ["kind"] = "session",
            ["id"] = id,
            ["loaded"] = true,
            ["title"] = e.Title,
            ["artist"] = e.Artist,
            ["album"] = e.Album,
            ["app"] = new JsonObject { ["name"] = e.Name, ["icon"] = _serviceIcons.TryGetValue(e.Service, out var icon) ? icon : null, ["process"] = e.Name },
            ["queue"] = e.Queue?.DeepClone(),
            ["playing"] = e.Playing,
            ["position"] = Math.Round(Math.Clamp(e.Position ?? 0, 0, duration > 0 ? duration : double.MaxValue), 2),
            ["duration"] = Math.Round(duration, 2),
            ["updatedAt"] = e.At,
            ["rate"] = e.Rate,
            ["canPlayPause"] = e.CanPlay,
            ["canNext"] = e.CanNext,
            ["canPrev"] = e.CanPrev,
            ["canSeek"] = e.CanSeek && duration > 0,
            ["embedded"] = e.Service,
        };
    }

    static async Task<byte[]?> DownloadArt(string url)
    {
        using var resp = await ArtHttp.GetAsync(url, System.Net.Http.HttpCompletionOption.ResponseHeadersRead);
        if (!resp.IsSuccessStatusCode || resp.Content.Headers.ContentLength > 16 * 1024 * 1024) return null;
        var bytes = await resp.Content.ReadAsByteArrayAsync();
        return bytes.Length is > 0 and <= 16 * 1024 * 1024 ? bytes : null;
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
        if (sessionPlaying) _sessionPlayedAt = DateTime.UtcNow;
        var embedded = ChooseEmbedded(sessionPlaying);
        _shownEmbedded = embedded?.Service;

        // Something audible that is not the chosen media session gets the screen when that session is not playing.
        AudibleApp? loud = null;
        if (!sessionPlaying && embedded?.Playing != true)
        {
            string skip = session != null ? LabelFor(session).Key : "";
            loud = _audible.Where(a => a.Peak > 0.01f && AppIdentity.Normalize(a.ProcessName) != skip && !IsOwnProcess(a.ProcessId) && !IsIgnoredProcess(a.ProcessId, a.ProcessName))
                           .OrderByDescending(a => a.Peak).FirstOrDefault();
            if (loud != null) { _fallback = loud; _fallbackSeen = DateTime.UtcNow; }
            else if (_fallback != null && (DateTime.UtcNow - _fallbackSeen).TotalSeconds < 3) loud = _fallback;
            else _fallback = null;
        }

        JsonObject state;
        if (embedded != null)
        {
            _shown = null;
            state = DescribeEmbedded(embedded);
        }
        else if (loud != null)
        {
            _shown = null;
            var label = AppIdentity.ForProcess(loud.ProcessId, loud.ProcessName);
            state = new JsonObject
            {
                ["type"] = "media",
                ["kind"] = "app",
                ["id"] = "app:" + label.Key,
                ["title"] = label.Name,
                ["app"] = new JsonObject { ["name"] = label.Name, ["icon"] = label.Icon, ["process"] = label.Process },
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

        var label = LabelFor(s);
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
            _ = LoadArt(id, Reader(p.Thumbnail));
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
            ["app"] = new JsonObject { ["name"] = label.Name, ["icon"] = label.Icon, ["process"] = label.Process },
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
            var label = LabelFor(s);
            _artRequested = label.Key + "|" + p.Title + "|" + p.Artist + "|" + p.Album;
            await LoadArt(_artRequested, Reader(p.Thumbnail));
        }
        Refresh();
    }

    static Func<Task<byte[]?>>? Reader(IRandomAccessStreamReference? thumb)
    {
        if (thumb == null) return null;
        return async () =>
        {
            using var stream = await thumb.OpenReadAsync();
            if (stream.Size == 0 || stream.Size > 16 * 1024 * 1024) return null;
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
            if (read < bytes.Length) throw new IOException($"cover stream ended at {read} of {bytes.Length} bytes");
            return bytes;
        };
    }

    async Task LoadArt(string key, Func<Task<byte[]?>>? read, bool force = false)
    {
        int token = ++_artToken;
        if (read == null) { SendArt(key, null, force); return; }
        try
        {
            var bytes = await read();
            if (token != _artToken) return;
            if (bytes == null) { SendArt(key, null); return; }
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
            if (token == _artToken) SendArt(key, null);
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
        if (_shownEmbedded != null && EmbeddedCommand != null)
        {
            bool ok = await EmbeddedCommand(_shownEmbedded, name, value);
            if (!ok) Log.Write($"library command {name} found no handler");
            _lastState = "";
            Refresh();
            return;
        }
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

    /// <summary>For the self-test: what each library tab last reported, whatever is on screen.</summary>
    public JsonObject DescribeEmbeddedStates()
    {
        var o = new JsonObject { ["webViewOwners"] = new JsonArray(WebViewOwners().Select(w => (JsonNode)$"{w.Name} ({w.Pid})").ToArray()) };
        foreach (var (service, e) in _embedded)
            o[service] = new JsonObject { ["title"] = e.Title, ["playing"] = e.Playing, ["position"] = e.Position };
        return o;
    }
}
