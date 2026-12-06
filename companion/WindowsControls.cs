using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using NAudio.CoreAudioApi;

namespace YtmCompanion;

internal static class WindowsControls
{
    internal record Output(string id, string name);
    internal record AudioState(int? volume, bool? muted, string? device, Output[] devices);
    private static string Id(string raw) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw))).ToLowerInvariant()[..32];
    internal static AudioState ReadAudio()
    {
        try
        {
            using var e = new MMDeviceEnumerator();
            using var current = e.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
            var outputs = new List<Output>();
            foreach (var d in e.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
            {
                using (d)
                {
                    if (outputs.Count >= 12) continue;
                    var name = d.FriendlyName;
                    outputs.Add(new Output(Id(d.ID), name[..Math.Min(name.Length, 96)]));
                }
            }
            return new AudioState((int)Math.Round(current.AudioEndpointVolume.MasterVolumeLevelScalar * 100),
                current.AudioEndpointVolume.Mute, Id(current.ID), outputs.ToArray());
        }
        catch { return new AudioState(null, null, null, Array.Empty<Output>()); }
    }
    internal record ChromeProfile(string id, string name);
    internal static bool ProfileId(string? id) => id is not null &&
        System.Text.RegularExpressions.Regex.IsMatch(id, @"\A(?:Default|Profile [1-9][0-9]{0,5})\z");
    private static string ChromeUserData() => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Google","Chrome","User Data");
    internal static ChromeProfile[] ReadChromeProfiles() => ReadChromeProfiles(ChromeUserData());
    internal static ChromeProfile[] ReadChromeProfiles(string root)
    {
        try
        {
            using var stream = File.Open(Path.Combine(root,"Local State"),FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
            using var doc = JsonDocument.Parse(stream);
            var entries = doc.RootElement.GetProperty("profile").GetProperty("info_cache");
            var result = new List<ChromeProfile>();
            foreach (var p in entries.EnumerateObject())
            {
                if (!ProfileId(p.Name) || !Directory.Exists(Path.Combine(root,p.Name)) || p.Value.ValueKind != JsonValueKind.Object) continue;
                if (p.Value.TryGetProperty("is_omitted",out var omitted) && omitted.ValueKind == JsonValueKind.True) continue;
                var label = p.Value.TryGetProperty("name",out var name) && name.ValueKind == JsonValueKind.String ? name.GetString() : null;
                label = string.IsNullOrWhiteSpace(label) ? p.Name : new string(label.Where(c=>!char.IsControl(c)).Take(64).ToArray()).Trim();
                result.Add(new ChromeProfile(p.Name,string.IsNullOrWhiteSpace(label)?p.Name:label));
                if (result.Count>=24) break;
            }
            return result.OrderBy(p=>p.id=="Default"?0:1).ThenBy(p=>p.id,StringComparer.Ordinal).ToArray();
        }
        catch { return Array.Empty<ChromeProfile>(); }
    }
    private static bool ProfileLaunch(JsonElement value) =>
        value.ValueKind==JsonValueKind.Object &&
        value.TryGetProperty("profile",out var p) && p.ValueKind==JsonValueKind.String && ProfileId(p.GetString()) &&
        value.TryGetProperty("site",out var s) && s.ValueKind==JsonValueKind.String &&
        s.GetString() is "chrome" or "ytm" or "yt" or "calendar";
    internal static string? ProfileSite(string site) => site switch {
        "chrome" => null,
        "ytm" => "https://music.youtube.com/",
        "yt" => "https://www.youtube.com/",
        "calendar" => "https://calendar.google.com/calendar/u/0/r/schedule",
        _ => throw new ArgumentException("Unsupported destination.")
    };
    internal static bool Valid(string action, JsonElement value) => action switch
    {
        "chrome_profile_open" => ProfileLaunch(value),
        "chrome_open_minimized" => value.ValueKind == JsonValueKind.Null || (value.ValueKind == JsonValueKind.String && ProfileId(value.GetString())),
        "volume" => value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out int n) && n >= 0 && n <= 100,
        "mute" => value.ValueKind is JsonValueKind.True or JsonValueKind.False,
        "output" => value.ValueKind == JsonValueKind.String && System.Text.RegularExpressions.Regex.IsMatch(value.GetString()!, @"\A[0-9a-f]{32}\z"),
        "media_toggle" or "media_next" or "media_previous" or "media_stop" or "chrome_open" or "chrome_close" =>
            value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined,
        _ => false
    };

    internal static string Execute(string action, JsonElement value)
    {
        if (!Valid(action,value)) throw new ArgumentException("Invalid action.");
        switch (action)
        {
            case "volume":
            case "mute":
                using (var e = new MMDeviceEnumerator())
                using (var d = e.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia))
                {
                    if (action == "volume") d.AudioEndpointVolume.MasterVolumeLevelScalar = value.GetInt32() / 100f;
                    else d.AudioEndpointVolume.Mute = value.GetBoolean();
                }
                return "Windows audio updated.";
            case "output":
                SelectOutput(value.GetString()!);
                return "Default output changed. Apps using a fixed device may not follow it.";
            case "media_toggle": MediaKey(0xB3); return "Play/pause key sent.";
            case "media_next": MediaKey(0xB0); return "Next media key sent.";
            case "media_previous": MediaKey(0xB1); return "Previous media key sent.";
            case "media_stop": MediaKey(0xB2); return "Stop media key sent.";
            case "chrome_profile_open":
                var profile = value.GetProperty("profile").GetString()!;
                if (!ReadChromeProfiles().Any(p=>p.id==profile)) throw new InvalidOperationException("Chrome profile is unavailable.");
                OpenChrome(profile,ProfileSite(value.GetProperty("site").GetString()!));
                return "Selected Chrome profile launch requested.";
            case "chrome_open": OpenChrome(); return "Chrome launch requested.";
            case "chrome_open_minimized":
                return OpenChromeMinimized(value.ValueKind == JsonValueKind.String ? value.GetString() : null);
            case "chrome_close":
                return CloseChrome() == 0 ? "No visible Chrome windows to close." : "Chrome close requested. Dialogs or background processes may remain.";
            default: throw new ArgumentException("Unknown action.");
        }
    }

    // Windows does not expose a documented default-endpoint setter. This narrowly scoped
    // compatibility interface may be unavailable on future builds; fail without changing anything else.
    [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPolicyConfig
    {
        [PreserveSig] int GetMixFormat();
        [PreserveSig] int GetDeviceFormat();
        [PreserveSig] int ResetDeviceFormat();
        [PreserveSig] int SetDeviceFormat();
        [PreserveSig] int GetProcessingPeriod();
        [PreserveSig] int SetProcessingPeriod();
        [PreserveSig] int GetShareMode();
        [PreserveSig] int SetShareMode();
        [PreserveSig] int GetPropertyValue();
        [PreserveSig] int SetPropertyValue();
        [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, Role role);
    }
    private static void SelectOutput(string id)
    {
        using var e = new MMDeviceEnumerator();
        string? raw = null;
        foreach (var d in e.EnumerateAudioEndPoints(DataFlow.Render, DeviceState.Active))
            using (d) { if (Id(d.ID) == id) raw = d.ID; }
        if (raw is null) throw new InvalidOperationException("Output device is not available.");
        object policy = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9"), true)!)!;
        try
        {
            var p = (IPolicyConfig)policy;
            Marshal.ThrowExceptionForHR(p.SetDefaultEndpoint(raw, Role.Multimedia));
            Marshal.ThrowExceptionForHR(p.SetDefaultEndpoint(raw, Role.Console));
            // Communications routing is intentionally preserved.
        }
        finally { Marshal.ReleaseComObject(policy); }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyInput { public ushort vk, scan; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] public KeyInput key;
        [FieldOffset(0)] public MouseInput mouse;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Input { public uint type; public InputUnion data; }
    [DllImport("user32.dll", SetLastError=true)]
    private static extern uint SendInput(uint count, Input[] inputs, int size);
    private static void MediaKey(ushort key)
    {
        var down = new Input { type=1, data=new InputUnion { key=new KeyInput { vk=key,flags=1 } } };
        var up = new Input { type=1, data=new InputUnion { key=new KeyInput { vk=key,flags=3 } } };
        if (SendInput(2,new[]{down,up},Marshal.SizeOf<Input>()) != 2)
            throw new InvalidOperationException("Windows did not accept the media key.");
    }

    private static string[] ChromePaths() => new[] {
        Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
        Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)
    }.Where(x=>!string.IsNullOrWhiteSpace(x)).Select(x=>Path.Combine(x,"Google","Chrome","Application","chrome.exe")).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
    private static HashSet<int> ChromeProcesses()
    {
        var ids = new HashSet<int>();
        using var current = Process.GetCurrentProcess();
        var paths = ChromePaths();
        foreach(var p in Process.GetProcessesByName("chrome"))
        {
            using(p)
            {
                try
                {
                    if(p.SessionId==current.SessionId && paths.Contains(p.MainModule?.FileName,StringComparer.OrdinalIgnoreCase)) ids.Add(p.Id);
                }
                catch { }
            }
        }
        return ids;
    }
    internal static bool ChromeRunning() => ChromeProcesses().Count > 0;
    internal static bool ChromeOpen() => ChromeWindows(false) > 0;
    private static void OpenChrome(string? profile=null,string? url=null)
    {
        var path = ChromePaths().FirstOrDefault(File.Exists) ?? throw new InvalidOperationException("Chrome was not found in a standard installation folder.");
        if(profile is null){using var original = Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });return;}
        if(!ProfileId(profile))throw new ArgumentException("Invalid Chrome profile.");
        // An explicit browser launch stays visible. Site launches, however, should
        // preserve an existing minimized Chrome session. Chrome may forward the
        // command to an existing process and ignore the initial show state.
        var before = url is null ? new List<IntPtr>() : ChromeWindowHandles();
        var minimized = before.Where(IsIconic).ToHashSet();
        bool keepAllMinimized = before.Count > 0 && before.Count == minimized.Count;
        var info = new ProcessStartInfo(path) { UseShellExecute = keepAllMinimized, CreateNoWindow = !keepAllMinimized };
        if(keepAllMinimized) info.WindowStyle = ProcessWindowStyle.Minimized;
        info.ArgumentList.Add("--profile-directory="+profile);
        if(url is not null)info.ArgumentList.Add(url);
        using var process = Process.Start(info);
        if(minimized.Count > 0)
        {
            // Do not minimize previously visible Chrome windows. Only preserve
            // windows already minimized, or new windows in an all-minimized session.
            var timer = Stopwatch.StartNew();
            while(timer.ElapsedMilliseconds < 2500)
            {
                foreach(var hwnd in ChromeWindowHandles())
                    if((minimized.Contains(hwnd) || (keepAllMinimized && !before.Contains(hwnd))) && !IsIconic(hwnd))
                        ShowWindowAsync(hwnd,7); // SW_SHOWMINNOACTIVE
                System.Threading.Thread.Sleep(100);
            }
        }
    }
    private static string OpenChromeMinimized(string? profile)
    {
        if (profile is not null && !ReadChromeProfiles().Any(p=>p.id==profile))
            throw new InvalidOperationException("Chrome profile is unavailable.");
        // Do not minimize windows that were already open.
        if (ChromeOpen()) return "Chrome already has an open window. No windows were changed.";
        var path = ChromePaths().FirstOrDefault(File.Exists) ?? throw new InvalidOperationException("Chrome was not found in a standard installation folder.");
        var info = new ProcessStartInfo(path) { UseShellExecute = true, WindowStyle = ProcessWindowStyle.Minimized };
        if (profile is not null) info.ArgumentList.Add("--profile-directory="+profile);
        using var process = Process.Start(info);
        // Background Chrome can ignore the shell's startup show state.
        var timer = Stopwatch.StartNew();
        while (timer.ElapsedMilliseconds < 5000)
        {
            var windows = ChromeWindowHandles();
            if (windows.Count > 0)
            {
                foreach (var hwnd in windows)
                    if (!IsIconic(hwnd)) ShowWindowAsync(hwnd, 7); // SW_SHOWMINNOACTIVE
                System.Threading.Thread.Sleep(250);
                var current = ChromeWindowHandles();
                if (current.Count > 0 && current.All(IsIconic))
                    return "Chrome launched minimized.";
            }
            System.Threading.Thread.Sleep(200);
        }
        return "Chrome launch requested, but minimized state could not be confirmed.";
    }
    [DllImport("user32.dll")] [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindowAsync(IntPtr hwnd,int command);
    private delegate bool WindowCallback(IntPtr hwnd,IntPtr data);
    [DllImport("user32.dll")] [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(WindowCallback callback,IntPtr data);
    [DllImport("user32.dll")] [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32.dll",SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool PostMessage(IntPtr hwnd,uint message,IntPtr wParam,IntPtr lParam);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd,StringBuilder name,int maxCount);
    private static int CloseChrome() => ChromeWindows(true);
    private static List<IntPtr> ChromeWindowHandles()
    {
        var ids=ChromeProcesses();
        var windows=new List<IntPtr>();
        EnumWindows((hwnd,_)=>{
            GetWindowThreadProcessId(hwnd,out uint pid);
            if(!ids.Contains((int)pid)||!IsWindowVisible(hwnd)) return true;
            var name=new StringBuilder(64);
            if(GetClassName(hwnd,name,name.Capacity)>0 && name.ToString()=="Chrome_WidgetWin_1") windows.Add(hwnd);
            return true;
        },IntPtr.Zero);
        return windows;
    }
    private static int ChromeWindows(bool close) => ChromeWindowHandles().Count(hwnd=>!close||PostMessage(hwnd,0x0010,IntPtr.Zero,IntPtr.Zero));
}
