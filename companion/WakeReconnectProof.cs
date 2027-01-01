// Strict signed wake-reconnect validation shared by the native integration and
// cross-language tests. No command, endpoint, broker address, or socket authority.
using System.Security.Cryptography;
using System.Text.Json;

namespace YtmCompanion;

internal static class WakeReconnectProof
{
    const long MaxSafe=9007199254740991L;
    internal sealed record Enrollment(string Scope,string Instance,string Role,string GrantId,long Generation,long IssuedAt,long ExpiresAt,string PublicKey);
    internal sealed record Notice(string Kind,string Scope,string Instance,string Role,string GrantId,long Generation,string Nonce,long IssuedAt,long ExpiresAt,string Signature);
    internal sealed record ClaimRequest(string Scope,string Instance,string Role,string GrantId,long Generation,string PublicKey,long GrantIssuedAt,long GrantExpiresAt,string Nonce,long IssuedAt,long ExpiresAt);
    static bool Hex(string? s,int len)=>s is not null&&s.Length==len&&s.All(c=>(c>='0'&&c<='9')||(c>='a'&&c<='f'));
    static bool Time(long t)=>t>=0&&t<=MaxSafe;
    internal static byte[] Payload(Notice n)=>JsonSerializer.SerializeToUtf8Bytes(new object[]{"YTM_WAKE_RECONNECT_P256_V1",n.Kind,n.Scope,n.Instance,n.Role,n.GrantId,n.Generation,n.Nonce,n.IssuedAt,n.ExpiresAt});
    internal static bool Verify(Notice n,string pub)
    {
        var raw=Convert.FromHexString(pub);
        using var k=ECDsa.Create(new ECParameters{Curve=ECCurve.NamedCurves.nistP256,Q=new ECPoint{X=raw[1..33],Y=raw[33..65]}});
        return k.VerifyData(Payload(n),Convert.FromHexString(n.Signature),HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }
    // A claimed nonce remains consumed even if consent changes before the
    // optional retry is dispatched. Do not reuse stale stored enrollment.
    internal static async Task<bool> Reconfirm(Enrollment expected,long observed,long expires,Func<Task<Enrollment?>> current,Func<long> clock)
    {
        try
        {
            long before=clock();if(!Time(before)||before<observed||before>=expires)return false;
            if(await current()!=expected)return false;
            long after=clock();return Time(after)&&after>=before&&after<expires;
        }
        catch{return false;}
    }
    internal static async Task<bool> Accept(Notice n,Enrollment e,Func<ClaimRequest,Task<bool>> claim,Func<long> clock)
    {
        try
        {
            if(!Hex(e.Scope,32)||!Hex(e.Instance,32)||!Hex(e.GrantId,32)||n.Scope!=e.Scope||n.Instance!=e.Instance||n.GrantId!=e.GrantId||
                e.Role!="native"||n.Role!=e.Role||n.Kind!="reconnect"||e.Generation<=0||e.Generation>MaxSafe||n.Generation!=e.Generation||
                !Hex(e.PublicKey,130)||!e.PublicKey.StartsWith("04",StringComparison.Ordinal)||!Hex(n.Nonce,32)||!Hex(n.Signature,128)||
                !Time(e.IssuedAt)||!Time(e.ExpiresAt)||!Time(n.IssuedAt)||!Time(n.ExpiresAt)||e.ExpiresAt-e.IssuedAt<=0||e.ExpiresAt-e.IssuedAt>86400000||
                n.ExpiresAt-n.IssuedAt<=0||n.ExpiresAt-n.IssuedAt>120000||n.IssuedAt<e.IssuedAt||n.ExpiresAt>e.ExpiresAt)return false;
            long lastAt=-1;
            bool Live(){long at=clock();if(!Time(at)||at<lastAt)return false;lastAt=at;return at>=n.IssuedAt&&at<n.ExpiresAt;}
            if(!Live()||!Verify(n,e.PublicKey)||!Live())return false;
            // A real caller must independently prove the current enrollment,
            // revocation, clock high-water and durable atomic nonce; no default.
            if(!await claim(new ClaimRequest(e.Scope,e.Instance,e.Role,e.GrantId,e.Generation,e.PublicKey,e.IssuedAt,e.ExpiresAt,n.Nonce,n.IssuedAt,n.ExpiresAt)))return false;
            return Live();
        }
        catch{return false;}
    }
}

// Only an independently authorized, protected local enrollment implementation
// may supply this store. It MUST bind the local credentials digest, validate
// current consent/revocation and monotonic clock, and durably and atomically
// consume the exact nonce. No implementation is enabled by default.
internal interface INativeWakeEnrollmentStore
{
    Task<WakeReconnectProof.Enrollment?> ReadCurrentAsync(string localBinding,CancellationToken ct);
    Task<bool> ClaimAsync(string localBinding,WakeReconnectProof.ClaimRequest claim,CancellationToken ct);
}
