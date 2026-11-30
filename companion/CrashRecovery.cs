using System.Diagnostics;
using Windows.ApplicationModel;
using Windows.Storage;

namespace YtmCompanion;

// A local, explicit opt-in. No service, scheduled startup, shell, network, or elevation.
// The separate GUI helper observes only this exact process and exits after it ends.
internal sealed class CrashRecovery : IDisposable
{
    private readonly object gate=new();
    private Process? watcher;
    private string? directory;
    internal string Status {get;private set;}="Off";
    internal void Start(bool enabled)
    {
        lock(gate) StartCore(enabled);
    }
    private void StartCore(bool enabled,string? testResult=null)
    {
        StopCore();
        if(!enabled||!Store.Packaged){Status=enabled?"Unavailable outside MSIX":"Off";return;}
        try
        {
            var package=Package.Current;
            var root=Path.Combine(ApplicationData.Current.LocalFolder.Path,"CrashRecovery");
            Directory.CreateDirectory(root);
            foreach(var old in Directory.EnumerateDirectories(root))
            {
                try{if((File.Exists(Path.Combine(old,"stop"))||File.Exists(Path.Combine(old,"finished")))&&DateTime.UtcNow-Directory.GetCreationTimeUtc(old)>TimeSpan.FromDays(7)&&(File.GetAttributes(old)&System.IO.FileAttributes.ReparsePoint)==0)Directory.Delete(old,true);}catch{}
            }
            directory=Path.Combine(root,Guid.NewGuid().ToString("N"));Directory.CreateDirectory(directory);
            string helper=Path.Combine(directory,"YtmRestartHelper.exe");
            File.Copy(Path.Combine(package.InstalledLocation.Path,"YtmRestartHelper.exe"),helper,false);
            using var current=Process.GetCurrentProcess();
            var start=new ProcessStartInfo(helper){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=directory};
            start.ArgumentList.Add("--watch");
            start.ArgumentList.Add(package.Id.FamilyName);
            start.ArgumentList.Add(CompanionUpdater.CurrentVersion().ToString());
            start.ArgumentList.Add(Environment.ProcessId.ToString(System.Globalization.CultureInfo.InvariantCulture));
            start.ArgumentList.Add(current.StartTime.ToUniversalTime().Ticks.ToString(System.Globalization.CultureInfo.InvariantCulture));
#if SETTINGS_UPGRADE_TEST
            if(testResult!=null)
            {
                if(package.Id.Publisher!="CN=YTM Remote Companion CI Test")throw new InvalidOperationException("CI package required.");
                start.ArgumentList.Add(testResult);
            }
#endif
            watcher=Process.Start(start)??throw new InvalidOperationException("Watcher did not start.");
            Status="Armed";
        }catch{StopCore();Status="Unavailable";DiagnosticLog.Add("Crash recovery could not start");}
    }
#if SETTINGS_UPGRADE_TEST
    internal void StartTest(string result)
    {
        lock(gate)
        {
            StartCore(true,result);
            var deadline=DateTime.UtcNow.AddSeconds(30);
            while(DateTime.UtcNow<deadline&&watcher!=null&&!watcher.HasExited)
            {
                if(directory!=null&&File.Exists(Path.Combine(directory,"ready")))return;
                Thread.Sleep(100);
            }
            StopCore();throw new InvalidOperationException("Crash watcher did not arm.");
        }
    }
#endif
    internal void Stop(){lock(gate)StopCore();}
    private void StopCore()
    {
        // Mark intentional exit before the parent process disappears.
        if(directory!=null)
        {
            try{File.WriteAllText(Path.Combine(directory,"stop"),"intentional");}catch{}
        }
        bool stopped=watcher==null;
        if(watcher!=null)
        {
            try{if(!watcher.HasExited){watcher.Kill();watcher.WaitForExit(1000);}stopped=watcher.HasExited;}catch{}
            watcher.Dispose();watcher=null;
        }
        if(directory!=null){if(stopped)try{Directory.Delete(directory,true);}catch{}directory=null;}
        Status="Off";
    }
    internal string Snapshot(){lock(gate){try{return Status=="Armed"?(watcher==null||watcher.HasExited?"Watcher stopped":directory!=null&&File.Exists(Path.Combine(directory,"ready"))?"Armed":"Starting"):Status;}catch{return "Unavailable";}}}
    internal static string LastEvent()
    {
        try{if(!Store.Packaged)return "";var path=Path.Combine(ApplicationData.Current.LocalFolder.Path,"CrashRecovery","crash-recovery.log");if(!File.Exists(path)||new FileInfo(path).Length>1024)return "";return File.ReadAllText(path).Trim();}catch{return "";}
    }
    public void Dispose()=>Stop();
}
