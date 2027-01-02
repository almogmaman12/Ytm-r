using YtmCompanion;
using System.Security.Cryptography;
using System.Text;
using System.Net.WebSockets;
internal static class NativeWakeWorkFenceTests
{
    static void Require(bool ok,string why){if(!ok)throw new Exception(why);}
    internal static async Task Run()
    {
        using(var socket=new ClientWebSocket())using(var inner=new CancellationTokenSource())
        {
            Require(!NativeMonitor.IsAuthenticatedWakeSocketOpen(null,inner)&&!NativeMonitor.IsAuthenticatedWakeSocketOpen(socket,inner),
                "missing/non-open actual socket accepted");
            inner.Cancel();Require(!NativeMonitor.IsAuthenticatedWakeSocketOpen(socket,inner),"canceled inner lifetime accepted");
        }
        var fence=new NativeWakeWorkFence();var other=new NativeWakeWorkFence();
        var first=fence.Capture();Require(first!=null&&fence.IsCurrent(first)&&!other.IsCurrent(first)&&!fence.IsCurrent(new object()),"opaque fence");
        using(var one=fence.Enter())
        {
            Require(fence.Capture()==null&&!fence.IsCurrent(first),"active work admitted");
            using(var two=fence.Enter())Require(fence.Capture()==null,"overlapping work admitted");
            Require(fence.Capture()==null,"outer work lost");
        }
        Require(!fence.IsCurrent(first),"completed work did not invalidate");
        var second=fence.Capture();Require(fence.IsCurrent(second),"new empty proof");
        using var begun=new ManualResetEventSlim();using var release=new ManualResetEventSlim();
        var job=Task.Run(()=>{using var work=fence.Enter();begun.Set();release.Wait();});
        try{Require(begun.Wait(TimeSpan.FromSeconds(5))&&!fence.IsCurrent(second)&&fence.Capture()==null,"concurrent work admitted");}
        finally{release.Set();}
        await job;Require(!fence.IsCurrent(second)&&fence.Capture()!=null,"concurrent generation lost");
        var disposable=fence.Enter();disposable.Dispose();disposable.Dispose();Require(fence.Capture()!=null,"double disposal poisoned live tracker");
        using(var monitor=new NativeMonitor(()=>new object(),()=>new object(),(_,_,_)=>Task.FromResult((true,""))))
            Require(monitor.TryCaptureNativeWakeWork()==null&&!monitor.TryRevalidateNativeWakeWork(first),"unstarted default-off monitor accepted proof");
        var folder=Path.Combine(Path.GetTempPath(),"ytmr-wake-work-fence-"+Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(folder);
            var file=new FileFavorites(Path.Combine(folder,"favorites.bin"));var watch=new FileFavorites(Path.Combine(folder,"watches.bin"));
            var bookmark=new FileFavorites.Bookmark("synthetic-root","synthetic-document");
            Require(file.NoWakeWorkDigest(false)==null&&watch.NoWakeWorkDigest(true)==null,"missing metadata accepted");
            file.Set(bookmark,true);var before=file.NoWakeWorkDigest(false);Require(before!=null,"favorite without authorization rejected");
            var grant=file.AuthorizeAi(bookmark,"document",true,null,null);Require(file.NoWakeWorkDigest(false)==null,"active permanent AI grant admitted");
            file.RevokeAi(grant.Source);var after=file.NoWakeWorkDigest(false);Require(after!=null&&after!=before,"explicitly revoked grant remained active or invisible metadata change");
            watch.Set(bookmark,true);Require(watch.NoWakeWorkDigest(true)==null,"active watch admitted");
            watch.Set(bookmark,false);Require(watch.NoWakeWorkDigest(true)!=null,"explicit empty watch metadata rejected");
            File.WriteAllBytes(Path.Combine(folder,"watches.bin"),[1,2,3]);Require(watch.NoWakeWorkDigest(true)==null,"corrupt watch metadata accepted");
            var malformed=Encoding.UTF8.GetBytes("[{\"Root\":\"x\",\"Path\":\"y\",\"AiGrants\":null,\"AiGrants\":null}]");
            File.WriteAllBytes(Path.Combine(folder,"favorites.bin"),ProtectedData.Protect(malformed,null,DataProtectionScope.CurrentUser));
            Require(file.NoWakeWorkDigest(false)==null,"ambiguous duplicate JSON metadata accepted");
        }
        finally{try{Directory.Delete(folder,true);}catch{}}
    }
}
