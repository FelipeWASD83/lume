using System.Diagnostics;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Lume;

/// <summary>A streaming service Lume can show inside its window: its official web player, with the user's login.</summary>
internal sealed record Service(string Id, string Name, string Home, string[] Hosts);

/// <summary>
/// The library tabs. Each service is its own WebView2 (created the first time its tab opens) laid over the page,
/// below Lume's top bar. The sites are the real web players; Lume only injects ui\player-bridge.js, which reports
/// what they play through the standard Media Session API and runs Lume's buttons through the same handlers.
/// Logins and cookies stay in Lume's WebView2 profile, so they survive restarts.
/// </summary>
internal sealed class LibraryViews
{
    public static readonly Service[] Services =
    {
        new("spotify", "Spotify", "https://open.spotify.com/collection/playlists", new[] { "open.spotify.com" }),
        new("apple", "Apple Music", "https://music.apple.com/library/recently-added", new[] { "music.apple.com", "beta.music.apple.com" }),
    };

    readonly Grid _host;
    readonly Func<CoreWebView2Environment?> _environment;
    readonly MediaWatcher _media;
    readonly Dictionary<string, WebView2> _views = new();
    readonly HashSet<string> _opening = new();
    string _current = "now";
    bool _muted;

    public LibraryViews(Grid host, Func<CoreWebView2Environment?> environment, MediaWatcher media, bool muted)
    {
        _host = host;
        _environment = environment;
        _media = media;
        _muted = muted;
        _media.EmbeddedCommand = Command;
    }

    public string Current => _current;

    /// <summary>Whether the tabs wear Lume's colors and font (ui\skins\*.css); changes apply to open tabs at once.</summary>
    public bool Skin
    {
        get => _skin;
        set
        {
            if (_skin == value) return;
            _skin = value;
            foreach (var (id, view) in _views)
            {
                var w = view.CoreWebView2;
                if (w == null) continue;
                _ = w.ExecuteScriptAsync($"window.__lumeSkin && window.__lumeSkin.set({(value ? "true" : "false")})");
                _ = ReplaceSkinScript(id, w);
            }
        }
    }
    bool _skin = true;
    readonly Dictionary<string, string> _skinScriptIds = new();

    /// <summary>Pages opened later (reloads, logins, searches) run the script registered now, with the current value.</summary>
    async Task ReplaceSkinScript(string id, CoreWebView2 w)
    {
        if (_skinScriptIds.Remove(id, out var old)) w.RemoveScriptToExecuteOnDocumentCreated(old);
        var service = Services.FirstOrDefault(s => s.Id == id);
        string skin = service == null ? "" : SkinScript(service);
        if (skin != "") _skinScriptIds[id] = await w.AddScriptToExecuteOnDocumentCreatedAsync(skin);
    }

    /// <summary>The script that adds a service's skin: its CSS with the embedded font, toggled by __lumeSkin.set.</summary>
    string SkinScript(Service service)
    {
        string file = Path.Combine(AppInfo.Folder, "ui", "skins", service.Id + ".css");
        if (!File.Exists(file)) return "";
        string font = "data:font/woff2;base64," + Convert.ToBase64String(
            File.ReadAllBytes(Path.Combine(AppInfo.Folder, "ui", "fonts", "figtree-latin-wght-normal.woff2")));
        string css = File.ReadAllText(file).Replace("__LUME_FONT__", font);
        string json = System.Text.Json.JsonSerializer.Serialize(css);
        return "(() => { if (window.top !== window) return; const css = " + json + "; let on = " + (_skin ? "true" : "false") + ";"
            + " const apply = () => { let s = document.getElementById('lume-skin');"
            + " if (!on) { if (s) s.remove(); return; }"
            + " if (!s) { s = document.createElement('style'); s.id = 'lume-skin'; s.textContent = css; (document.head || document.documentElement).appendChild(s); } };"
            + " window.__lumeSkin = { set(v) { on = v; apply(); } };"
            + " if (document.documentElement) apply(); document.addEventListener('DOMContentLoaded', apply); })();";
    }

    /// <summary>Test mode only: serve this folder under the service's host name instead of the real site.</summary>
    public string? TestFolder { get; init; }

    /// <summary>"now" hides every service; a service id shows that player (opening it the first time).</summary>
    public async Task Show(string id)
    {
        _current = Services.Any(s => s.Id == id) ? id : "now";
        foreach (var (key, view) in _views) view.Visibility = key == _current ? Visibility.Visible : Visibility.Collapsed;
        _host.Visibility = _current == "now" ? Visibility.Collapsed : Visibility.Visible;
        if (_current != "now" && !_views.ContainsKey(_current)) await Open(Services.First(s => s.Id == _current));
        BringToFront();
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);

    /// <summary>
    /// The page and each tab are separate native windows, and WPF leaves their stacking to creation order: the page
    /// would sit on top and hide the tab. The visible tab is raised over the page every time it is shown.
    /// </summary>
    public void BringToFront()
    {
        if (_current == "now" || !_views.TryGetValue(_current, out var view)) return;
        void Raise()
        {
            if (view.Handle != IntPtr.Zero)
                SetWindowPos(view.Handle, IntPtr.Zero /* HWND_TOP */, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 /* NOSIZE NOMOVE NOACTIVATE */);
        }
        Raise();
        // A freshly added tab gets its window a moment later, once WPF lays it out.
        view.Dispatcher.BeginInvoke(Raise, System.Windows.Threading.DispatcherPriority.Loaded);
    }

    /// <summary>Hides the open tab while something of the page (the menu) has to show where the tab sits.</summary>
    public void SetCovered(bool covered) =>
        _host.Visibility = !covered && _current != "now" ? Visibility.Visible : Visibility.Collapsed;

    /// <summary>Opens a service in the background (for tests) or when its tab is first shown.</summary>
    public async Task<WebView2?> Open(Service service, string? url = null)
    {
        if (_views.TryGetValue(service.Id, out var existing)) return existing;
        if (!_opening.Add(service.Id)) return null;
        var env = _environment();
        if (env == null) { _opening.Remove(service.Id); return null; }
        var view = new WebView2
        {
            DefaultBackgroundColor = System.Drawing.Color.FromArgb(0x0b, 0x0b, 0x0d),
            Visibility = service.Id == _current ? Visibility.Visible : Visibility.Collapsed,
        };
        _host.Children.Add(view);
        _views[service.Id] = view;
        try
        {
            await view.EnsureCoreWebView2Async(env);
            var w = view.CoreWebView2;
            w.Settings.AreDefaultContextMenusEnabled = true;
            w.Settings.IsStatusBarEnabled = false;
            w.Settings.AreDevToolsEnabled = AppInfo.IsDevelopmentCopy();
            w.IsMuted = _muted;
            string bridge = File.ReadAllText(Path.Combine(AppInfo.Folder, "ui", "player-bridge.js"));
            await w.AddScriptToExecuteOnDocumentCreatedAsync(bridge);
            await ReplaceSkinScript(service.Id, w);
            if (TestFolder != null)
                w.SetVirtualHostNameToFolderMapping(service.Hosts[0], TestFolder, CoreWebView2HostResourceAccessKind.Allow);
            w.WebMessageReceived += (_, e) => OnMessage(service, view, e);
            w.NewWindowRequested += (_, e) => OpenPopup(e);
            w.FaviconChanged += async (_, _) => await UpdateIcon(service, view);
            w.ProcessFailed += (_, e) =>
            {
                Log.Write($"{service.Id} view process failed: {e.ProcessFailedKind}");
                _media.ClearEmbedded(service.Id);
                if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
                    view.CoreWebView2?.Reload();
            };
            // Leaving the player (a login page, a help link) means its last report no longer holds.
            w.SourceChanged += (_, _) =>
            {
                if (!Uri.TryCreate(w.Source, UriKind.Absolute, out var u) || !service.Hosts.Contains(u.Host, StringComparer.OrdinalIgnoreCase))
                    _media.ClearEmbedded(service.Id);
            };
            w.Navigate(url ?? service.Home);
        }
        catch (Exception e)
        {
            // Let the tab try again next time instead of staying blank.
            Log.Write($"{service.Id} view did not open: {e.Message}");
            _views.Remove(service.Id);
            _host.Children.Remove(view);
            try { view.Dispose(); } catch { }
            view = null!;
        }
        finally { _opening.Remove(service.Id); }
        return view;
    }

    /// <summary>The browser engine behind every tab died: drop the tabs; they reopen on a fresh engine when shown.</summary>
    public void Reset()
    {
        foreach (var view in _views.Values)
        {
            _host.Children.Remove(view);
            try { view.Dispose(); } catch { }
        }
        _views.Clear();
        _opening.Clear();
        _media.ClearEmbedded();
    }

    public WebView2? View(string id) => _views.TryGetValue(id, out var v) ? v : null;

    void OnMessage(Service service, WebView2 view, CoreWebView2WebMessageReceivedEventArgs e)
    {
        // Only the service's own pages may report, and only the "player" shape is read; nothing else is trusted.
        if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var src) || src.Scheme != "https"
            || !service.Hosts.Contains(src.Host, StringComparer.OrdinalIgnoreCase)) return;
        JsonNode? m;
        try { m = JsonNode.Parse(e.WebMessageAsJson); }
        catch { return; }
        if (m?["type"]?.GetValue<string>() != "player" || m["state"] is not JsonObject s) return;
        double? Num(string k) => s[k] is JsonValue v && v.TryGetValue(out double d) && double.IsFinite(d) ? d : null;
        string Str(string k, int max = 300) { var t = s[k] is JsonValue v && v.TryGetValue(out string? x) ? x ?? "" : ""; return t.Length > max ? t[..max] : t; }
        bool Bool(string k) => s[k] is JsonValue v && v.TryGetValue(out bool b) && b;
        string art = Str("art", 2000);
        if (!art.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) art = "";
        _media.SetEmbedded(new EmbeddedState(
            service.Id, service.Name, Str("title"), Str("artist"), Str("album"), art == "" ? null : art,
            Bool("playing"), Num("position"), Num("duration"), Num("rate") ?? 1, (long)(Num("at") ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()),
            Bool("canPlay"), Bool("canNext"), Bool("canPrev"), Bool("canSeek"), ReadQueue(s["queue"])));
    }

    /// <summary>Up to 60 queue entries, each with only the fields the page shows and an https cover.</summary>
    static JsonArray? ReadQueue(JsonNode? node)
    {
        if (node is not JsonArray list) return null;
        var queue = new JsonArray();
        foreach (var n in list.Take(60))
        {
            if (n is not JsonObject q) continue;
            string Text(string k) { var t = q[k] is JsonValue v && v.TryGetValue(out string? x) ? x ?? "" : ""; return t.Length > 300 ? t[..300] : t; }
            int index = q["index"] is JsonValue iv && iv.TryGetValue(out int i) ? i : -1;
            if (index < 0) continue;
            string art = Text("art");
            queue.Add(new JsonObject
            {
                ["index"] = index,
                ["title"] = Text("title"),
                ["artist"] = Text("artist"),
                ["art"] = art.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ? art : null,
                ["current"] = q["current"] is JsonValue cv && cv.TryGetValue(out bool c) && c,
            });
        }
        return queue;
    }

    /// <summary>Shows a tab on a page of its own service (a search from the history, Spotify's queue).</summary>
    public async Task OpenUrl(string id, string url)
    {
        var service = Services.FirstOrDefault(s => s.Id == id);
        if (service == null || !Uri.TryCreate(url, UriKind.Absolute, out var u) || u.Scheme != "https"
            || !service.Hosts.Contains(u.Host, StringComparer.OrdinalIgnoreCase)) return;
        await Show(id);
        var view = View(id) ?? await Open(service, url);
        if (view?.CoreWebView2 != null && view.CoreWebView2.Source != url) view.CoreWebView2.Navigate(url);
    }

    async Task UpdateIcon(Service service, WebView2 view)
    {
        try
        {
            using var stream = await view.CoreWebView2.GetFaviconAsync(CoreWebView2FaviconImageFormat.Png);
            using var ms = new MemoryStream();
            await stream.CopyToAsync(ms);
            if (ms.Length > 0) _media.SetServiceIcon(service.Id, "data:image/png;base64," + Convert.ToBase64String(ms.ToArray()));
        }
        catch (Exception e) { Log.Write($"{service.Id} icon: {e.Message}"); }
    }

    async Task<bool> Command(string service, string action, double value)
    {
        var view = View(service);
        if (view?.CoreWebView2 == null) return false;
        string script = $"window.__lumeBridge ? window.__lumeBridge.act({System.Text.Json.JsonSerializer.Serialize(action)}, {value.ToString(System.Globalization.CultureInfo.InvariantCulture)}) : false";
        try { return (await view.CoreWebView2.ExecuteScriptAsync(script)) == "true"; }
        catch (Exception e) { Log.Write($"{service} {action}: {e.Message}"); return false; }
    }

    /// <summary>Sign-in pages (Apple ID, "continue with...") open as their own small window, sharing the login.</summary>
    void OpenPopup(CoreWebView2NewWindowRequestedEventArgs e)
    {
        var env = _environment();
        if (env == null) { e.Handled = true; return; }
        var deferral = e.GetDeferral();
        var popup = new Window
        {
            Title = "Lume",
            Width = e.WindowFeatures.HasSize ? Math.Max(420, e.WindowFeatures.Width) : 520,
            Height = e.WindowFeatures.HasSize ? Math.Max(520, e.WindowFeatures.Height) : 720,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Owner = Application.Current.MainWindow,
            Background = new SolidColorBrush(Color.FromRgb(0x0b, 0x0b, 0x0d)),
        };
        var view = new WebView2();
        popup.Content = view;
        popup.Show();
        _ = Attach();

        async Task Attach()
        {
            try
            {
                await view.EnsureCoreWebView2Async(env);
                view.CoreWebView2.Settings.AreDevToolsEnabled = AppInfo.IsDevelopmentCopy();
                view.CoreWebView2.NewWindowRequested += (_, inner) => OpenPopup(inner);
                view.CoreWebView2.WindowCloseRequested += (_, _) => popup.Close();
                view.CoreWebView2.DocumentTitleChanged += (_, _) => popup.Title = view.CoreWebView2.DocumentTitle;
                e.NewWindow = view.CoreWebView2;
                e.Handled = true;
            }
            catch (Exception ex)
            {
                Log.Write("popup: " + ex.Message);
                e.Handled = true;
                popup.Close();
            }
            finally { deferral.Complete(); }
        }
        popup.Closed += (_, _) => view.Dispose();
    }

    /// <summary>Every process that belongs to Lume's own WebView2 browsers (their audio is the embedded player's).</summary>
    public static bool IsOwnProcess(int pid, int browserPid)
    {
        for (int i = 0, p = pid; i < 4 && p > 0; i++)
        {
            if (p == browserPid || p == Environment.ProcessId) return true;
            p = ProcessTree.Parent(p);
        }
        return false;
    }
}

/// <summary>Parent process lookup (NtQueryInformationProcess), cached for a few seconds.</summary>
internal static class ProcessTree
{
    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    struct BasicInfo { public IntPtr Reserved1, PebBase, Reserved2a, Reserved2b, UniqueId, ParentId; }

    [System.Runtime.InteropServices.DllImport("ntdll.dll")]
    static extern int NtQueryInformationProcess(IntPtr process, int infoClass, ref BasicInfo info, int size, out int returned);

    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern IntPtr OpenProcess(int access, bool inherit, int pid);

    [System.Runtime.InteropServices.DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    static readonly Dictionary<int, (int parent, long at)> Cache = new();
    static readonly Dictionary<int, (string name, long at)> Names = new();

    /// <summary>The process name for a pid ("" when it is gone), cached for a few seconds.</summary>
    public static string Name(int pid)
    {
        long now = Environment.TickCount64;
        lock (Gate)
            if (Names.TryGetValue(pid, out var hit) && now - hit.at < 10_000) return hit.name;
        string name;
        try { using var p = Process.GetProcessById(pid); name = p.ProcessName; }
        catch { name = ""; }
        lock (Gate)
        {
            if (Names.Count > 512) Names.Clear();
            Names[pid] = (name, now);
        }
        return name;
    }
    static readonly object Gate = new();

    public static int Parent(int pid)
    {
        long now = Environment.TickCount64;
        lock (Gate)
            if (Cache.TryGetValue(pid, out var hit) && now - hit.at < 10_000) return hit.parent;
        int parent = 0;
        IntPtr handle = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
        if (handle != IntPtr.Zero)
        {
            var info = new BasicInfo();
            if (NtQueryInformationProcess(handle, 0, ref info, System.Runtime.InteropServices.Marshal.SizeOf<BasicInfo>(), out _) == 0)
                parent = info.ParentId.ToInt32();
            CloseHandle(handle);
        }
        lock (Gate)
        {
            if (Cache.Count > 512) Cache.Clear();
            Cache[pid] = (parent, now);
        }
        return parent;
    }
}
