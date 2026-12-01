using System.Text.Json;
using System.Text.Json.Nodes;

namespace Lume;

/// <summary>
/// The tracks that played (the page adds one after 20 s of playback), newest first, in %APPDATA%\Lume\history.json.
/// Only the fields the page shows are kept, each with a size limit, and at most <see cref="Limit"/> entries.
/// </summary>
internal sealed class HistoryStore
{
    const int Limit = 400;
    readonly string _file = Path.Combine(AppInfo.Roaming, "history.json");
    readonly List<JsonObject> _items = new();

    public HistoryStore()
    {
        try
        {
            if (File.Exists(_file) && JsonNode.Parse(File.ReadAllText(_file)) is JsonArray list)
                foreach (var n in list) if (n is JsonObject o) _items.Add(o);
        }
        catch (Exception e) { Log.Write("history unreadable: " + e.Message); }
    }

    static string Text(JsonNode? n, int max)
    {
        var s = n is JsonValue v && v.TryGetValue(out string? t) ? t ?? "" : "";
        return s.Length > max ? s[..max] : s;
    }

    public void Add(JsonNode? item)
    {
        if (item is not JsonObject o) return;
        string title = Text(o["title"], 300);
        if (title == "") return;
        string cover = Text(o["cover"], 60_000);
        if (!cover.StartsWith("data:image/jpeg;base64,", StringComparison.Ordinal)) cover = "";
        string service = Text(o["service"], 20);
        var entry = new JsonObject
        {
            ["title"] = title,
            ["artist"] = Text(o["artist"], 300),
            ["album"] = Text(o["album"], 300),
            ["app"] = Text(o["app"], 100),
            ["service"] = service is "spotify" or "apple" ? service : null,
            ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            ["cover"] = cover == "" ? null : cover,
        };
        // The same song again right away (a replay, a page reload) is one entry, moved to the top.
        if (_items.Count > 0 && Text(_items[0]["title"], 300) == title && Text(_items[0]["artist"], 300) == Text(o["artist"], 300)
            && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - (_items[0]["at"]?.GetValue<long>() ?? 0) < 15 * 60_000)
            _items.RemoveAt(0);
        _items.Insert(0, entry);
        if (_items.Count > Limit) _items.RemoveRange(Limit, _items.Count - Limit);
        Save();
    }

    public void Clear()
    {
        _items.Clear();
        Save();
    }

    public JsonArray ToJson() => new(_items.Select(i => (JsonNode)i.DeepClone()).ToArray());

    void Save()
    {
        // write a copy and swap it in, so a crash mid-write never leaves a truncated history behind
        string tmp = _file + ".tmp";
        try
        {
            File.WriteAllText(tmp, ToJson().ToJsonString(new JsonSerializerOptions { WriteIndented = false }));
            File.Move(tmp, _file, overwrite: true);
        }
        catch (Exception e) { Log.Write("history not saved: " + e.Message); }
    }
}
