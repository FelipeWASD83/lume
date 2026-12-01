using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Lume;

/// <summary>Options for the automated screenshot mode (Lume.exe --capture out.png ...).</summary>
internal sealed record CaptureOptions(string Png, int Width, int Height, string? Demo, double WaitSeconds, string Report,
    string? Library = null, string? LibraryUrl = null, string? FakeLibrary = null, string? Act = null, string? LibraryEval = null);

/// <summary>
/// The player window: a frameless WPF window (Windows 11 rounds the corners and draws the shadow) holding a WebView2
/// that shows ui\. The page draws everything; this side feeds it the media state and the audio spectrum and carries
/// out the buttons. A thin rim around the page belongs to the window itself, so the edges still resize it.
/// </summary>
internal sealed class MainWindow : Window
{
    static readonly Color Background0 = Color.FromRgb(0x0b, 0x0b, 0x0d);
    const double Rim = 5;

    WebView2 _web;
    int _restarts;
    readonly Border _root;
    readonly Grid _stack = new();
    // The library tabs sit over the page, below its 44 px top bar (the page keeps drawing the bar and its tabs).
    readonly Grid _libraryHost = new() { Margin = new Thickness(0, 44, 0, 0), Visibility = Visibility.Collapsed };
    CoreWebView2Environment? _env;
    LibraryViews? _library;
    readonly HistoryStore _history = new();
    bool _historyOn = true;
    readonly Config _config;
    readonly CaptureOptions? _capture;
    readonly string? _postUpdateMarker;
    readonly bool _updateFailed;
    readonly Dictionary<string, string> _lastByType = new();
    MediaWatcher? _media;
    AudioEngine? _audio;
    bool _pageReady;
    volatile bool _closed;
    volatile bool _minimized;

    public MainWindow(CaptureOptions? capture, string? postUpdateMarker, bool updateFailed)
    {
        _capture = capture;
        _postUpdateMarker = postUpdateMarker;
        _updateFailed = updateFailed;
        _config = Config.Load(); // in capture mode LUME_HOME points it at the test profile

        Title = "Lume";
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.CanResize;
        Background = new SolidColorBrush(Background0);
        MinWidth = 320;
        MinHeight = 420;
        UseLayoutRounding = true;
        WindowChrome.SetWindowChrome(this, new WindowChrome
        {
            CaptionHeight = 0,
            ResizeBorderThickness = new Thickness(Rim),
            GlassFrameThickness = new Thickness(0, 0, 0, 1),
            CornerRadius = new CornerRadius(0),
            UseAeroCaptionButtons = false,
        });
        var icon = Path.Combine(AppInfo.Folder, "icon.ico");
        if (File.Exists(icon)) Icon = BitmapFrame.Create(new Uri(icon));

        if (capture != null)
        {
            // Far off screen, never focused: the screenshot mode must not get in the way of whoever is at the PC.
            WindowStartupLocation = WindowStartupLocation.Manual;
            ShowActivated = false;
            ShowInTaskbar = false;
            Width = capture.Width + 2 * Rim;
            Height = capture.Height + 2 * Rim;
            Left = -30000;
            Top = -30000;
        }
        else PlaceFromConfig();

        _web = new WebView2 { DefaultBackgroundColor = System.Drawing.Color.FromArgb(0x0b, 0x0b, 0x0d) };
        _stack.Children.Add(_web);
        _stack.Children.Add(_libraryHost);
        _root = new Border { Padding = new Thickness(Rim), Background = new SolidColorBrush(Background0), Child = _stack };
        Content = _root;

        SourceInitialized += (_, _) =>
        {
            StyleFrame();
            if (_capture != null)
            {
                // The capture size is in screen pixels, like the monitors it stands for.
                var dpi = VisualTreeHelper.GetDpi(this);
                Width = _capture.Width / dpi.DpiScaleX + 2 * Rim;
                Height = _capture.Height / dpi.DpiScaleY + 2 * Rim;
            }
        };
        Loaded += async (_, _) => await Start();
        StateChanged += (_, _) =>
        {
            _minimized = WindowState == WindowState.Minimized;
            // A maximized frameless window hangs a few pixels past the screen edge; pad them back in.
            _root.Padding = new Thickness(WindowState == WindowState.Maximized ? 8 : Rim);
        };
        Closing += (_, _) => SaveConfig();
        Closed += (_, _) =>
        {
            _closed = true;
            _audio?.Dispose();
            _web.Dispose();
        };
    }

    void PlaceFromConfig()
    {
        var area = SystemParameters.WorkArea;
        Width = Math.Clamp(_config.Width, MinWidth, Math.Max(MinWidth, SystemParameters.VirtualScreenWidth));
        Height = Math.Clamp(_config.Height, MinHeight, Math.Max(MinHeight, SystemParameters.VirtualScreenHeight));
        WindowStartupLocation = WindowStartupLocation.Manual;
        double left = _config.Left, top = _config.Top;
        bool visible = !double.IsNaN(left) && !double.IsNaN(top)
            && left + 80 > SystemParameters.VirtualScreenLeft
            && top + 40 > SystemParameters.VirtualScreenTop
            && left + 80 < SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth
            && top + 40 < SystemParameters.VirtualScreenTop + SystemParameters.VirtualScreenHeight;
        if (!visible)
        {
            left = area.Left + (area.Width - Width) / 2;
            top = area.Top + (area.Height - Height) / 2;
        }
        Left = left;
        Top = top;
        if (_config.Maximized) WindowState = WindowState.Maximized;
    }

    void SaveConfig()
    {
        if (_capture != null) return;
        var r = RestoreBounds;
        if (!r.IsEmpty && WindowState != WindowState.Minimized)
        {
            _config.Left = r.Left;
            _config.Top = r.Top;
            _config.Width = r.Width;
            _config.Height = r.Height;
        }
        _config.Maximized = WindowState == WindowState.Maximized;
        _config.Save();
    }

    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    void StyleFrame()
    {
        var h = new WindowInteropHelper(this).Handle;
        int on = 1, round = 2, border = 0x001d1b1b; // COLORREF is 0x00BBGGRR
        DwmSetWindowAttribute(h, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, ref on, sizeof(int));
        DwmSetWindowAttribute(h, 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, ref round, sizeof(int));
        DwmSetWindowAttribute(h, 34 /* DWMWA_BORDER_COLOR */, ref border, sizeof(int));
    }

    async Task Start()
    {
        if (!await OpenPage()) return;
        if (_capture?.Demo != null) return;
        _media = new MediaWatcher(Dispatcher, Send);
        _media.IsOwnProcess = pid => LibraryViews.IsOwnProcess(pid, BrowserPid());
        _library = new LibraryViews(_libraryHost, () => _env, _media, muted: _capture != null) { TestFolder = _capture?.FakeLibrary };
        ApplySettings();
        _audio = new AudioEngine(OnBands, apps => _media.SetAudibleApps(apps));
        _audio.Start();
        await _media.StartAsync();
    }

    /// <summary>
    /// The browser engine behind the page died (it happens, rarely): a dead WebView2 cannot come back, so a fresh one
    /// takes its place. The media and audio side keep running and refill it once the page says it is ready.
    /// </summary>
    async void RecreateWebView()
    {
        if (_closed || ++_restarts > 5) return;
        _pageReady = false;
        // A dead browser's environment is not reused: the page and the tabs start on a fresh one.
        _env = null;
        _library?.Reset();
        var old = _web;
        _web = new WebView2 { DefaultBackgroundColor = System.Drawing.Color.FromArgb(0x0b, 0x0b, 0x0d) };
        _stack.Children.Remove(old);
        _stack.Children.Insert(0, _web);
        try { old.Dispose(); } catch { }
        await Task.Delay(500);
        await OpenPage();
    }

    async Task<bool> OpenPage()
    {
        try
        {
            var options = new CoreWebView2EnvironmentOptions();
            if (_capture != null)
                // Off screen, Chromium would think the window is hidden and stop drawing.
                options.AdditionalBrowserArguments = "--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --autoplay-policy=no-user-gesture-required";
            var env = _env ??= await CoreWebView2Environment.CreateAsync(null, AppInfo.WebViewData, options);
            await _web.EnsureCoreWebView2Async(env);
            var w = _web.CoreWebView2;
            bool dev = AppInfo.IsDevelopmentCopy();
            w.Settings.AreDevToolsEnabled = dev;
            w.Settings.AreDefaultContextMenusEnabled = false;
            w.Settings.IsZoomControlEnabled = false;
            w.Settings.IsPinchZoomEnabled = false;
            w.Settings.IsStatusBarEnabled = false;
            w.Settings.AreBrowserAcceleratorKeysEnabled = dev;
            w.Settings.IsSwipeNavigationEnabled = false;
            // Lets the page mark its top bar with "app-region: drag", so it moves and snaps like a title bar.
            w.Settings.IsNonClientRegionSupportEnabled = true;
            w.SetVirtualHostNameToFolderMapping("lume.local", Path.Combine(AppInfo.Folder, "ui"), CoreWebView2HostResourceAccessKind.Allow);
            w.WebMessageReceived += (_, e) => OnPageMessage(e.WebMessageAsJson);
            w.NewWindowRequested += (_, e) => e.Handled = true;
            w.ProcessFailed += (_, e) =>
            {
                Log.Write($"WebView2 process failed: {e.ProcessFailedKind} {e.Reason} exit {e.ExitCode} {e.ProcessDescription}");
                if (_capture != null || _closed) return;
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) Dispatcher.BeginInvoke(RecreateWebView);
                else if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
                    Dispatcher.BeginInvoke(() => { _pageReady = false; _web.CoreWebView2?.Reload(); });
            };
            w.Navigate("https://lume.local/index.html" + (_capture?.Demo != null ? "?demo=" + Uri.EscapeDataString(_capture.Demo) : ""));
        }
        catch (Exception e)
        {
            Log.Write("WebView2 did not open: " + e);
            if (_capture != null) { Environment.ExitCode = 3; Close(); return false; }
            MessageBox.Show(this, "WebView2 (Microsoft Edge) did not respond, so Lume cannot draw its window.\n\n" + e.Message,
                "Lume", MessageBoxButton.OK, MessageBoxImage.Warning);
            Close();
            return false;
        }
        return true;
    }

    /// <summary>What of the settings Lume.exe itself acts on: always on top, ignored apps, history on or off.</summary>
    void ApplySettings()
    {
        var s = _config.Settings;
        bool Flag(string k, bool fallback) => s?[k] is JsonValue v && v.TryGetValue(out bool b) ? b : fallback;
        if (_capture == null) Topmost = Flag("alwaysOnTop", false);
        _historyOn = Flag("history", true);
        if (_library != null) _library.Skin = Flag("serviceSkin", true);
        if (_media != null)
        {
            var ignored = s?["ignored"] is JsonArray list
                ? list.Select(n => n is JsonValue v && v.TryGetValue(out string? t) ? AppIdentity.Normalize(t ?? "") : "").Where(t => t.Length >= 3).ToList()
                : new List<string> { "fundovivo", "wallpaper32", "wallpaper64", "lively" };
            _media.Ignored = ignored;
        }
    }

    int BrowserPid()
    {
        try { return (int)(_web.CoreWebView2?.BrowserProcessId ?? 0); }
        catch { return 0; }
    }

    void OnBands(float[] bands, float level)
    {
        if (_minimized || !_pageReady || _closed) return;
        var sb = new StringBuilder(64 * 6 + 40);
        sb.Append("{\"type\":\"audio\",\"l\":").Append(level.ToString("0.####", CultureInfo.InvariantCulture)).Append(",\"b\":[");
        for (int i = 0; i < bands.Length; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append(bands[i].ToString("0.###", CultureInfo.InvariantCulture));
        }
        sb.Append("]}");
        string json = sb.ToString();
        Dispatcher.BeginInvoke(() => { if (!_closed) _web.CoreWebView2?.PostWebMessageAsJson(json); });
    }

    /// <summary>Sends a message to the page and remembers the last one of each type, for when the page reloads.</summary>
    void Send(string json)
    {
        try
        {
            var type = JsonNode.Parse(json)?["type"]?.GetValue<string>() ?? "";
            _lastByType[type] = json;
        }
        catch { }
        if (_pageReady && !_closed) _web.CoreWebView2?.PostWebMessageAsJson(json);
    }

    async void OnPageMessage(string json)
    {
        JsonNode? m;
        try { m = JsonNode.Parse(json); }
        catch { return; }
        string type = m?["type"]?.GetValue<string>() ?? "";
        switch (type)
        {
            case "ready":
                _pageReady = true;
                var (version, _) = AppInfo.VersionInfo();
                _web.CoreWebView2.PostWebMessageAsJson(new JsonObject
                {
                    ["type"] = "about",
                    ["version"] = version,
                    ["updateFailed"] = _updateFailed,
                    ["settings"] = _config.Settings?.DeepClone(),
                }.ToJsonString());
                foreach (var t in new[] { "media", "art" })
                    if (_lastByType.TryGetValue(t, out var last)) _web.CoreWebView2.PostWebMessageAsJson(last);
                if (_library != null)
                {
                    // A reloaded page starts on "now playing"; tell it which tab is really open and uncover it.
                    _library.SetCovered(false);
                    _ = _library.Show(_library.Current); // reopens the tab if a browser restart dropped it
                    _web.CoreWebView2.PostWebMessageAsJson(new JsonObject { ["type"] = "view", ["name"] = _library.Current }.ToJsonString());
                }
                if (_postUpdateMarker != null)
                    try { File.WriteAllText(_postUpdateMarker, version); } catch (Exception e) { Log.Write("marker: " + e.Message); }
                if (_capture != null) _ = CaptureAndClose();
                break;
            case "settings":
                if (m?["settings"] is JsonObject incoming && incoming.ToJsonString().Length < 20_000)
                {
                    _config.Settings = (JsonObject)incoming.DeepClone();
                    if (_capture == null) _config.Save();
                    ApplySettings();
                }
                break;
            case "history-add":
                if (_historyOn) _history.Add(m?["item"]);
                break;
            case "history-get":
                _web.CoreWebView2.PostWebMessageAsJson(new JsonObject { ["type"] = "history", ["items"] = _history.ToJson() }.ToJsonString());
                break;
            case "history-clear":
                _history.Clear();
                break;
            case "open-in":
                if (_library != null) await _library.OpenUrl(m?["service"]?.GetValue<string>() ?? "", m?["url"]?.GetValue<string>() ?? "");
                break;
            case "overlay":
                _library?.SetCovered(m?["open"]?.GetValue<bool>() == true);
                _library?.BringToFront();
                break;
            case "view":
                if (_library != null) await _library.Show(m?["name"]?.GetValue<string>() ?? "now");
                break;
            case "cmd":
                if (_media != null)
                    await _media.Command(m?["name"]?.GetValue<string>() ?? "", m?["value"]?.GetValue<double>() ?? 0);
                break;
            case "window":
                switch (m?["action"]?.GetValue<string>())
                {
                    case "minimize": WindowState = WindowState.Minimized; break;
                    case "maximize": WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized; break;
                    case "close": Close(); break;
                }
                break;
            case "update-check":
                _web.CoreWebView2.PostWebMessageAsJson((await Updater.Check()).ToJsonString());
                break;
            case "update-install":
                await InstallUpdate();
                break;
        }
    }

    async Task InstallUpdate()
    {
        void Status(string step, string? error = null) =>
            _web.CoreWebView2?.PostWebMessageAsJson(new JsonObject { ["type"] = "update-status", ["step"] = step, ["error"] = error }.ToJsonString());
        try
        {
            Status("downloading");
            var (folder, version) = await Updater.Download();
            Status("restarting");
            Updater.HandOver(folder, version);
            SaveConfig();
            Application.Current.Shutdown();
        }
        catch (UpdateException e) { Status("failed", e.Code); }
        catch (Exception e)
        {
            Log.Write("update: " + e);
            Status("failed", "offline");
        }
    }

    /// <summary>The screenshot mode: waits, saves the page as PNG, writes the measured frame rate and closes.</summary>
    async Task CaptureAndClose()
    {
        var c = _capture!;
        WebView2? shot = null;
        if (c.Library != null && _library != null)
        {
            var service = LibraryViews.Services.FirstOrDefault(x => x.Id == c.Library);
            if (service != null)
            {
                shot = await _library.Open(service, c.LibraryUrl);
                await _library.Show(service.Id);
                _web.CoreWebView2?.PostWebMessageAsJson(new JsonObject { ["type"] = "view", ["name"] = service.Id }.ToJsonString());
            }
        }
        await Task.Delay(TimeSpan.FromSeconds(c.WaitSeconds));
        var report = new JsonObject();
        if (c.Act != null && _media != null)
        {
            // Press one of Lume's buttons the way the page does, then give the player a moment to answer.
            report["stateBeforeAct"] = JsonNode.Parse(_media.LastState == "" ? "null" : _media.LastState);
            var parts = c.Act.Split(':');
            await _media.Command(parts[0], parts.Length > 1 ? double.Parse(parts[1], System.Globalization.CultureInfo.InvariantCulture) : 0);
            await Task.Delay(1500);
        }
        try
        {
            if (shot != null)
            {
                var top = new WindowInteropHelper(this).Handle;
                report["children"] = WindowProbe.Children(top);
                WindowProbe.Save(top, Path.ChangeExtension(c.Png, ".window.png"));
            }
            if (shot?.CoreWebView2 != null && c.LibraryEval != null)
            {
                // test mode: run a script file inside the tab and keep what it returns (JSON)
                string result = await shot.CoreWebView2.ExecuteScriptAsync(File.ReadAllText(c.LibraryEval));
                try { report["eval"] = JsonNode.Parse(result); } catch { report["eval"] = result; }
            }
            if (shot?.CoreWebView2 != null)
            {
                report["libraryUrl"] = shot.CoreWebView2.Source;
                report["libraryTitle"] = shot.CoreWebView2.DocumentTitle;
                await using (var lib = File.Create(Path.ChangeExtension(c.Png, ".library.png")))
                    await shot.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, lib);
            }
            string fps = await _web.CoreWebView2!.ExecuteScriptAsync("JSON.stringify(window.lumeStats ? window.lumeStats() : null)");
            report["stats"] = JsonNode.Parse(JsonNode.Parse(fps)?.GetValue<string>() ?? "null");
            if (_media != null) report["sessions"] = await _media.DescribeAll();
            if (_media != null) report["embedded"] = _media.DescribeEmbeddedStates();
            if (_media != null) report["state"] = JsonNode.Parse(_media.LastState == "" ? "null" : _media.LastState);
            await using (var file = File.Create(c.Png))
                await _web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
            report["png"] = c.Png;
            Environment.ExitCode = 0;
        }
        catch (Exception e)
        {
            report["error"] = e.ToString();
            Environment.ExitCode = 4;
        }
        File.WriteAllText(c.Report, report.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }));
        Close();
    }
}
