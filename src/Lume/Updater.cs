using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace Lume;

/// <summary>
/// Updates from the GitHub releases, following the Clave model: checks the newest release, downloads the .zip,
/// verifies its SHA-256 and hands the swap to tools\update.ps1, which waits for Lume to close, keeps the current
/// version, swaps the folder and starts the new one. If the new one gives no sign of life in 25 s, the script puts
/// the previous one back. The user's data (%APPDATA%\Lume, %LOCALAPPDATA%\Lume) is never in the package.
/// </summary>
internal static class Updater
{
    static int[] Parts(string v)
    {
        var p = (v ?? "0").TrimStart('v', 'V').Split('.')
            .Select(x => int.TryParse(new string(x.TakeWhile(char.IsDigit).ToArray()), out var n) ? n : 0).ToList();
        while (p.Count < 3) p.Add(0);
        return p.Take(3).ToArray();
    }

    public static bool IsNewer(string a, string b)
    {
        var x = Parts(a);
        var y = Parts(b);
        for (int i = 0; i < 3; i++) if (x[i] != y[i]) return x[i] > y[i];
        return false;
    }

    static HttpClient Client(string version)
    {
        var c = new HttpClient { Timeout = TimeSpan.FromSeconds(120) };
        c.DefaultRequestHeaders.UserAgent.ParseAdd($"Lume/{version}");
        c.DefaultRequestHeaders.Add("X-GitHub-Api-Version", "2022-11-28");
        return c;
    }

    /// <summary>The answer goes to the page as is; "error" holds a code the page translates.</summary>
    public static async Task<JsonObject> Check()
    {
        var (current, repo) = AppInfo.VersionInfo();
        var r = new JsonObject { ["type"] = "update", ["current"] = current, ["dev"] = AppInfo.IsDevelopmentCopy() };
        if (string.IsNullOrEmpty(repo)) { r["error"] = "no-repo"; return r; }
        try
        {
            using var http = Client(current);
            http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
            using var resp = await http.GetAsync($"https://api.github.com/repos/{repo}/releases/latest");
            if ((int)resp.StatusCode == 404) { r["error"] = "no-release"; return r; }
            if (!resp.IsSuccessStatusCode) { r["error"] = "http"; r["detail"] = (int)resp.StatusCode; return r; }
            var rel = JsonNode.Parse(await resp.Content.ReadAsStringAsync())!;
            var latest = (rel["tag_name"]?.GetValue<string>() ?? "").TrimStart('v', 'V');
            var asset = rel["assets"]?.AsArray().FirstOrDefault(a => (a?["name"]?.GetValue<string>() ?? "").EndsWith(".zip"));
            r["latest"] = latest;
            r["newer"] = IsNewer(latest, current);
            r["notes"] = rel["body"]?.GetValue<string>() ?? "";
            if (asset != null)
            {
                r["url"] = asset["browser_download_url"]?.GetValue<string>();
                r["digest"] = asset["digest"]?.GetValue<string>();
            }
            else r["error"] = "no-zip";
        }
        catch (Exception e) { r["error"] = "offline"; r["detail"] = e.Message; }
        return r;
    }

    /// <summary>Downloads, verifies and unpacks. Returns the new folder, or throws with a code the page translates.</summary>
    public static async Task<(string folder, string version)> Download()
    {
        if (AppInfo.IsDevelopmentCopy()) throw new UpdateException("dev");
        var info = await Check();
        if (info["error"] != null) throw new UpdateException(info["error"]!.GetValue<string>());
        if (info["newer"]?.GetValue<bool>() != true) throw new UpdateException("up-to-date");
        var version = info["latest"]!.GetValue<string>();
        var url = info["url"]!.GetValue<string>();
        var digest = info["digest"]?.GetValue<string>() ?? "";
        if (!digest.StartsWith("sha256:")) throw new UpdateException("no-sha");

        string work = AppInfo.UpdateFolder;
        var zip = Path.Combine(work, "package.zip");
        var staged = Path.Combine(work, "new");
        if (Directory.Exists(staged)) Directory.Delete(staged, true);

        using (var http = Client(AppInfo.VersionInfo().version))
        await using (var file = File.Create(zip))
        {
            using var resp = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead);
            resp.EnsureSuccessStatusCode();
            await resp.Content.CopyToAsync(file);
        }

        string hash;
        await using (var file = File.OpenRead(zip)) hash = Convert.ToHexString(await SHA256.HashDataAsync(file)).ToLowerInvariant();
        if (hash != digest[7..].ToLowerInvariant())
        {
            File.Delete(zip);
            throw new UpdateException("bad-sha");
        }

        var root = Path.GetFullPath(staged) + Path.DirectorySeparatorChar;
        using (var z = ZipFile.OpenRead(zip))
        {
            foreach (var e in z.Entries)
            {
                var target = Path.GetFullPath(Path.Combine(staged, e.FullName));
                if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new UpdateException("bad-zip");
            }
            z.ExtractToDirectory(staged);
        }
        File.Delete(zip);

        var appDir = File.Exists(Path.Combine(staged, "version.json")) ? staged
            : Directory.GetDirectories(staged).FirstOrDefault(d => File.Exists(Path.Combine(d, "version.json")));
        if (appDir == null || !File.Exists(Path.Combine(appDir, "Lume.exe")) || !File.Exists(Path.Combine(appDir, "ui", "index.html")))
            throw new UpdateException("bad-zip");
        var packaged = JsonNode.Parse(File.ReadAllText(Path.Combine(appDir, "version.json")))?["version"]?.GetValue<string>() ?? "";
        if (IsNewer(packaged, version) || IsNewer(version, packaged)) throw new UpdateException("bad-zip");
        return (appDir, version);
    }

    public static string Marker(string version) => Path.Combine(AppInfo.UpdateFolder, $"ok-{version}");

    /// <summary>Starts the script that swaps the files once this process has closed.</summary>
    public static void HandOver(string newFolder, string version)
    {
        var script = Path.Combine(AppInfo.UpdateFolder, "update.ps1");
        File.Copy(Path.Combine(AppInfo.Folder, "tools", "update.ps1"), script, true);
        var marker = Marker(version);
        if (File.Exists(marker)) File.Delete(marker);
        var psi = new ProcessStartInfo("powershell.exe")
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
        };
        foreach (var a in new[]
                 {
                     "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script,
                     "-ProcessId", Environment.ProcessId.ToString(),
                     "-Installed", AppInfo.Folder,
                     "-New", newFolder,
                     "-Previous", Path.Combine(AppInfo.UpdateFolder, "previous"),
                     "-Marker", marker,
                     "-Version", version,
                 })
            psi.ArgumentList.Add(a);
        Process.Start(psi);
    }
}

internal sealed class UpdateException(string code) : Exception(code)
{
    public string Code { get; } = code;
}
