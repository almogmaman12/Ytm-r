// Test-only typed interoperability fixture. No enrollment, wire parser, durable
// client store, connection, command or production wake integration is enabled.
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
internal static class WakeReconnectProofTests
{
    const long MaxSafe=9007199254740991L;
    private sealed record Enrollment(string Scope,string Instance,string Role,string GrantId,long Generation,long IssuedAt,long ExpiresAt,string PublicKey);
    private sealed record Notice(string Kind,string Scope,string Instance,string Role,string GrantId,long Generation,string Nonce,long IssuedAt,long ExpiresAt,string Signature);
    private sealed record ClaimRequest(string Scope,string Instance,string Role,string GrantId,long Generation,string PublicKey,long GrantIssuedAt,long GrantExpiresAt,string Nonce,long IssuedAt,long ExpiresAt);
    static bool Hex(string? s,int len)=>s is not null&&s.Length==len&&s.All(c=>(c>='0'&&c<='9')||(c>='a'&&c<='f'));
    static bool Time(long t)=>t>=0&&t<=MaxSafe;
    static byte[] Payload(Notice n)=>JsonSerializer.SerializeToUtf8Bytes(new object[]{"YTM_WAKE_RECONNECT_P256_V1",n.Kind,n.Scope,n.Instance,n.Role,n.GrantId,n.Generation,n.Nonce,n.IssuedAt,n.ExpiresAt});
    static bool Verify(Notice n,string pub)
    {
        var raw=Convert.FromHexString(pub);
        using var k=ECDsa.Create(new ECParameters{Curve=ECCurve.NamedCurves.nistP256,Q=new ECPoint{X=raw[1..33],Y=raw[33..65]}});
        return k.VerifyData(Payload(n),Convert.FromHexString(n.Signature),HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }
    static async Task<bool> Accept(Notice n,Enrollment e,Func<ClaimRequest,Task<bool>> claim,Func<long> clock)
    {
        try
        {
            if(!Hex(e.Scope,32)||!Hex(e.Instance,32)||!Hex(e.GrantId,32)||n.Scope!=e.Scope||n.Instance!=e.Instance||n.GrantId!=e.GrantId||
                e.Role!="native"||n.Role!=e.Role||n.Kind!="reconnect"||e.Generation<=0||e.Generation>MaxSafe||n.Generation!=e.Generation||
                !Hex(e.PublicKey,130)||!e.PublicKey.StartsWith("04",StringComparison.Ordinal)||!Hex(n.Nonce,32)||!Hex(n.Signature,128)||
                !Time(e.IssuedAt)||!Time(e.ExpiresAt)||!Time(n.IssuedAt)||!Time(n.ExpiresAt)||e.ExpiresAt-e.IssuedAt<=0||e.ExpiresAt-e.IssuedAt>86400000||
                n.ExpiresAt-n.IssuedAt<=0||n.ExpiresAt-n.IssuedAt>120000||n.IssuedAt<e.IssuedAt||n.ExpiresAt>e.ExpiresAt)return false;
            bool Live(){long at=clock();return Time(at)&&at>=n.IssuedAt&&at<n.ExpiresAt;}
            if(!Live()||!Verify(n,e.PublicKey)||!Live())return false;
            // A real caller must independently prove the current enrollment,
            // revocation, clock high-water and durable atomic nonce; no default.
            if(!await claim(new ClaimRequest(e.Scope,e.Instance,e.Role,e.GrantId,e.Generation,e.PublicKey,e.IssuedAt,e.ExpiresAt,n.Nonce,n.IssuedAt,n.ExpiresAt)))return false;
            return Live();
        }
        catch{return false;}
    }
    static void Require(bool value,string why){if(!value)throw new Exception(why);}
    public static async Task Run()
    {
        const string pub="04743ddb5669ae756dbb51542f103156249812197f57f547ed2cb3dc0079529d052e6e96092352094f374ea364d809d5ac2cd3548d48252387bb54c3c3c49b3ab9";
        const string sig="a4f95c12c355ae2fba9f6fb0e7b6cc9b26b7dadc6a2f73add22663ddb8efa6a2397f10eec525ec8e0a25c76611615319fc087a7fe0af72a0453257fce2de52cc";
        const string agentSig="04c03bd60fe13ff7195fd3ec6db8f1cb5e34f5ee51f67833324c1336371c983e903d384dad14e99df11d020b1d026be267bda942444230d967101b2bb8ecb420";
        var e=new Enrollment(new string('a',32),new string('b',32),"native",new string('c',32),7,999000,4600000,pub);
        var n=new Notice("reconnect",e.Scope,e.Instance,e.Role,e.GrantId,e.Generation,new string('d',32),1000000,1120000,sig);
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
        at=1000000;seen.Clear();var outcomes=await Task.WhenAll(Task.Run(()=>Accept(n,e,Mark,()=>at)),Task.Run(()=>Accept(n,e,Mark,()=>at)));Require(outcomes.Count(x=>x)==1,"Concurrent replay accepted");
    }
}
