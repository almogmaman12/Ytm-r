using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;
using Windows.ApplicationModel;
using ApplicationData = Windows.Storage.ApplicationData;

namespace YtmCompanion;

// Explicit local opt-in. A demand-start task runs outside the app's process tree,
// under the same signed-in user, without elevation, console, or logon triggers.
internal sealed class CrashRecovery : IDisposable
{
    private readonly object gate=new();
    private string? taskName,directory,expectedArgs;
    private string status="Off";
    private long lastRepairAt, lastHeartbeatAt;
    private int repairs;
    [DllImport("kernel32.dll")]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryUnbiasedInterruptTime(out ulong ticks);
    private static long AwakeSeconds()=>QueryUnbiasedInterruptTime(out ulong ticks)?(long)(ticks/10000000):0;
    private void PulseCore()
    {
        if(directory==null)return;
        long now=AwakeSeconds();if(now<=0)return;
        try
        {
            string target=Path.Combine(directory,"heartbeat"),temp=target+".tmp";
            File.WriteAllText(temp,now.ToString(System.Globalization.CultureInfo.InvariantCulture));
            File.Move(temp,target,true);
            lastHeartbeatAt=now;
        }catch{}
    }
    // Called from the WinForms thread, including during modal message loops.
    internal void Tick(bool enabled,bool mayRepair)
    {
        lock(gate)TickCore(enabled,mayRepair);
    }
    private void TickCore(bool enabled,bool mayRepair,string? testResult=null)
    {
        if(!enabled)return;
        PulseCore();
        long now=AwakeSeconds();
        if(!mayRepair||now<=0||now-lastRepairAt<60)return;
        lastRepairAt=now;
        if(TaskHealthy())return;
        StartCore(true,testResult);
        if(directory!=null){repairs++;DiagnosticLog.Add("Recovery task recreated");}
    }
    private bool TaskHealthy()
    {
        if(directory==null||taskName==null||!File.Exists(Path.Combine(directory,"YtmRestartHelper.exe"))||File.Exists(Path.Combine(directory,"finished")))return false;
        try
        {
            dynamic folder=TaskFolder();dynamic task=folder.GetTask(taskName);
            if(!(bool)task.Enabled)return false;
            dynamic definition=task.Definition;
            if((int)definition.Actions.Count!=1||(int)definition.Triggers.Count!=1)return false;
            dynamic action=definition.Actions.Item(1),trigger=definition.Triggers.Item(1);
            return string.Equals((string)action.Path,Path.Combine(directory,"YtmRestartHelper.exe"),StringComparison.OrdinalIgnoreCase)&&
                string.Equals((string)action.Arguments,expectedArgs,StringComparison.Ordinal)&&
                (bool)trigger.Enabled&&string.Equals((string)trigger.Repetition.Interval,"PT1M",StringComparison.Ordinal);
        }catch{return false;}
    }
    internal int Repairs {get{lock(gate)return repairs;}}
    internal long HeartbeatAge {get{lock(gate){long now=AwakeSeconds();return lastHeartbeatAt>0&&now>=lastHeartbeatAt?now-lastHeartbeatAt:-1;}}}

    private static dynamic TaskFolder()
    {
        var type=Type.GetTypeFromProgID("Schedule.Service")??throw new InvalidOperationException("Task Scheduler unavailable.");
        dynamic service=Activator.CreateInstance(type)!;service.Connect();return service.GetFolder("\\");
    }
    internal void Start(bool enabled){lock(gate)StartCore(enabled);}
    private void StartCore(bool enabled,string? testResult=null)
    {
        StopCore();
        if(!enabled||!Store.Packaged){status=enabled?"Unavailable outside MSIX":"Off";return;}
        try
        {
            var package=Package.Current;
            var root=Path.Combine(ApplicationData.Current.LocalFolder.Path,"CrashRecovery");
            Directory.CreateDirectory(root);
            dynamic folder=TaskFolder();
            foreach(var old in Directory.EnumerateDirectories(root))
            {
                try{
                    string id=Path.GetFileName(old);
                    if(!System.Text.RegularExpressions.Regex.IsMatch(id,@"\A[0-9a-f]{32}\z")||(File.GetAttributes(old)&FileAttributes.ReparsePoint)!=0)continue;
                    if(DateTime.UtcNow-Directory.GetCreationTimeUtc(old)<TimeSpan.FromDays(7))continue;
                    string name="YtmRemoteCompanion-Watch-"+id;
                    bool active=false;
                    try{dynamic t=folder.GetTask(name);active=(int)t.State==4||(int)t.State==2;if(!active)folder.DeleteTask(name,0);}catch{}
                    if(!active)Directory.Delete(old,true);
                }catch{}
            }
            string idNew=Guid.NewGuid().ToString("N");
            directory=Path.Combine(root,idNew);taskName="YtmRemoteCompanion-Watch-"+idNew;
            Directory.CreateDirectory(directory);
            PulseCore();lastRepairAt=AwakeSeconds();
            string helper=Path.Combine(directory,"YtmRestartHelper.exe");
            File.Copy(Path.Combine(package.InstalledLocation.Path,"YtmRestartHelper.exe"),helper,false);
            using var current=Process.GetCurrentProcess();
            string args="--watch "+package.Id.FamilyName+" "+CompanionUpdater.CurrentVersion()+" "+Environment.ProcessId+" "+current.StartTime.ToUniversalTime().Ticks;
#if SETTINGS_UPGRADE_TEST
            if(testResult!=null)
            {
                if(package.Id.Publisher!="CN=YTM Remote Companion CI Test")throw new InvalidOperationException("CI package required.");
                args+=" "+Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(testResult));
            }
#endif
            var sid=WindowsIdentity.GetCurrent().User?.Value??throw new InvalidOperationException("Missing Windows user.");
            // Create and run from Task Scheduler, not Process.Start: it must survive a crash of the packaged process.
            var type=Type.GetTypeFromProgID("Schedule.Service")!;
            dynamic service=Activator.CreateInstance(type)!;service.Connect();
            dynamic def=service.NewTask(0);
            def.RegistrationInfo.Description="Optional YTM Remote Companion crash recovery, including a one-minute same-session fallback if the watcher stops.";
            def.Principal.UserId=sid;def.Principal.LogonType=3;def.Principal.RunLevel=0;
            def.Settings.Enabled=true;def.Settings.AllowDemandStart=true;def.Settings.DisallowStartIfOnBatteries=false;def.Settings.StopIfGoingOnBatteries=false;
            def.Settings.ExecutionTimeLimit="PT0S";def.Settings.MultipleInstances=2;
            // A repeat trigger survives forced termination of both user processes. Ignore new instances while the watcher is running.
            dynamic trigger=def.Triggers.Create(1);
            trigger.StartBoundary=DateTime.Now.AddMinutes(1).ToString("yyyy-MM-dd'T'HH:mm:ss");
            trigger.Repetition.Interval="PT1M";
            trigger.Enabled=true;
            def.Settings.StartWhenAvailable=true;
            expectedArgs=args;
            dynamic action=def.Actions.Create(0);action.Path=helper;action.Arguments=args;action.WorkingDirectory=directory;
            dynamic registered=folder.RegisterTaskDefinition(taskName,def,2,sid,null,3,null);
            registered.Run(null);
            status="Starting";
        }
        catch{StopCore();status="Unavailable";DiagnosticLog.Add("Crash recovery could not start");}
    }
#if SETTINGS_UPGRADE_TEST
    internal int StartTest(string result)
    {
        lock(gate)
        {
            StartCore(true,result);
            var deadline=DateTime.UtcNow.AddSeconds(45);
            while(DateTime.UtcNow<deadline&&directory!=null)
            {
                if(File.Exists(Path.Combine(directory,"ready"))&&File.Exists(Path.Combine(directory,"watcher-pid")))return int.Parse(File.ReadAllText(Path.Combine(directory,"watcher-pid")),System.Globalization.CultureInfo.InvariantCulture);
                if(File.Exists(Path.Combine(directory,"finished")))break;
                Thread.Sleep(100);
            }
            throw new InvalidOperationException("Crash watcher did not arm: "+LastEvent());
        }
    }
    internal void TestRepair(string result)
    {
        lock(gate)
        {
            if(taskName==null)throw new InvalidOperationException("No recovery task.");
            dynamic folder=TaskFolder();dynamic task=folder.GetTask(taskName);task.Stop(0);folder.DeleteTask(taskName,0);
            if(TaskHealthy())throw new InvalidOperationException("Deleted task still reported healthy.");
            // Use the exact production tick with a disposable probe target and force the repair interval to expire.
            lastRepairAt=-60;
            TickCore(true,true,result);
            if(!TaskHealthy()||repairs!=1)throw new InvalidOperationException("Recovery task was not recreated.");
        }
    }
#endif
    internal void Stop(){lock(gate)StopCore();}
    private void StopCore()
    {
        if(directory!=null)try{File.WriteAllText(Path.Combine(directory,"stop"),"intentional");}catch{}
        bool stopped=taskName==null;
        if(taskName!=null)
        {
            try{dynamic folder=TaskFolder();try{dynamic t=folder.GetTask(taskName);t.Stop(0);}catch{}folder.DeleteTask(taskName,0);stopped=true;}catch{}
        }
        if(directory!=null&&stopped)try{Directory.Delete(directory,true);}catch{}
        taskName=null;directory=null;expectedArgs=null;lastHeartbeatAt=0;status="Off";
    }
    internal string Snapshot()
    {
        lock(gate)
        {
            try{
                if(directory==null)return status;
                if(File.Exists(Path.Combine(directory,"finished")))return "Watcher stopped";
                dynamic folder=TaskFolder();dynamic t=folder.GetTask(taskName);
                if((int)t.State==4)return File.Exists(Path.Combine(directory,"ready"))?"Armed":"Starting";
                return (int)t.State==2?"Starting":File.Exists(Path.Combine(directory,"ready"))?"Scheduled fallback ready":"Watcher stopped";
            }catch{return "Unavailable";}
        }
    }
    internal static string LastEvent()
    {
        try{if(!Store.Packaged)return "";var path=Path.Combine(ApplicationData.Current.LocalFolder.Path,"CrashRecovery","crash-recovery.log");if(!File.Exists(path)||new FileInfo(path).Length>1024)return "";return File.ReadAllText(path).Trim();}catch{return "";}
    }
    public void Dispose()=>Stop();
}
