// Staged real local DPAPI-protected consent/replay persistence. Nothing creates
// a store by default. A future independently qualified internal broker
// transport must supply current owner consent and exact hosted authority.
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

internal sealed class NativeWakeEnrollmentStore : INativeWakeEnrollmentStore
{
    internal sealed record Pin(string Binding,WakeReconnectProof.Enrollment Enrollment,string QualificationDigest,long QualificationExpiresAt,long ConsentGeneration);
    internal sealed record AuthorityCheck(Pin Pin,string Phase);
    private sealed record NonceRecord(string Nonce,long ExpiresAt);
    private sealed record State(int Version,Pin Pin,bool Active,long ClockHigh,NonceRecord[] Nonces);

    private const int MaxNonces=256,MaxBytes=128*1024;
    private const long MaxSafe=9007199254740991L;
    private static readonly byte[] Entropy=Encoding.UTF8.GetBytes("YTM_NATIVE_WAKE_ENROLLMENT_V1");
    private static readonly byte[] PreInitRevoked=Encoding.UTF8.GetBytes("YTM_NATIVE_WAKE_PREINIT_REVOKED_V1");
    private readonly bool enabled;
    private readonly Func<AuthorityCheck,CancellationToken,Task<bool>>? verifyCurrentAuthority;
    private readonly Func<long> clock;
    private readonly string folder,filePath,lockPath;

    // The production NativeMonitor's optional store remains null until the
    // qualified host/consent adapter exists. An enabled instance is not an
    // authorization: every install/read/claim uses the trusted verifier.
    internal NativeWakeEnrollmentStore(bool enabled=false,Func<AuthorityCheck,CancellationToken,Task<bool>>? verifyCurrentAuthority=null,
        Func<long>? clock=null,string? testFolder=null)
    {
        if(enabled&&verifyCurrentAuthority is null)throw new ArgumentException("Qualified wake authority is required");
        this.enabled=enabled;this.verifyCurrentAuthority=verifyCurrentAuthority;this.clock=clock??(()=>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        folder=Path.GetFullPath(testFolder??Store.Folder);
        filePath=Path.Combine(folder,"wake-enrollment.v1.dpapi");
        lockPath=Path.Combine(folder,"wake-enrollment.v1.lock");
    }
    private static bool Hex(string? s,int n)=>s is not null&&s.Length==n&&s.All(c=>(c>='0'&&c<='9')||(c>='a'&&c<='f'));
    private static bool Time(long t)=>t>=0&&t<=MaxSafe;
    private static bool Positive(long t)=>t>0&&t<=MaxSafe;
    private static bool ValidEnrollment(WakeReconnectProof.Enrollment? e)=>e is not null&&Hex(e.Scope,32)&&Hex(e.Instance,32)&&Hex(e.GrantId,32)&&e.Role=="native"&&Positive(e.Generation)&&Hex(e.PublicKey,130)&&e.PublicKey.StartsWith("04",StringComparison.Ordinal)&&Time(e.IssuedAt)&&Time(e.ExpiresAt)&&e.ExpiresAt>e.IssuedAt&&e.ExpiresAt-e.IssuedAt<=86400000;
    private static bool ValidPin(Pin? p)=>p is not null&&Hex(p.Binding,64)&&ValidEnrollment(p.Enrollment)&&Hex(p.QualificationDigest,64)&&Time(p.QualificationExpiresAt)&&p.QualificationExpiresAt>=p.Enrollment.IssuedAt&&Positive(p.ConsentGeneration);
    private static bool ValidState(State? s)
    {
        if(s is null||s.Version!=1||!ValidPin(s.Pin)||!Time(s.ClockHigh)||s.Nonces is null||s.Nonces.Length>MaxNonces)return false;
        var seen=new HashSet<string>(StringComparer.Ordinal);
        return s.Nonces.All(n=>n is not null&&Hex(n.Nonce,32)&&Time(n.ExpiresAt)&&n.ExpiresAt<=s.Pin.Enrollment.ExpiresAt&&seen.Add(n.Nonce));
    }
    private static bool Live(Pin p,long at)=>ValidPin(p)&&Time(at)&&at>=p.Enrollment.IssuedAt&&at<p.Enrollment.ExpiresAt&&at<p.QualificationExpiresAt;
    private Task<bool> Authorized(Pin p,string phase,CancellationToken ct)=>
        enabled&&!ct.IsCancellationRequested&&verifyCurrentAuthority is not null?verifyCurrentAuthority(new AuthorityCheck(p,phase),ct):Task.FromResult(false);
    private static void RejectLink(string path)
    {
        if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new IOException("Wake state path unconfirmed.");
    }
    private State? ReadLocked()
    {
        if(!File.Exists(filePath))return null;
        RejectLink(filePath);
        using var stream=new FileStream(filePath,FileMode.Open,FileAccess.Read,FileShare.Read,4096,FileOptions.SequentialScan);
        if(stream.Length<=0||stream.Length>MaxBytes)throw new InvalidDataException("Invalid wake state.");
        var raw=new byte[checked((int)stream.Length)];stream.ReadExactly(raw);
        var plain=ProtectedData.Unprotect(raw,Entropy,DataProtectionScope.CurrentUser);
        try
        {
            if(plain.Length<=0||plain.Length>MaxBytes)throw new InvalidDataException("Invalid wake state.");
            // Strict JSON shape, including rejection of unknown/duplicate fields,
            // prevents a permissive deserialize from accepting another format.
            using var json=JsonDocument.Parse(plain,new JsonDocumentOptions{MaxDepth=8});
            var root=json.RootElement;
            static bool Exact(JsonElement e,params string[] names)=>e.ValueKind==JsonValueKind.Object&&e.EnumerateObject().Count()==names.Length&&names.All(n=>e.EnumerateObject().Count(p=>p.NameEquals(n))==1);
            if(!Exact(root,"Version","Pin","Active","ClockHigh","Nonces"))throw new InvalidDataException("Invalid wake schema.");
            var pin=root.GetProperty("Pin");if(!Exact(pin,"Binding","Enrollment","QualificationDigest","QualificationExpiresAt","ConsentGeneration"))throw new InvalidDataException("Invalid wake pin.");
            if(!Exact(pin.GetProperty("Enrollment"),"Scope","Instance","Role","GrantId","Generation","IssuedAt","ExpiresAt","PublicKey"))throw new InvalidDataException("Invalid wake enrollment.");
            var nonces=root.GetProperty("Nonces");if(nonces.ValueKind!=JsonValueKind.Array||nonces.GetArrayLength()>MaxNonces||nonces.EnumerateArray().Any(n=>!Exact(n,"Nonce","ExpiresAt")))throw new InvalidDataException("Invalid wake nonces.");
            var s=JsonSerializer.Deserialize<State>(plain);return ValidState(s)?s:throw new InvalidDataException("Invalid wake state.");
        }
        finally{CryptographicOperations.ZeroMemory(plain);}
    }
    [DllImport("kernel32.dll",EntryPoint="MoveFileExW",CharSet=CharSet.Unicode,SetLastError=true,ExactSpelling=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool MoveFileEx(string existing,string target,uint flags);
    private const uint MoveReplaceExisting=1,MoveWriteThrough=8;
    private void WriteLocked(State s,CancellationToken ct)
    {
        if(!ValidState(s)||ct.IsCancellationRequested)throw new InvalidDataException("Wake state unconfirmed.");
        var plain=JsonSerializer.SerializeToUtf8Bytes(s);
        try
        {
            var bytes=ProtectedData.Protect(plain,Entropy,DataProtectionScope.CurrentUser);
            if(bytes.Length>MaxBytes)throw new InvalidDataException("Wake state exceeds limit.");
            if(File.Exists(filePath))RejectLink(filePath);
            var temp=Path.Combine(folder,".wake-"+Guid.NewGuid().ToString("N")+".tmp");
            try
            {
                using(var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,4096,FileOptions.WriteThrough))
                {stream.Write(bytes);stream.Flush(flushToDisk:true);}
                ct.ThrowIfCancellationRequested();
                // One same-directory atomic replacement with write-through.
                // No settings mirror/backup and no fallback to stale nonce state.
                if(!MoveFileEx(temp,filePath,MoveReplaceExisting|MoveWriteThrough))throw new IOException("Wake commit unconfirmed.");
                // Record arrays use reference equality; compare canonical
                // serialized bytes on independent DPAPI readback.
                var read=ReadLocked();if(read is null||!JsonSerializer.SerializeToUtf8Bytes(read).AsSpan().SequenceEqual(plain))throw new IOException("Wake readback unconfirmed.");
            }
            finally{try{if(File.Exists(temp))File.Delete(temp);}catch{}}
        }
        finally{CryptographicOperations.ZeroMemory(plain);}
    }
    private T Locked<T>(bool create,Func<State?,T> apply,CancellationToken ct,bool revokePreInit=false)
    {
        ct.ThrowIfCancellationRequested();
        if(!Directory.Exists(folder)){if(!create)return apply(null);Directory.CreateDirectory(folder);}
        RejectLink(folder);
        // Existing lock without state means an interrupted claim or missing
        // durable record. Never silently recreate it from an older grant.
        if(!File.Exists(filePath)&&!create)return apply(null);
        if(File.Exists(filePath)&&!File.Exists(lockPath))throw new InvalidDataException("Wake lock missing for existing state.");
        bool fresh=false;
        FileStream l;
        try{l=new FileStream(lockPath,FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None,4096,FileOptions.WriteThrough);fresh=true;}
        catch(IOException){if(!File.Exists(lockPath))throw;RejectLink(lockPath);l=new FileStream(lockPath,FileMode.Open,FileAccess.ReadWrite,FileShare.None);}
        // A persistent exclusive lock file avoids same-user process races.
        // Contention is an ordinary fail-closed outcome, never a bypass.
        using(l){RejectLink(lockPath);ct.ThrowIfCancellationRequested();var old=ReadLocked();
            if(old is null)
            {
                if(!fresh&&!revokePreInit)throw new InvalidDataException("Wake state missing after initialization.");
                if(revokePreInit)
                {
                    // A successful revocation must beat a first installer
                    // that is still awaiting current authority. Persist the
                    // tombstone inside the same exclusive lock sentinel;
                    // never turn an unrelated corrupt/missing state into an ACK.
                    if(fresh)
                    {
                        l.Write(PreInitRevoked);l.Flush(flushToDisk:true);
                    }
                    if(l.Length!=PreInitRevoked.Length)throw new InvalidDataException("Wake pre-init revocation unconfirmed.");
                    l.Position=0;var actual=new byte[PreInitRevoked.Length];l.ReadExactly(actual);
                    if(!actual.AsSpan().SequenceEqual(PreInitRevoked))throw new InvalidDataException("Wake pre-init revocation unconfirmed.");
                }
            }
            else if(fresh||l.Length!=0)throw new InvalidDataException("Wake lock inconsistent with existing state.");
            return apply(old);}

    }
    private Func<long> OperationClock()
    {
        long high=-1;
        return ()=>{long at=clock();if(!Time(at)||at<high)throw new InvalidDataException("Wake clock unconfirmed.");high=at;return at;};
    }
    private bool Current(Pin p,Func<long> sample,CancellationToken ct)=>Locked(false,s=>
    {
        long at=sample();return s is not null&&s.Active&&s.Pin==p&&Live(p,at)&&at>=s.ClockHigh&&!ct.IsCancellationRequested;
    },ct);
    internal async Task<bool> InstallVerifiedAsync(Pin pin,CancellationToken ct)
    {
        if(!enabled)return false;
        try
        {
            var sample=OperationClock();long before=sample();if(!Live(pin,before)||!await Authorized(pin,"install",ct))return false;
            bool stored=Locked(true,s=>
            {
                long at=sample();if(!Live(pin,at)||at<before||s is not null&&at<s.ClockHigh)return false;
                if(s is not null)
                {
                    var old=s.Pin;
                    if(old==pin||pin.ConsentGeneration<old.ConsentGeneration||pin.Binding==old.Binding&&pin.Enrollment.Generation<=old.Enrollment.Generation||
                        pin.Binding!=old.Binding&&(s.Active||pin.ConsentGeneration<=old.ConsentGeneration))return false;
                }
                WriteLocked(new State(1,pin,true,at,Array.Empty<NonceRecord>()),ct);return true;
            },ct);
            return stored&&await Authorized(pin,"installed",ct)&&Current(pin,sample,ct);
        }
        catch{return false;}
    }
    public async Task<WakeReconnectProof.Enrollment?> ReadCurrentAsync(string binding,CancellationToken ct)
    {
        if(!enabled||!Hex(binding,64))return null;
        try
        {
            var sample=OperationClock();Pin? pin=Locked<Pin?>(false,s=>{long at=sample();return s is not null&&s.Active&&s.Pin.Binding==binding&&Live(s.Pin,at)&&at>=s.ClockHigh?s.Pin:null;},ct);
            return pin is not null&&await Authorized(pin,"read",ct)&&Current(pin,sample,ct)?pin.Enrollment:null;
        }catch{return null;}
    }
    public async Task<bool> ClaimAsync(string binding,WakeReconnectProof.ClaimRequest c,CancellationToken ct)
    {
        if(!enabled||!Hex(binding,64)||c is null)return false;
        try
        {
            var e=new WakeReconnectProof.Enrollment(c.Scope,c.Instance,c.Role,c.GrantId,c.Generation,c.GrantIssuedAt,c.GrantExpiresAt,c.PublicKey);
            if(!ValidEnrollment(e)||!Hex(c.Nonce,32)||!Time(c.IssuedAt)||!Time(c.ExpiresAt)||c.ExpiresAt<=c.IssuedAt||c.ExpiresAt-c.IssuedAt>120000||c.IssuedAt<e.IssuedAt||c.ExpiresAt>e.ExpiresAt)return false;
            var sample=OperationClock();long before=sample();if(!Time(before)||before<c.IssuedAt||before>=c.ExpiresAt)return false;
            Pin? pin=Locked<Pin?>(false,s=>s is not null&&s.Active&&s.Pin.Binding==binding&&s.Pin.Enrollment==e?s.Pin:null,ct);
            if(pin is null||!await Authorized(pin,"claim",ct))return false;
            bool marked=Locked(false,s=>
            {
                long at=sample();if(s is null||!s.Active||s.Pin!=pin||!Live(pin,at)||at<s.ClockHigh||at<before||at<c.IssuedAt||at>=c.ExpiresAt||s.Nonces.Any(n=>n.Nonce==c.Nonce))return false;
                var live=s.Nonces.Where(n=>n.ExpiresAt>at).ToList();if(live.Count>=MaxNonces)return false;
                live.Add(new NonceRecord(c.Nonce,c.ExpiresAt));WriteLocked(s with{ClockHigh=at,Nonces=live.ToArray()},ct);return true;
            },ct);
            return marked&&await Authorized(pin,"claimed",ct)&&Current(pin,sample,ct)&&sample()<c.ExpiresAt;
        }catch{return false;}
    }
    internal Task<bool> RevokeAsync(CancellationToken ct)
    {
        if(!enabled)return Task.FromResult(false);
        try{return Task.FromResult(Locked(true,s=>
        {
            if(s is null)return true;long at=clock();
            // Revoking is safe even on an inconsistent clock. Never reduce
            // the durable floor, and never leave consent active merely due
            // to clock rollback.
            WriteLocked(s with{Active=false,ClockHigh=Time(at)?Math.Max(at,s.ClockHigh):s.ClockHigh},ct);return true;
        },ct,revokePreInit:true));}
        catch{return Task.FromResult(false);}
    }
}
