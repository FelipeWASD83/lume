using System.Globalization;
using System.Windows;

namespace Lume;

public static class Program
{
    [STAThread]
    public static void Main(string[] args)
    {
        string? Arg(string name)
        {
            int i = Array.IndexOf(args, name);
            return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
        }
        bool Has(string name) => Array.IndexOf(args, name) >= 0;

        CaptureOptions? capture = null;
        if (Arg("--capture") is { } png)
        {
            var size = (Arg("--size") ?? "440x720").Split('x');
            capture = new CaptureOptions(
                Path.GetFullPath(png),
                int.Parse(size[0], CultureInfo.InvariantCulture),
                int.Parse(size[1], CultureInfo.InvariantCulture),
                Has("--demo") ? (Arg("--demo") is { } v && !v.StartsWith("--") ? v : "1") : null,
                double.Parse(Arg("--wait") ?? "5", CultureInfo.InvariantCulture),
                Path.GetFullPath(Arg("--report") ?? Path.ChangeExtension(png, ".json")),
                Arg("--library"),
                Arg("--library-url"),
                Arg("--fake-library") is { } fake ? Path.GetFullPath(fake) : null,
                Arg("--act"),
                Arg("--library-eval") is { } script ? Path.GetFullPath(script) : null);
        }

        // One Lume at a time: a second launch brings the open window forward instead.
        EventWaitHandle? showSignal = null;
        Mutex? single = null;
        if (capture == null)
        {
            single = new Mutex(true, @"Local\Lume.Single", out bool first);
            if (!first)
            {
                try { using var ev = EventWaitHandle.OpenExisting(@"Local\Lume.Show"); ev.Set(); } catch { }
                return;
            }
            showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Lume.Show");
        }

        var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
        app.DispatcherUnhandledException += (_, e) =>
        {
            Log.Write("error: " + e.Exception);
            e.Handled = true;
        };
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Log.Write("fatal: " + e.ExceptionObject);

        var window = new MainWindow(capture, Arg("--post-update"), Has("--update-failed"));
        if (showSignal != null)
        {
            new Thread(() =>
            {
                while (true)
                {
                    showSignal.WaitOne();
                    window.Dispatcher.BeginInvoke(() =>
                    {
                        if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal;
                        window.Activate();
                    });
                }
            }) { IsBackground = true, Name = "show" }.Start();
        }
        app.Run(window);
        GC.KeepAlive(single);
    }
}
