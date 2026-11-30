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
            // WindowsIdentity.Groups omits some token groups, including logon SIDs.
            // TokenStatistics.AuthenticationId identifies the actual Windows logon instead.
            phase="verify logon identity";
            var (logonId, logonTime)=ReadLogonIdentity();
            string logonMarker=logonId+"|"+logonTime.ToString(System.Globalization.CultureInfo.InvariantCulture);
            bool previouslyArmed=File.Exists(ready)&&File.ReadAllText(ready)==logonMarker;
            if(File.Exists(ready)&&!previouslyArmed){Log("Previous logon ended; removing recovery task.");return 0;}
            var manager=new PackageManager();
            Windows.ApplicationModel.Package? Find()=>manager.FindPackagesForUser("",args[1]).Where(p=>p.Id.Name=="YtmRemote.Companion"&&p.Id.FamilyName==args[1]&&p.Id.Publisher==(test?"CN=YTM Remote Companion CI Test":"CN=YTM Remote Companion")&&VersionOf(p.Id.Version)>=version).OrderByDescending(p=>VersionOf(p.Id.Version)).FirstOrDefault();
            var pkg=Find();if(pkg==null){Log("Watcher could not find the expected installed package.");keepTask=previouslyArmed&&PackageWaitAllowed(dir);return 1;}
            try{File.Delete(Path.Combine(dir,"package-wait"));}catch{}
            bool newer=VersionOf(pkg.Id.Version)>version;
            if(newer&&!previouslyArmed){Log("Unarmed watcher cannot recover an updated package.");return 1;}
            string exe=Path.Combine(pkg.InstalledLocation.Path,"YtmCompanion.exe");
            bool zeroExit=false,frozen=false;
            string heartbeat=Path.Combine(dir,"heartbeat");
            int timeout=180;
#if SETTINGS_UPGRADE_TEST
            if(test&&Encoding.UTF8.GetString(Convert.FromBase64String(args[5])).EndsWith("freeze-result.txt",StringComparison.Ordinal))timeout=15;
#endif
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
                    else if(!string.Equals(image.ToString(),exe,StringComparison.OrdinalIgnoreCase)){
                        if(newer&&previouslyArmed){keepTask=true;Log("Package changed; waiting for previous process to exit.");return 0;}
                        Log("Watcher process image mismatch.");return 1;
                    }
                }
            }
            if(!gone)
            {
                phase="arm watcher";
                // Only an authenticated handle may arm future scheduled recovery.
                File.WriteAllText(Path.Combine(dir,"watcher-pid"),Environment.ProcessId.ToString(System.Globalization.CultureInfo.InvariantCulture));
                File.WriteAllText(ready,logonMarker);Log("Watcher armed.");
                phase="watch process and heartbeat";
                // Awake time excludes standby/hibernate. Require a stale valid heartbeat twice.
                int staleChecks=0;
                while(true)
                {
                    uint wait=WaitForSingleObject(parent,5000);
                    if(wait==0)break;
                    if(wait!=258)throw new Win32Exception(Marshal.GetLastWin32Error());
                    if(File.Exists(stop))return 0;
                    if(HeartbeatStale(heartbeat,timeout))
                    {
                        if(++staleChecks>=2){frozen=true;break;}
                    }
                    else staleChecks=0;
                }
                if(!frozen)
                {
                    phase="read exit code";
                    if(!GetExitCodeProcess(parent,out uint code))throw new Win32Exception(Marshal.GetLastWin32Error());
                    if(File.Exists(stop)){Log("Watcher observed intentional exit.");return 0;}
                    zeroExit=code==0;
                    Log(zeroExit?"Unmarked zero-code exit; checking package replacement.":"Unexpected nonzero exit observed.");
                }
                else Log("UI heartbeat stalled; checking recovery eligibility.");
            }
            else Log("Scheduled fallback: previously armed watcher and companion are gone.");
            phase="check installed package after exit";
            if(!frozen)
            {
                // A background MSIX replacement can temporarily hide the package or end with exit code zero.
                // Wait for the signed newer package; do not resurrect a clean same-version zero-code exit.
                var until=DateTime.UtcNow.AddSeconds(zeroExit?180:30);
                Thread.Sleep(5000);
                while(true)
                {
                    if(File.Exists(stop))return 0;
                    pkg=Find();
                    if(pkg!=null&&VersionOf(pkg.Id.Version)>version)break;
                    if(!zeroExit&&pkg!=null)break;
                    if(DateTime.UtcNow>=until){keepTask=pkg==null&&PackageWaitAllowed(dir);return 0;}
                    Thread.Sleep(3000);
                }
                exe=Path.Combine(pkg!.InstalledLocation.Path,"YtmCompanion.exe");
                if(RunningAt(exe))return 0;
            }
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
                if(File.Exists(stop))return 0;
                var installed=Find();
                if(installed==null){keepTask=PackageWaitAllowed(dir);return 0;}
                if(frozen)
                {
                    // Do not terminate during package replacement or if the UI recovered.
                    if(VersionOf(installed.Id.Version)!=version||!HeartbeatStale(heartbeat,timeout)||WaitForSingleObject(parent,0)!=258)
                    {keepTask=true;return 0;}
                    // Acquire terminate rights only for the exact previously authenticated process, then recheck creation time.
                    using var killer=OpenProcess(0x00101001,false,pid);
                    if(killer.IsInvalid||!GetProcessTimes(killer,out long creation,out _,out _,out _)||DateTime.FromFileTimeUtc(creation).Ticks!=started)
                    {keepTask=true;return 0;}
                    if(File.Exists(stop)||!HeartbeatStale(heartbeat,timeout)){keepTask=true;return 0;}
                    phase="terminate stalled companion";
                    if(!TerminateProcess(killer,17)||WaitForSingleObject(killer,10000)!=0)throw new Win32Exception(Marshal.GetLastWin32Error());
                    Log("Stalled companion terminated after heartbeat timeout.");
                }
                exe=Path.Combine(installed.InstalledLocation.Path,"YtmCompanion.exe");
                if(File.Exists(stop)||RunningAt(exe))return 0;
                string activation="--background";
#if SETTINGS_UPGRADE_TEST
                if(test)activation="--settings-upgrade-probe crash-recovered \""+Path.GetFullPath(Encoding.UTF8.GetString(Convert.FromBase64String(args[5])))+"\"";
#endif
                phase="activate companion";
                Activate(args[1]+"!Companion",activation);
                Log(frozen?"Heartbeat recovery activation requested.":VersionOf(installed.Id.Version)>version?"Updated companion activation requested.":"Unexpected exit detected; companion activation requested.");return 0;
            }
            finally{if(locked)mutex.ReleaseMutex();}
        }
        catch(Exception e){Log("Crash recovery failed at "+phase+": "+e.GetType().Name+" (0x"+e.HResult.ToString("X8")+")");keepTask=(phase=="activate companion"||phase=="terminate stalled companion")&&!File.Exists(stop);return 2;}
        finally{if(!keepTask){try{File.WriteAllText(Path.Combine(dir,"finished"),"done");}catch{}try{dynamic service=Activator.CreateInstance(Type.GetTypeFromProgID("Schedule.Service")!)!;service.Connect();dynamic folder=service.GetFolder("\\");folder.DeleteTask("YtmRemoteCompanion-Watch-"+Path.GetFileName(dir),0);}catch{}}}
    }
    [DllImport("kernel32.dll")]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryUnbiasedInterruptTime(out ulong ticks);
    [DllImport("kernel32.dll",SetLastError=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool TerminateProcess(SafeProcessHandle process,uint exitCode);
    private static bool PackageWaitAllowed(string dir)
    {
        try
        {
            if(!QueryUnbiasedInterruptTime(out ulong ticks))return false;
            long now=(long)(ticks/10000000);string path=Path.Combine(dir,"package-wait");
            if(!File.Exists(path)){File.WriteAllText(path,now.ToString(System.Globalization.CultureInfo.InvariantCulture));return true;}
            return long.TryParse(File.ReadAllText(path),out long first)&&now>=first&&now-first<180;
        }catch{return false;}
    }
    private static bool HeartbeatStale(string path,int seconds)
    {
        try
        {
            if(!QueryUnbiasedInterruptTime(out ulong ticks)||!File.Exists(path)||new FileInfo(path).Length>64)return false;
            long now=(long)(ticks/10000000);
            return long.TryParse(File.ReadAllText(path),out long last)&&last>0&&now>=last&&now-last>=seconds;
        }
        catch{return false;}
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Luid { public uint Low; public int High; }
    [StructLayout(LayoutKind.Sequential)]
    private struct TokenStatistics
    {
        public Luid TokenId, AuthenticationId;
        public long ExpirationTime;
        public int TokenType, ImpersonationLevel;
        public uint DynamicCharged, DynamicAvailable, GroupCount, PrivilegeCount;
        public Luid ModifiedId;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct LsaUnicodeString { public ushort Length, MaximumLength; public IntPtr Buffer; }
    [StructLayout(LayoutKind.Sequential)]
    private struct LogonSessionPrefix
    {
        public uint Size;
        public Luid LogonId;
        public LsaUnicodeString UserName, LogonDomain, AuthenticationPackage;
        public uint LogonType, Session;
        public IntPtr Sid;
        public long LogonTime;
    }
    [DllImport("advapi32.dll",SetLastError=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetTokenInformation(SafeAccessTokenHandle token,int informationClass,out TokenStatistics statistics,int size,out int returned);
    [DllImport("secur32.dll")]
    private static extern uint LsaGetLogonSessionData(ref Luid logonId,out IntPtr buffer);
    [DllImport("secur32.dll")]
    private static extern uint LsaFreeReturnBuffer(IntPtr buffer);
    private static (string identity,long logonTime) ReadLogonIdentity()
    {
        using var identity=WindowsIdentity.GetCurrent();
        if(!GetTokenInformation(identity.AccessToken,10,out var stats,Marshal.SizeOf<TokenStatistics>(),out _))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        var id=stats.AuthenticationId;
        uint status=LsaGetLogonSessionData(ref id,out var buffer);
        if(status!=0||buffer==IntPtr.Zero)throw new InvalidOperationException("Cannot read logon session: "+status.ToString("X8"));
        try
        {
            int required=Marshal.OffsetOf<LogonSessionPrefix>(nameof(LogonSessionPrefix.LogonTime)).ToInt32()+sizeof(long);
            if(Marshal.ReadInt32(buffer)<required)throw new InvalidOperationException("Incomplete logon session data.");
            var session=Marshal.PtrToStructure<LogonSessionPrefix>(buffer);
            if(session.LogonTime<=0||session.LogonId.Low!=id.Low||session.LogonId.High!=id.High)
                throw new InvalidOperationException("Logon session identity unavailable.");
            return (identity.User!.Value+"|"+id.High.ToString("X8")+id.Low.ToString("X8")+"|"+session.Session,session.LogonTime);
        }
        finally{LsaFreeReturnBuffer(buffer);}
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
