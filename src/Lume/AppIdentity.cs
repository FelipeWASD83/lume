using System.Diagnostics;
using System.Text;


namespace Lume;

/// <summary>A friendly name and a small icon for the app behind a media session or an audio session.</summary>
internal sealed record AppLabel(string Name, string? Icon, string Key, string Process);

internal static class AppIdentity
{
    static readonly Dictionary<string, AppLabel> Cache = new(StringComparer.OrdinalIgnoreCase);

    // The media session id of a few common apps is not their process name.
    static readonly Dictionary<string, string> KnownIds = new(StringComparer.OrdinalIgnoreCase)
    {
        ["308046B0AF4A39CB"] = "firefox",
        ["MSEdge"] = "msedge",
        ["Chrome"] = "chrome",
        ["Brave"] = "brave",
        ["Opera"] = "opera",
        ["Spotify.exe"] = "spotify",
        ["SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"] = "spotify",
        ["Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic"] = "Microsoft.Media.Player",
    };

    /// <summary>Letters and digits only, lower case: what two names are compared by.</summary>
    public static string Normalize(string s)
    {
        var b = new StringBuilder();
        foreach (char c in s) if (char.IsLetterOrDigit(c)) b.Append(char.ToLowerInvariant(c));
        return b.ToString();
    }

    /// <summary>For a media session: tries the Start menu entry of the app id, then a running process.</summary>
    public static AppLabel ForMediaSession(string aumid)
    {
        if (Cache.TryGetValue("m:" + aumid, out var cached)) return cached;
        string? name = null, icon = null;
        string processName = KnownIds.TryGetValue(aumid, out var known) ? known
            : Path.GetFileNameWithoutExtension(aumid.Split('!')[0]);

        try
        {
            var info = Windows.ApplicationModel.AppInfo.GetFromAppUserModelId(aumid);
            name = info?.DisplayInfo?.DisplayName;
        }
        catch { }

        var process = FindProcess(processName);
        if (process != null)
        {
            var fromProcess = ForProcess(process.Id, process.ProcessName);
            name ??= fromProcess.Name;
            icon = fromProcess.Icon;
            processName = process.ProcessName;
            process.Dispose();
        }
        if (string.IsNullOrWhiteSpace(name)) name = Prettify(processName);
        var label = new AppLabel(name!, icon, Normalize(processName), processName);
        Cache["m:" + aumid] = label;
        return label;
    }

    /// <summary>For an audio session: the program's own description ("Brave Browser") and its icon.</summary>
    public static AppLabel ForProcess(int pid, string processName)
    {
        if (Cache.TryGetValue("p:" + processName, out var cached)) return cached;
        string? name = null, icon = null;
        try
        {
            using var p = Process.GetProcessById(pid);
            string? path = p.MainModule?.FileName;
            if (path != null)
            {
                name = FileVersionInfo.GetVersionInfo(path).FileDescription;
                icon = IconDataUrl(path);
            }
        }
        catch { }
        if (string.IsNullOrWhiteSpace(name)) name = Prettify(processName);
        var label = new AppLabel(name!.Trim(), icon, Normalize(processName), processName);
        Cache["p:" + processName] = label;
        return label;
    }

    static Process? FindProcess(string name)
    {
        try
        {
            var all = Process.GetProcessesByName(name);
            // Browsers run many processes; the one with a window carries the real executable path just the same.
            var pick = all.FirstOrDefault(p => p.MainWindowHandle != IntPtr.Zero) ?? all.FirstOrDefault();
            foreach (var p in all) if (p != pick) p.Dispose();
            return pick;
        }
        catch { return null; }
    }

    static string? IconDataUrl(string exePath)
    {
        try
        {
            using var icon = System.Drawing.Icon.ExtractAssociatedIcon(exePath);
            if (icon == null) return null;
            using var bmp = icon.ToBitmap();
            using var ms = new MemoryStream();
            bmp.Save(ms, System.Drawing.Imaging.ImageFormat.Png);
            return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
        }
        catch { return null; }
    }

    static string Prettify(string s)
    {
        s = s.Replace(".exe", "", StringComparison.OrdinalIgnoreCase);
        if (s.Length == 0) return "?";
        return char.ToUpperInvariant(s[0]) + s[1..];
    }
}
