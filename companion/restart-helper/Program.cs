using System.Diagnostics;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Windows.Management.Deployment;

internal static class Program
{
    // No console, UI, network requests, credentials, or arbitrary command execution.
    // Task runs as the same signed-in user, independently of the updated MSIX package.
    [STAThread]
    private static int Main(string[] args)
    {
        if(args.Length==5&&args[0]=="--watch")return Watch(args);
#if SETTINGS_UPGRADE_TEST
        if(args.Length==6&&args[0]=="--watch")return Watch(args);
#endif
        if(args.Length!=5 || !Regex.IsMatch(args[0],@"\AYtmRemote\.Companion_[a-z0-9]+\z") ||
            !Version.TryParse(args[1],out var target)||target.Revision<0 ||
            !Regex.IsMatch(args[2],@"\AYtmRemoteCompanion-Restart-[0-9a-f]{32}\z") ||
            !int.TryParse(args[3],out int oldPid)||oldPid<=0||args[4].Length>4096)return 1;
        string family=args[0],task=args[2];
        string activation;
        try{activation=Encoding.UTF8.GetString(Convert.FromBase64String(args[4]));}catch{return 1;}
        bool probe=false;
#if SETTINGS_UPGRADE_TEST
        probe=activation.StartsWith("--settings-upgrade-probe verify \"",StringComparison.Ordinal)&&activation.EndsWith('"');
#endif
        if(activation!="--background"&&!probe)return 1;
        var root=Path.GetDirectoryName(Path.GetDirectoryName(AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar))!)!;
        void Log(string message){try{File.WriteAllText(Path.Combine(root,"restart.log"),DateTimeOffset.Now.ToString("O")+" "+message);}catch{}}
        var fallback=DateTime.UtcNow.AddMinutes(6);
        var deadline=DateTime.UtcNow.AddMinutes(10);
        try
        {
            var manager=new PackageManager();
            while(DateTime.UtcNow<deadline)
            {
                try
                {
                    var pkg=manager.FindPackagesForUser("",family)
                        .Where(p=>p.Id.Name=="YtmRemote.Companion"&&p.Id.FamilyName==family&&
                            (p.Id.Publisher=="CN=YTM Remote Companion"||(probe&&p.Id.Publisher=="CN=YTM Remote Companion CI Test")))
                        .OrderByDescending(p=>VersionOf(p.Id.Version)).FirstOrDefault();
                    if(pkg!=null)
                    {
                        var version=VersionOf(pkg.Id.Version);
                        var exe=Path.Combine(pkg.InstalledLocation.Path,"YtmCompanion.exe");
                        bool running=RunningAt(exe),upgraded=version>=target,oldAlive=OldRunning(oldPid);
                        if(upgraded&&running){Log("Updated companion already running.");return 0;}
                        if((upgraded||DateTime.UtcNow>=fallback)&&!oldAlive)
                        {
                            if(running){Log("Existing companion still running.");return 0;}
                            uint pid=Activate(family+"!Companion",activation);
                            if(!probe){Thread.Sleep(3000);if(!RunningAt(exe))throw new InvalidOperationException("Startup incomplete");}
                            Log("Activated companion "+version+" (PID "+pid+").");return 0;
                        }
                        if(DateTime.UtcNow>=fallback&&oldAlive&&!upgraded){Log("Update not completed; original companion still running.");return 0;}
                    }
                }
                catch(Exception e){Log("Restart retry: "+e.GetType().Name);}
                Thread.Sleep(3000);
            }
            Log("Restart timed out; open YTM Remote Companion from Start.");return 2;
        }
        catch(Exception e){Log("Restart failed: "+e.GetType().Name);return 2;}
        finally
        {
            try
            {
                dynamic service=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service")!)!;
                service.Connect();dynamic folder=service.GetFolder("\\");folder.DeleteTask(task,0);
            }catch{}
        }
    }
    private static int Watch(string[] args)
    {
        if(!Regex.IsMatch(args[1],@"\AYtmRemote\.Companion_[a-z0-9]+\z")||!Version.TryParse(args[2],out var version)||
            !int.TryParse(args[3],out int pid)||pid<=0||!long.TryParse(args[4],out long started))return 1;
        string dir=AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
        string? root=Path.GetDirectoryName(dir);
        if(root==null||Path.GetFileName(root)!="CrashRecovery"||!Regex.IsMatch(Path.GetFileName(dir),@"\A[0-9a-f]{32}\z"))return 1;
        string stop=Path.Combine(dir,"stop");
        bool test=false;
#if SETTINGS_UPGRADE_TEST
        test=args.Length==6;
#endif
        void Log(string message){try{File.WriteAllText(Path.Combine(root,"crash-recovery.log"),DateTimeOffset.Now.ToString("O")+" "+message);}catch{}}
        string phase="package lookup";
        var ready=Path.Combine(dir,"ready");
        bool keepTask=false;
        try
        {
            if(File.Exists(stop))return 0;
            // The logon SID binds recovery to the original interactive Windows session. Do not revive an old session after logoff or reboot.
            var logonSid=WindowsIdentity.GetCurrent().Groups?.Select(g=>g.Value).FirstOrDefault(g=>g.StartsWith("S-1-5-5-",StringComparison.Ordinal));
            if(string.IsNullOrEmpty(logonSid)){Log("Could not verify interactive logon identity.");return 1;}
            bool previouslyArmed=File.Exists(ready)&&File.ReadAllText(ready)==logonSid;
            if(File.Exists(ready)&&!previouslyArmed){Log("Previous logon ended; removing recovery task.");return 0;}
            var manager=new PackageManager();
            Windows.ApplicationModel.Package? Find()=>manager.FindPackagesForUser("",args[1]).FirstOrDefault(p=>p.Id.Name=="YtmRemote.Companion"&&p.Id.FamilyName==args[1]&&p.Id.Publisher==(test?"CN=YTM Remote Companion CI Test":"CN=YTM Remote Companion")&&VersionOf(p.Id.Version)==version);
            var pkg=Find();if(pkg==null){Log("Watcher could not find the expected installed package.");return 1;}
            string exe=Path.Combine(pkg.InstalledLocation.Path,"YtmCompanion.exe");
            // Keep a kernel process handle from identity verification until exit. This avoids
            // Process.MainModule and Process.ExitCode races across sessions and package activation.
            phase="open process";
            using var parent=OpenProcess(0x00101000,false,pid);
            bool gone=false;
            if(parent.IsInvalid)
            {
                int error=Marshal.GetLastWin32Error();
                if(error!=87||!previouslyArmed)throw new Win32Exception(error);
                gone=true;
            }
            else
            {
                phase="verify process creation time";
                if(!GetProcessTimes(parent,out long created,out _,out _,out _))throw new Win32Exception(Marshal.GetLastWin32Error());
                // PID reused: only a previously verified same-logon watcher may recover.
                if(DateTime.FromFileTimeUtc(created).Ticks!=started)
                {
                    if(!previouslyArmed){Log("Watcher process identity mismatch.");return 1;}
                    gone=true;
                }
                else
                {
                    phase="verify process image";
                    var image=new StringBuilder(32768);int length=image.Capacity;
                    if(!QueryFullProcessImageName(parent,0,image,ref length))
                    {
                        if(!previouslyArmed||WaitForSingleObject(parent,0)!=0)throw new Win32Exception(Marshal.GetLastWin32Error());
                        gone=true;
                    }
                    else if(!string.Equals(image.ToString(),exe,StringComparison.OrdinalIgnoreCase)){Log("Watcher process image mismatch.");return 1;}
                }
            }
            if(!gone)
            {
                phase="arm watcher";
                // Only an authenticated handle may arm future scheduled recovery.
                File.WriteAllText(Path.Combine(dir,"watcher-pid"),Environment.ProcessId.ToString(System.Globalization.CultureInfo.InvariantCulture));
                File.WriteAllText(ready,logonSid);Log("Watcher armed.");
                phase="wait for process exit";
                if(WaitForSingleObject(parent,0xffffffff)!=0)throw new Win32Exception(Marshal.GetLastWin32Error());
                phase="read exit code";
                if(!GetExitCodeProcess(parent,out uint code))throw new Win32Exception(Marshal.GetLastWin32Error());
                if(File.Exists(stop)||code==0){Log("Watcher observed intentional or zero-code exit.");return 0;}
                Log("Unexpected nonzero exit observed.");
            }
            else Log("Scheduled fallback: previously armed watcher and companion are gone.");
            phase="check installed package after exit";
            Thread.Sleep(5000);
            if(File.Exists(stop)||Find()==null||RunningAt(exe))return 0;
            // Bound the whole crash loop across re-launched instances: at most three attempts / ten minutes.
            phase="check recovery retry budget";
            var path=Path.Combine(root,"attempts.txt");
            using var mutex=new Mutex(false,@"Local\YtmRemoteCompanionCrashBudget");
            bool locked=false;
            try
            {
                try{locked=mutex.WaitOne(3000);}catch(AbandonedMutexException){locked=true;}
                if(!locked)return 2;
                long now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                var recent=(File.Exists(path)&&new FileInfo(path).Length<2048?File.ReadAllLines(path):Array.Empty<string>())
                    .Select(x=>long.TryParse(x,out var value)?value:0).Where(x=>x>now-600&&x<=now).TakeLast(3).ToList();
                if(recent.Count>=3){Log("Crash recovery paused: retry limit reached.");return 2;}
                recent.Add(now);File.WriteAllLines(path,recent.Select(x=>x.ToString(System.Globalization.CultureInfo.InvariantCulture)));
                if(File.Exists(stop)||Find()==null||RunningAt(exe))return 0;
                string activation="--background";
#if SETTINGS_UPGRADE_TEST
                if(test)activation="--settings-upgrade-probe crash-recovered \""+Path.GetFullPath(Encoding.UTF8.GetString(Convert.FromBase64String(args[5])))+"\"";
#endif
                phase="activate companion";
                Activate(args[1]+"!Companion",activation);
                Log("Unexpected exit detected; companion activation requested.");return 0;
            }
            finally{if(locked)mutex.ReleaseMutex();}
        }
        catch(Exception e){Log("Crash recovery failed at "+phase+": "+e.GetType().Name+" (0x"+e.HResult.ToString("X8")+")");keepTask=phase=="activate companion"&&!File.Exists(stop);return 2;}
        finally{if(!keepTask){try{File.WriteAllText(Path.Combine(dir,"finished"),"done");}catch{}try{dynamic service=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service")!)!;service.Connect();dynamic folder=service.GetFolder("\\");folder.DeleteTask("YtmRemoteCompanion-Watch-"+Path.GetFileName(dir),0);}catch{}}}
    }
    [DllImport("kernel32.dll",SetLastError=true)]
    private static extern SafeProcessHandle OpenProcess(uint access,[MarshalAs(UnmanagedType.Bool)]bool inherit,int pid);
    [DllImport("kernel32.dll",SetLastError=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetProcessTimes(SafeProcessHandle process,out long creation,out long exit,out long kernel,out long user);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryFullProcessImageName(SafeProcessHandle process,int flags,StringBuilder name,ref int size);
    [DllImport("kernel32.dll",SetLastError=true)]
    private static extern uint WaitForSingleObject(SafeProcessHandle handle,uint milliseconds);
    [DllImport("kernel32.dll",SetLastError=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetExitCodeProcess(SafeProcessHandle process,out uint code);
    private static Version VersionOf(Windows.ApplicationModel.PackageVersion v)=>new(v.Major,v.Minor,v.Build,v.Revision);
    private static bool OldRunning(int pid)
    {
        try{using var p=Process.GetProcessById(pid);return !p.HasExited&&p.ProcessName.Equals("YtmCompanion",StringComparison.OrdinalIgnoreCase);}catch{return false;}
    }
    private static bool RunningAt(string exe)
    {
        var processes=Process.GetProcessesByName("YtmCompanion");
        try
        {
            foreach(var p in processes)
            {
                try{if(!p.HasExited&&string.Equals(p.MainModule?.FileName,exe,StringComparison.OrdinalIgnoreCase))return true;}catch{}
            }
            return false;
        }
        finally{foreach(var p in processes)p.Dispose();}
    }
    [ComImport,Guid("2e941141-7f97-4756-ba1d-9decde894a3d"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IActivation
    {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)]string appUserModelId,[MarshalAs(UnmanagedType.LPWStr)]string arguments,uint options,out uint processId);
    }
    private static uint Activate(string aumid,string args)
    {
        var instance=Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"))!)!;
        try{Marshal.ThrowExceptionForHR(((IActivation)instance).ActivateApplication(aumid,args,0,out uint pid));return pid;}
        finally{Marshal.ReleaseComObject(instance);}
    }
}
