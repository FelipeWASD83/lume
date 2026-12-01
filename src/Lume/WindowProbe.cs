using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;

namespace Lume;

/// <summary>
/// Test-mode look at the real window: the child windows in their stacking order (top first) and a picture of the
/// whole composed window. A tab's web player is its own native window, so whether it shows depends on that order,
/// which a capture of one WebView2 alone cannot tell.
/// </summary>
internal static class WindowProbe
{
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);

    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }

    const uint GwChild = 5, GwNext = 2;

    public static JsonArray Children(IntPtr parent)
    {
        var list = new JsonArray();
        for (IntPtr h = GetWindow(parent, GwChild); h != IntPtr.Zero; h = GetWindow(h, GwNext))
        {
            var name = new StringBuilder(128);
            GetClassName(h, name, name.Capacity);
            GetWindowRect(h, out var r);
            list.Add(new JsonObject
            {
                ["hwnd"] = h.ToInt64().ToString("x"),
                ["class"] = name.ToString(),
                ["visible"] = IsWindowVisible(h),
                ["rect"] = $"{r.Left},{r.Top} {r.Right - r.Left}x{r.Bottom - r.Top}",
            });
        }
        return list;
    }

    /// <summary>The window as Windows composes it, child windows included (PW_RENDERFULLCONTENT).</summary>
    public static void Save(IntPtr hwnd, string png)
    {
        GetWindowRect(hwnd, out var r);
        using var bmp = new System.Drawing.Bitmap(Math.Max(1, r.Right - r.Left), Math.Max(1, r.Bottom - r.Top));
        using (var g = System.Drawing.Graphics.FromImage(bmp))
        {
            IntPtr hdc = g.GetHdc();
            try { PrintWindow(hwnd, hdc, 2); }
            finally { g.ReleaseHdc(hdc); }
        }
        bmp.Save(png, System.Drawing.Imaging.ImageFormat.Png);
    }
}
