using System.Text.Json;
using System.Text.Json.Nodes;

namespace Lume;

/// <summary>Where things live: the app folder, the user's data folders, the version and the log.</summary>
internal static class AppInfo
{
    public static readonly string Folder = AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);

    // LUME_HOME moves every data folder somewhere else, so tests never touch the real config.
    static readonly string? TestHome = Environment.GetEnvironmentVariable("LUME_HOME");

    public static string Roaming { get; } = Ensure(TestHome != null ? Path.Combine(TestHome, "roaming")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Lume"));

    public static string Local { get; } = Ensure(TestHome != null ? Path.Combine(TestHome, "local")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Lume"));

    public static string WebViewData => Ensure(Path.Combine(Local, "webview"));
    public static string UpdateFolder => Ensure(Path.Combine(Local, "update"));
    public static string ConfigFile => Path.Combine(Roaming, "config.json");

    public static readonly string InstallFolder =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Lume");

    /// <summary>Running from inside the project checkout (a .git above): updates come from git, not from here.</summary>
    public static bool IsDevelopmentCopy()
    {
        var d = new DirectoryInfo(Folder);
        while (d != null)
        {
            if (Directory.Exists(Path.Combine(d.FullName, ".git"))) return true;
            d = d.Parent;
        }
        return false;
    }

    public static (string version, string repository) VersionInfo()
    {
        try
        {
            var j = JsonNode.Parse(File.ReadAllText(Path.Combine(Folder, "version.json")));
            return (j?["version"]?.GetValue<string>() ?? "0.0.0", j?["repository"]?.GetValue<string>() ?? "");
        }
        catch { return ("0.0.0", ""); }
    }

    static string Ensure(string dir)
    {
        Directory.CreateDirectory(dir);
        return dir;
    }
}

internal static class Log
{
    static readonly object Gate = new();

    public static void Write(string message)
    {
        try
        {
            lock (Gate)
            {
                var file = Path.Combine(AppInfo.Local, "lume.log");
                if (File.Exists(file) && new FileInfo(file).Length > 512 * 1024) File.Delete(file);
                File.AppendAllText(file, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {message}{Environment.NewLine}");
            }
        }
        catch { }
    }
}

/// <summary>The few things remembered between runs: where the window was and how big.</summary>
internal sealed class Config
{
    public double Left { get; set; } = double.NaN;
    public double Top { get; set; } = double.NaN;
    public double Width { get; set; } = 440;
    public double Height { get; set; } = 720;
    public bool Maximized { get; set; }

    /// <summary>The settings the page edits (language, light, spectrum...); stored as the page sends them.</summary>
    public JsonObject? Settings { get; set; }

    static readonly JsonSerializerOptions Options = new()
    {
        WriteIndented = true,
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.AllowNamedFloatingPointLiterals,
    };

    public static Config Load()
    {
        try
        {
            if (File.Exists(AppInfo.ConfigFile))
                return JsonSerializer.Deserialize<Config>(File.ReadAllText(AppInfo.ConfigFile), Options) ?? new Config();
        }
        catch (Exception e) { Log.Write("config unreadable: " + e.Message); }
        return new Config();
    }

    public void Save()
    {
        try { File.WriteAllText(AppInfo.ConfigFile, JsonSerializer.Serialize(this, Options)); }
        catch (Exception e) { Log.Write("config not saved: " + e.Message); }
    }
}
