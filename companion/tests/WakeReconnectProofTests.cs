// Cross-language vectors exercise the actual shared production verifier.
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using static YtmCompanion.WakeReconnectProof;
using YtmCompanion;
internal static class WakeReconnectProofTests
{
    private sealed class MustNotRead : INativeWakeEnrollmentStore
    {
        public int Reads;
        public Task<Enrollment?> ReadCurrentAsync(string key,CancellationToken ct){Reads++;throw new Exception("Unstarted native monitor requested wake enrollment");}
        public Task<bool> ClaimAsync(string key,ClaimRequest claim,CancellationToken ct){Reads++;throw new Exception("Unauthorized nonce claim");}
    }
    static void Require(bool value,string why){if(!value)throw new Exception(why);}
    public static async Task Run()
    {
        const string pub="04743ddb5669ae756dbb51542f103156249812197f57f547ed2cb3dc0079529d052e6e96092352094f374ea364d809d5ac2cd3548d48252387bb54c3c3c49b3ab9";
        const string sig="a4f95c12c355ae2fba9f6fb0e7b6cc9b26b7dadc6a2f73add22663ddb8efa6a2397f10eec525ec8e0a25c76611615319fc087a7fe0af72a0453257fce2de52cc";
        const string agentSig="04c03bd60fe13ff7195fd3ec6db8f1cb5e34f5ee51f67833324c1336371c983e903d384dad14e99df11d020b1d026be267bda942444230d967101b2bb8ecb420";
        var e=new Enrollment(new string('a',32),new string('b',32),"native",new string('c',32),7,999000,4600000,pub);
        var n=new Notice("reconnect",e.Scope,e.Instance,e.Role,e.GrantId,e.Generation,new string('d',32),1000000,1120000,sig);
        // The actual native integration is default-off and an unstarted
        // monitor cannot read consent or consume even a presented notice.
        using(var monitor=new NativeMonitor(()=>new object(),()=>new object(),(_,_,_)=>Task.FromResult((true,""))))
            Require(!await monitor.TrySignalSignedWakeAsync(n,CancellationToken.None),"Default-off native monitor accepted wake");
        var absent=new MustNotRead();
        using(var monitor=new NativeMonitor(()=>new object(),()=>new object(),(_,_,_)=>Task.FromResult((true,"")),wakeEnrollment:absent))
            Require(!await monitor.TrySignalSignedWakeAsync(n,CancellationToken.None)&&absent.Reads==0,"No authenticated configuration accepted wake");

        const string expected="[\"YTM_WAKE_RECONNECT_P256_V1\",\"reconnect\",\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\",\"native\",\"cccccccccccccccccccccccccccccccc\",7,\"dddddddddddddddddddddddddddddddd\",1000000,1120000]";
        Require(Encoding.UTF8.GetString(Payload(n))==expected,"JS canonical wake bytes mismatch");
        Require(Verify(n,pub),"Node/WebCrypto generated P256 signature mismatch");
        var agent=n with {Role="agent",Signature=agentSig};Require(Verify(agent,pub),"Valid agent vector mismatch");
        long at=1000000;var seen=new HashSet<string>();
        Task<bool> Mark(ClaimRequest c)
        {
            Require(c.Scope==e.Scope&&c.Instance==e.Instance&&c.Role==e.Role&&c.GrantId==e.GrantId&&c.Generation==e.Generation&&c.PublicKey==e.PublicKey&&c.GrantIssuedAt==e.IssuedAt&&c.GrantExpiresAt==e.ExpiresAt,"Claim context changed");
            lock(seen){return Task.FromResult(seen.Add(c.Nonce));}
        }
        Require(await Accept(n,e,Mark,()=>at),"Valid native vector rejected");Require(!await Accept(n,e,Mark,()=>at),"Duplicate accepted");
        int unexpected=0;Task<bool> Never(ClaimRequest _){unexpected++;return Task.FromResult(true);}
        foreach(var bad in new[]{n with{Kind="play"},n with{Scope=new string('e',32)},n with{Instance=new string('e',32)},n with{GrantId=new string('e',32)},n with{Generation=8},n with{IssuedAt=at+1},n with{ExpiresAt=at+120001},n with{Signature=new string('0',128)},agent})Require(!await Accept(bad,e,Never,()=>at),"Invalid notice accepted");
        Require(!await Accept(agent,e with{Role="agent"},Never,()=>at),"Native accepted agent enrollment");Require(!await Accept(n,e with{ExpiresAt=at-1},Never,()=>at),"Expired enrollment accepted");Require(unexpected==0,"Invalid proof reached claim");
        Require(!await Accept(n,e,_=>Task.FromResult(false),()=>at),"Unconfirmed durable claim accepted");Require(!await Accept(n,e,_=>Task.FromException<bool>(new Exception("synthetic claim unavailable")),()=>at),"Failed durable claim accepted");
        Require(!await Accept(n,e,_=>{at=n.ExpiresAt;return Task.FromResult(true);},()=>at),"Expired claim accepted");
        at=1000000;int ticks=0;Require(!await Accept(n,e,_=>Task.FromResult(true),()=>++ticks==1?1000001:1000000),"Within-call clock rollback accepted");
        at=1000000;seen.Clear();var outcomes=await Task.WhenAll(Task.Run(()=>Accept(n,e,Mark,()=>at)),Task.Run(()=>Accept(n,e,Mark,()=>at)));Require(outcomes.Count(x=>x)==1,"Concurrent replay accepted");
    }
}
