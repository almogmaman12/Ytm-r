using System.Diagnostics;
using Windows.ApplicationModel;
using Windows.Storage;

namespace YtmCompanion;

// A local, explicit opt-in. No service, scheduled startup, shell, network, or elevation.
// The separate GUI helper observes only this exact process and exits after it ends.
internal sealed class CrashRecovery : IDisposable
{
    private Process? watcher;
    private string? directory;
    internal string Status {get;private set;}="Off";
    internal void Start(bool enabled)
    {
        Stop();
        if(!enabled||!Store.Packaged){Status=enabled?"Unavailable outside MSIX":"Off";return;}
        try
        {
            var package=Package.Current;
            var root=Path.Combine(ApplicationData.Current.LocalFolder.Path,"CrashRecovery");
            Directory.CreateDirectory(root);
            foreach(var old in Directory.EnumerateDirectories(root))
            {
                try{if(DateTime.UtcNow-Directory.GetCreationTimeUtc(old)>TimeSpan.FromDays(7)&&(File.GetAttributes(old)&System.IO.FileAttributes.ReparsePoint)==0)Directory.Delete(old,true);}catch{}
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
            watcher=Process.Start(start)??throw new InvalidOperationException("Watcher did not start.");
            Status="Armed";
        }catch{Stop();Status="Unavailable";DiagnosticLog.Add("Crash recovery could not start");}
    }
    internal void Stop()
    {
        // Mark intentional exit before the parent process disappears.
        if(directory!=null)
        {
            try{File.WriteAllText(Path.Combine(directory,"stop"),"intentional");}catch{}
        }
        if(watcher!=null)
        {
            try{if(!watcher.HasExited){watcher.Kill();watcher.WaitForExit(1000);}}catch{}
            watcher.Dispose();watcher=null;
        }
        if(directory!=null){try{Directory.Delete(directory,true);}catch{}directory=null;}
        Status="Off";
    }
    internal string Snapshot()=>Status=="Armed"&&(watcher==null||watcher.HasExited)?"Watcher stopped":Status;
    public void Dispose()=>Stop();
}
