using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Lume;

/// <summary>An app that is making sound right now, from the Windows per-app audio sessions.</summary>
internal sealed record AudibleApp(int ProcessId, string ProcessName, float Peak);

/// <summary>
/// Listens to everything the PC plays (WASAPI loopback on the default output, straight from Windows, no extra
/// library) and turns it into <see cref="Bands"/> spectrum bands about 60 times a second. The same thread also
/// reads the per-app session meters a few times a second, so Lume knows which app is making sound even when that
/// app does not publish anything to the Windows media controls.
/// </summary>
internal sealed class AudioEngine : IDisposable
{
    public const int Bands = 64;
    const int FftSize = 2048;
    const int SendIntervalMs = 16;
    const int AppsIntervalMs = 400;

    readonly Action<float[], float> _onBands;
    readonly Action<List<AudibleApp>> _onApps;
    Thread? _thread;
    volatile bool _running;
    string _lastError = "";

    public AudioEngine(Action<float[], float> onBands, Action<List<AudibleApp>> onApps)
    {
        _onBands = onBands;
        _onApps = onApps;
    }

    public void Start()
    {
        if (_running) return;
        _running = true;
        _thread = new Thread(Loop) { IsBackground = true, Name = "audio", Priority = ThreadPriority.AboveNormal };
        _thread.SetApartmentState(ApartmentState.MTA);
        _thread.Start();
    }

    public void Dispose()
    {
        _running = false;
        _thread?.Join(1000);
        _thread = null;
    }

    [DllImport("winmm.dll")] static extern int timeBeginPeriod(int ms);
    [DllImport("winmm.dll")] static extern int timeEndPeriod(int ms);

    void Loop()
    {
        timeBeginPeriod(1);
        try
        {
            while (_running)
            {
                try { Capture(); }
                catch (Exception e)
                {
                    // Device unplugged or default output changed: start over on the new default.
                    // Without any output device this repeats every 2 s; log only when the reason changes.
                    if (e.Message != _lastError) Log.Write("audio capture: " + e.Message);
                    _lastError = e.Message;
                    for (int i = 0; i < 20 && _running; i++) Thread.Sleep(100);
                }
            }
        }
        finally { timeEndPeriod(1); }
    }

    unsafe void Capture()
    {
        IMMDevice device = CoreAudio.DefaultRenderDevice(out IMMDeviceEnumerator enumerator);
        device.GetId(out string deviceId);
        var client = CoreAudio.Activate<IAudioClient>(device);
        IAudioSessionManager2? sessions = null;
        try { sessions = CoreAudio.Activate<IAudioSessionManager2>(device); }
        catch (Exception e) { Log.Write("session list unavailable: " + e.Message); }

        client.GetMixFormat(out IntPtr formatPtr);
        try
        {
            var fmt = Marshal.PtrToStructure<WaveFormatEx>(formatPtr);
            bool isFloat = fmt.wFormatTag == 3 || (fmt.wFormatTag == 0xFFFE && fmt.wBitsPerSample == 32 && IsFloatSubtype(formatPtr));
            int channels = fmt.nChannels, bytesPerSample = fmt.wBitsPerSample / 8;
            const int Loopback = 0x00020000;
            client.Initialize(0 /* shared */, Loopback, 2_000_000 /* 200 ms */, 0, formatPtr, IntPtr.Zero);
            Guid iidCapture = typeof(IAudioCaptureClient).GUID;
            client.GetService(ref iidCapture, out object captureObj);
            var capture = (IAudioCaptureClient)captureObj;

            var ring = new float[FftSize];
            var window = new float[FftSize];
            int pos = 0;
            var analyzer = new SpectrumAnalyzer(FftSize, fmt.nSamplesPerSec);
            long nextSend = 0, lastPacket = 0, lastDeviceCheck = 0, nextApps = 0;
            bool cleared = false;
            var clock = Stopwatch.StartNew();
            client.Start();
            try
            {
                while (_running)
                {
                    Thread.Sleep(4);
                    long now = clock.ElapsedMilliseconds;
                    capture.GetNextPacketSize(out int packet);
                    if (packet > 0) { lastPacket = now; cleared = false; }
                    else if (!cleared && now - lastPacket > 80)
                    {
                        // Loopback sends nothing while the PC is silent: drop the last sound instead of repeating it.
                        Array.Clear(ring);
                        cleared = true;
                    }
                    while (packet > 0)
                    {
                        capture.GetBuffer(out IntPtr data, out int frames, out int flags, out _, out _);
                        bool silent = (flags & 0x2) != 0;
                        for (int f = 0; f < frames; f++)
                        {
                            float v = 0;
                            if (!silent)
                            {
                                byte* frame = (byte*)data + f * channels * bytesPerSample;
                                float l = Sample(frame, 0, isFloat, bytesPerSample);
                                float r = channels > 1 ? Sample(frame, 1, isFloat, bytesPerSample) : l;
                                v = (l + r) * 0.5f;
                            }
                            ring[pos] = v;
                            pos = (pos + 1) % FftSize;
                        }
                        capture.ReleaseBuffer(frames);
                        capture.GetNextPacketSize(out packet);
                    }

                    if (now >= nextSend)
                    {
                        // Deadlines accumulate, so a late wake-up still averages 60 per second.
                        nextSend = Math.Max(nextSend + SendIntervalMs, now - SendIntervalMs);
                        Array.Copy(ring, pos, window, 0, FftSize - pos);
                        Array.Copy(ring, 0, window, FftSize - pos, pos);
                        var bands = new float[Bands];
                        float level = analyzer.Analyze(window, bands);
                        _onBands(bands, level);
                    }

                    if (sessions != null && now >= nextApps)
                    {
                        nextApps = now + AppsIntervalMs;
                        _onApps(ReadApps(sessions));
                    }

                    if (now - lastDeviceCheck > 2000)
                    {
                        // Loopback stays on the old device when the default output changes; start over on the new one.
                        lastDeviceCheck = now;
                        enumerator.GetDefaultAudioEndpoint(CoreAudio.ERender, CoreAudio.EMultimedia, out IMMDevice current);
                        current.GetId(out string currentId);
                        CoreAudio.Release(current);
                        if (currentId != deviceId) { Log.Write("default audio output changed"); break; }
                    }
                }
            }
            finally
            {
                try { client.Stop(); } catch { }
                CoreAudio.Release(capture);
            }
        }
        finally
        {
            Marshal.FreeCoTaskMem(formatPtr);
            CoreAudio.Release(sessions);
            CoreAudio.Release(client);
            CoreAudio.Release(device);
            CoreAudio.Release(enumerator);
        }
    }

    static List<AudibleApp> ReadApps(IAudioSessionManager2 manager)
    {
        var list = new List<AudibleApp>();
        IAudioSessionEnumerator? sessions = null;
        try
        {
            manager.GetSessionEnumerator(out sessions);
            sessions.GetCount(out int count);
            int self = Environment.ProcessId;
            for (int i = 0; i < count; i++)
            {
                object? session = null;
                try
                {
                    sessions.GetSession(i, out session);
                    var control = (IAudioSessionControl2)session;
                    control.GetState(out int state);
                    if (state != 1 /* active */ || control.IsSystemSoundsSession() == 0) continue;
                    control.GetProcessId(out int pid);
                    if (pid == 0 || pid == self) continue;
                    var meter = (IAudioMeterInformation)session;
                    meter.GetPeakValue(out float peak);
                    if (peak < 0.002f) continue;
                    list.Add(new AudibleApp(pid, ProcessName(pid), peak));
                }
                catch { }
                finally { CoreAudio.Release(session); }
            }
        }
        catch (Exception e) { Log.Write("session list: " + e.Message); }
        finally { CoreAudio.Release(sessions); }
        return list;
    }

    // Process ids get reused, so a cached name only lives a few seconds.
    static readonly Dictionary<int, (string name, long at)> NameCache = new();

    static string ProcessName(int pid)
    {
        long now = Environment.TickCount64;
        if (NameCache.TryGetValue(pid, out var hit) && now - hit.at < 10_000) return hit.name;
        string name;
        try { using var p = Process.GetProcessById(pid); name = p.ProcessName; }
        catch { name = ""; }
        if (NameCache.Count > 256) NameCache.Clear();
        NameCache[pid] = (name, now);
        return name;
    }

    static unsafe float Sample(byte* frame, int channel, bool isFloat, int bytes)
    {
        byte* p = frame + channel * bytes;
        if (isFloat) return *(float*)p;
        return bytes switch
        {
            2 => *(short*)p / 32768f,
            3 => ((p[0] << 8 | p[1] << 16 | p[2] << 24) >> 8) / 8388608f,
            4 => *(int*)p / 2147483648f,
            _ => 0,
        };
    }

    static bool IsFloatSubtype(IntPtr extensible)
    {
        // WAVEFORMATEXTENSIBLE: the SubFormat GUID sits after the 18-byte header and 6 bytes of extra fields.
        var sub = Marshal.PtrToStructure<Guid>(extensible + 24);
        return sub == new Guid("00000003-0000-0010-8000-00aa00389b71");
    }

    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    struct WaveFormatEx { public ushort wFormatTag, nChannels; public int nSamplesPerSec, nAvgBytesPerSec; public ushort nBlockAlign, wBitsPerSample, cbSize; }
}

/// <summary>Hann window, radix-2 FFT, log-spaced bands with a fast attack and a slower fall.</summary>
internal sealed class SpectrumAnalyzer
{
    readonly int _n;
    readonly float[] _window, _re, _im, _smooth = new float[AudioEngine.Bands];
    readonly int[] _bandStart, _bandEnd;

    public SpectrumAnalyzer(int n, int sampleRate)
    {
        _n = n;
        _window = new float[n];
        for (int i = 0; i < n; i++) _window[i] = 0.5f * (1 - MathF.Cos(2 * MathF.PI * i / (n - 1)));
        _re = new float[n];
        _im = new float[n];
        _bandStart = new int[AudioEngine.Bands];
        _bandEnd = new int[AudioEngine.Bands];
        double lo = 32, hi = Math.Min(16000, sampleRate / 2.0);
        double binHz = (double)sampleRate / n;
        for (int b = 0; b < AudioEngine.Bands; b++)
        {
            double f0 = lo * Math.Pow(hi / lo, (double)b / AudioEngine.Bands);
            double f1 = lo * Math.Pow(hi / lo, (double)(b + 1) / AudioEngine.Bands);
            _bandStart[b] = Math.Max(1, (int)(f0 / binHz));
            _bandEnd[b] = Math.Max(_bandStart[b] + 1, (int)Math.Ceiling(f1 / binHz));
        }
    }

    /// <summary>Fills <paramref name="output"/> with the bands (about 0..1 at normal levels) and returns the RMS level.</summary>
    public float Analyze(float[] samples, float[] output)
    {
        double sum = 0;
        for (int i = 0; i < _n; i++)
        {
            float s = samples[i];
            sum += s * s;
            _re[i] = s * _window[i];
            _im[i] = 0;
        }
        Fft(_re, _im);
        for (int b = 0; b < AudioEngine.Bands; b++)
        {
            float peak = 0;
            for (int k = _bandStart[b]; k < _bandEnd[b] && k < _n / 2; k++)
            {
                float mag = MathF.Sqrt(_re[k] * _re[k] + _im[k] * _im[k]) * 4f / _n;
                if (mag > peak) peak = mag;
            }
            // Treble carries far less energy than bass; a gentle tilt keeps the bands looking even.
            float tilt = 1f + 1.8f * b / AudioEngine.Bands;
            float v = MathF.Min(1.4f, MathF.Sqrt(peak) * 1.5f * tilt);
            _smooth[b] = v > _smooth[b] ? v : _smooth[b] * 0.84f + v * 0.16f;
            output[b] = _smooth[b];
        }
        return (float)Math.Sqrt(sum / _n);
    }

    static void Fft(float[] re, float[] im)
    {
        int n = re.Length;
        for (int i = 1, j = 0; i < n; i++)
        {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { (re[i], re[j]) = (re[j], re[i]); (im[i], im[j]) = (im[j], im[i]); }
        }
        for (int len = 2; len <= n; len <<= 1)
        {
            float ang = -2 * MathF.PI / len;
            float wr = MathF.Cos(ang), wi = MathF.Sin(ang);
            for (int i = 0; i < n; i += len)
            {
                float cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++)
                {
                    int a = i + k, b = a + len / 2;
                    float tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - tr; im[b] = im[a] - ti;
                    re[a] += tr; im[a] += ti;
                    float ncr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = ncr;
                }
            }
        }
    }
}
