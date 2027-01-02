// Staged installation-local possession identity. The existing native monitor
// supplies no store by default. No network, room credential export, generic
// signing, grant issuance, transport or detachment is introduced.
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace YtmCompanion;

internal sealed class NativeWakeDeviceKeyStore
{
    internal sealed record Context(string Binding,string Scope,string Instance,string OwnerScope,string BrokerOrigin,string IssuerPublicKey,string BrokerPublicKey);
    internal sealed record Approval(string Scope,string Instance,string Role,string DevicePublicKey,string BrokerPublicKey,long Generation,string GrantId,string ApprovalId,long IssuedAt,long ExpiresAt,long GrantExpiresAt);
    internal sealed record Envelope(string OwnerScope,string BrokerOrigin,string IssuerPublicKey,string TicketNonce,string TicketChallenge,long TicketExpiresAt,Approval Approval,string ApprovalSignature,string Signature);
    internal sealed record Grant(string Scope,string Instance,string Role,string GrantId,long Generation,long IssuedAt,long ExpiresAt,string PublicKey,string DevicePublicKey,string BrokerOrigin,string IssuerPublicKey);
    internal sealed record SocketChallenge(string Challenge,long ExpiresAt,string Ticket);
    internal sealed record TargetPinChallenge(string RoomScope,string Scope,string Instance,string Role,string OwnerScope,string OwnerSessionId,string TargetSessionId,string BindingDigest,long HeadSequence,string HeadDigest,string OwnerPinDigest,string ClientOrigin,string BrokerOrigin,string DevicePublicKey,string BrokerPublicKey,string IssuerPublicKey,long ConsentGeneration,long Generation,string QualificationDigest,string Nonce,long IssuedAt,long ExpiresAt);
    internal sealed record TargetPinReservation(string ChallengeDigest,string Nonce,string Phase,string? PreviousReceiptDigest,long ObservedAt,long ExpiresAt,string Signature);
    internal sealed record AuthorityCheck(Context Context,string Phase,string? PublicKey=null,Envelope? Envelope=null,Grant? Grant=null,string? Challenge=null,long? ExpiresAt=null,string? Ticket=null,TargetPinChallenge? TargetPin=null,TargetPinReservation? Reservation=null,string? NonceFloorPublicKey=null);
    private sealed record NonceRecord(string Domain,string Nonce,long ExpiresAt);
    private sealed record State(int Version,Context Context,string PublicKey,bool Active,long ClockHigh,NonceRecord[] Nonces);

    private const long MaxSafe=9007199254740991L;
    private const int MaxBytes=128*1024,MaxNonces=128;
    private static readonly byte[] Entropy=Encoding.UTF8.GetBytes("YTM_NATIVE_WAKE_DEVICE_KEY_METADATA_V1");
    private static readonly byte[] PreInitRevoked=Encoding.UTF8.GetBytes("YTM_NATIVE_WAKE_DEVICE_KEY_PREINIT_REVOKED_V1");
    private static readonly JsonSerializerOptions WireOptions=new(){Encoder=JavaScriptEncoder.UnsafeRelaxedJsonEscaping};
    private static readonly CngProvider Provider=CngProvider.MicrosoftSoftwareKeyStorageProvider;
    private readonly bool enabled;
    private readonly Func<AuthorityCheck,CancellationToken,Task<bool>>? verifyCurrentAuthority;
    private readonly Func<long> clock;
    private readonly string folder,filePath,lockPath;
    private readonly string? nonceFloorPublicKey;

    internal NativeWakeDeviceKeyStore(bool enabled=false,Func<AuthorityCheck,CancellationToken,Task<bool>>? verifyCurrentAuthority=null,
        Func<long>? clock=null,string? testFolder=null,string? nonceFloorPublicKey=null)
    {
        if(enabled&&verifyCurrentAuthority is null)throw new ArgumentException("Qualified wake device authority required.");
        this.enabled=enabled;this.verifyCurrentAuthority=verifyCurrentAuthority;this.nonceFloorPublicKey=nonceFloorPublicKey;this.clock=clock??(()=>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        folder=Path.GetFullPath(testFolder??Store.Folder);filePath=Path.Combine(folder,"wake-device-key.v1.dpapi");lockPath=Path.Combine(folder,"wake-device-key.v1.lock");
    }
    private static bool Hex(string? s,int n)=>s is not null&&s.Length==n&&s.All(c=>(c>='0'&&c<='9')||(c>='a'&&c<='f'));
    private static bool Pub(string? s)=>Hex(s,130)&&s!.StartsWith("04",StringComparison.Ordinal);
    private static bool Time(long at)=>at>=0&&at<=MaxSafe;
    private static bool Pos(long at)=>Time(at)&&at>0;
    private static bool Base64Url(string? s,int n)=>s is not null&&s.Length==n&&s.All(c=>char.IsAsciiLetterOrDigit(c)||c is '-' or '_');
    private static bool Origin(string? value)
    {
        return value is not null&&value.Length<=253&&value.All(c=>char.IsAsciiLetterOrDigit(c)||c is ':' or '/' or '.' or '-')&&
            Uri.TryCreate(value,UriKind.Absolute,out var u)&&u.Scheme=="https"&&u.IsDefaultPort&&u.HostNameType==UriHostNameType.Dns&&
            u.GetLeftPart(UriPartial.Authority)==value&&u.UserInfo.Length==0&&u.Query.Length==0&&u.Fragment.Length==0&&u.Host.All(c=>char.IsAsciiLetterOrDigit(c)||c is '.' or '-');
    }
    private static bool ValidContext(Context? c)=>c is not null&&Hex(c.Binding,64)&&Hex(c.Scope,32)&&Hex(c.Instance,32)&&Hex(c.OwnerScope,32)&&
        Origin(c.BrokerOrigin)&&Pub(c.IssuerPublicKey)&&Pub(c.BrokerPublicKey)&&c.IssuerPublicKey!=c.BrokerPublicKey;
    private static bool ValidState(State? s)
    {
        if(s is null||s.Version!=1||!ValidContext(s.Context)||!Pub(s.PublicKey)||s.PublicKey==s.Context.IssuerPublicKey||s.PublicKey==s.Context.BrokerPublicKey||
            !Time(s.ClockHigh)||s.Nonces is null||s.Nonces.Length>MaxNonces)return false;
        var seen=new HashSet<string>(StringComparer.Ordinal);
        return s.Nonces.All(n=>n is not null&&(n.Domain=="enroll"||n.Domain=="attach"||n.Domain=="target-pin")&&Hex(n.Nonce,32)&&Time(n.ExpiresAt)&&seen.Add(n.Domain+":"+n.Nonce));
    }
    private static byte[] Wire(params object[] fields)=>JsonSerializer.SerializeToUtf8Bytes(fields,WireOptions);
    private static string Lower(byte[] bytes)=>Convert.ToHexString(bytes).ToLowerInvariant();
    // Deterministic *local-only* KSP name over exact private metadata context.
    // If metadata is completely lost but the CNG key remains, never silently
    // generate a replacement or adopt that key without independent recovery.
    internal static string KeyName(Context c)
    {
        if(!ValidContext(c))throw new ArgumentException("Invalid wake device context.");
        return "YTM.remote.wake-device.v1."+Lower(SHA256.HashData(Wire("YTM_NATIVE_WAKE_DEVICE_CONTEXT_V1",c.Binding,c.Scope,c.Instance,c.OwnerScope,c.BrokerOrigin,c.IssuerPublicKey,c.BrokerPublicKey)));
    }
    private static T WithSigner<T>(State s,Func<ECDsaCng,T> action)
    {
        using var key=CngKey.Open(KeyName(s.Context),Provider,CngKeyOpenOptions.Silent);
        if(key.IsMachineKey||key.IsEphemeral||!key.Provider.Equals(Provider)||!key.Algorithm.Equals(CngAlgorithm.ECDsaP256)||
            key.ExportPolicy!=CngExportPolicies.None||key.KeyUsage!=CngKeyUsages.Signing)throw new CryptographicException("Wake device key policy unconfirmed.");
        using var ec=new ECDsaCng(key);
        if(PublicPoint(ec)!=s.PublicKey)throw new CryptographicException("Wake device key mismatch.");
        return action(ec);
    }
    private static bool PrivateMatches(State state)
    {
        var payload=Wire("YTM_NATIVE_WAKE_DEVICE_KEY_READBACK_V1",Lower(RandomNumberGenerator.GetBytes(32)));
        string proof=WithSigner(state,signer=>Lower(signer.SignData(payload,HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation)));
        return Verify(state.PublicKey,proof,payload);
    }
    private static string PublicPoint(ECDsa ec)
    {
        var p=ec.ExportParameters(false);
        if(p.Q.X?.Length!=32||p.Q.Y?.Length!=32)throw new CryptographicException("Wake device point unconfirmed.");
        return "04"+Lower(p.Q.X)+Lower(p.Q.Y);
    }
    private static bool Verify(string key,string signature,byte[] payload)
    {
        if(!Pub(key)||!Hex(signature,128))return false;
        try
        {
            var raw=Convert.FromHexString(key);
            using var ec=ECDsa.Create(new ECParameters{Curve=ECCurve.NamedCurves.nistP256,Q=new ECPoint{X=raw[1..33],Y=raw[33..65]}});
            return ec.VerifyData(payload,Convert.FromHexString(signature),HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
        }
        catch{return false;}
    }
    private static void RejectLink(string path){if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new IOException("Wake device metadata path unconfirmed.");}
    private State? ReadLocked()
    {
        if(!File.Exists(filePath))return null;RejectLink(filePath);
        using var f=new FileStream(filePath,FileMode.Open,FileAccess.Read,FileShare.Read,4096,FileOptions.SequentialScan);
        if(f.Length<=0||f.Length>MaxBytes)throw new InvalidDataException("Invalid wake device metadata.");
        var bytes=new byte[checked((int)f.Length)];f.ReadExactly(bytes);var plain=ProtectedData.Unprotect(bytes,Entropy,DataProtectionScope.CurrentUser);
        try
        {
            if(plain.Length<=0||plain.Length>MaxBytes)throw new InvalidDataException("Invalid wake device metadata.");
            using var doc=JsonDocument.Parse(plain,new JsonDocumentOptions{MaxDepth=8});
            static bool Exact(JsonElement v,params string[] names)=>v.ValueKind==JsonValueKind.Object&&v.EnumerateObject().Count()==names.Length&&names.All(n=>v.EnumerateObject().Count(x=>x.NameEquals(n))==1);
            var root=doc.RootElement;if(!Exact(root,"Version","Context","PublicKey","Active","ClockHigh","Nonces")||
                !Exact(root.GetProperty("Context"),"Binding","Scope","Instance","OwnerScope","BrokerOrigin","IssuerPublicKey","BrokerPublicKey"))throw new InvalidDataException("Wake device metadata schema unconfirmed.");
            var nonces=root.GetProperty("Nonces");if(nonces.ValueKind!=JsonValueKind.Array||nonces.GetArrayLength()>MaxNonces||nonces.EnumerateArray().Any(x=>!Exact(x,"Domain","Nonce","ExpiresAt")))throw new InvalidDataException("Wake device nonce metadata unconfirmed.");
            var state=JsonSerializer.Deserialize<State>(plain);return ValidState(state)?state:throw new InvalidDataException("Wake device metadata malformed.");
        }
        finally{CryptographicOperations.ZeroMemory(plain);}
    }
    [DllImport("kernel32.dll",EntryPoint="MoveFileExW",CharSet=CharSet.Unicode,SetLastError=true,ExactSpelling=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool MoveFileEx(string existing,string target,uint flags);
    private void WriteLocked(State s,CancellationToken ct)
    {
        if(!ValidState(s)||ct.IsCancellationRequested)throw new InvalidDataException("Wake device metadata unconfirmed.");
        var plain=JsonSerializer.SerializeToUtf8Bytes(s);
        try
        {
            var bytes=ProtectedData.Protect(plain,Entropy,DataProtectionScope.CurrentUser);if(bytes.Length>MaxBytes)throw new InvalidDataException("Wake device metadata over limit.");
            if(File.Exists(filePath))RejectLink(filePath);
            var temp=Path.Combine(folder,".wake-device-"+Guid.NewGuid().ToString("N")+".tmp");
            try
            {
                using(var f=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,4096,FileOptions.WriteThrough)){f.Write(bytes);f.Flush(flushToDisk:true);}
                ct.ThrowIfCancellationRequested();
                if(!MoveFileEx(temp,filePath,1|8))throw new IOException("Wake device metadata commit unconfirmed.");
                var read=ReadLocked();if(read is null||!JsonSerializer.SerializeToUtf8Bytes(read).AsSpan().SequenceEqual(plain))throw new IOException("Wake device metadata readback unconfirmed.");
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
        if(!File.Exists(filePath)&&!create)return apply(null);
        if(File.Exists(filePath)&&!File.Exists(lockPath))throw new InvalidDataException("Wake device metadata lock missing.");
        bool fresh=false;FileStream l;
        try{l=new FileStream(lockPath,FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None,4096,FileOptions.WriteThrough);fresh=true;}
        catch(IOException){if(!File.Exists(lockPath))throw;RejectLink(lockPath);l=new FileStream(lockPath,FileMode.Open,FileAccess.ReadWrite,FileShare.None);}
        using(l)
        {
            RejectLink(lockPath);ct.ThrowIfCancellationRequested();var state=ReadLocked();
            if(state is null)
            {
                if(!fresh&&!revokePreInit)throw new InvalidDataException("Wake device metadata missing after initialization.");
                if(revokePreInit)
                {
                    if(fresh){l.Write(PreInitRevoked);l.Flush(flushToDisk:true);}
                    if(l.Length!=PreInitRevoked.Length)throw new InvalidDataException("Wake device pre-init revocation unconfirmed.");
                    l.Position=0;var actual=new byte[PreInitRevoked.Length];l.ReadExactly(actual);
                    if(!actual.AsSpan().SequenceEqual(PreInitRevoked))throw new InvalidDataException("Wake device pre-init revocation unconfirmed.");
                }
            }
            else if(fresh||l.Length!=0)throw new InvalidDataException("Wake device metadata lock inconsistent.");
            return apply(state);
        }
    }
    private Func<long> Sampler()
    {
        long high=-1;return ()=>{long at=clock();if(!Time(at)||at<high)throw new InvalidDataException("Wake device clock unconfirmed.");high=at;return at;};
    }
    private static bool Eligible(State? s,Context c,Func<long> sample)=>s is not null&&s.Active&&s.Context==c&&sample()>=s.ClockHigh;
    private State? Read(Context c,Func<long> sample,CancellationToken ct)=>Locked<State?>(false,s=>Eligible(s,c,sample)?s:null,ct);
    private Task<bool> Auth(AuthorityCheck q,CancellationToken ct)=>enabled&&!ct.IsCancellationRequested&&verifyCurrentAuthority is not null?verifyCurrentAuthority(q,ct):Task.FromResult(false);

    internal async Task<string?> PrepareAsync(Context c,CancellationToken ct)
    {
        if(!enabled||!ValidContext(c))return null;
        try
        {
            var sample=Sampler();sample();if(!await Auth(new(c,"prepare"),ct))return null;
            var state=Locked<State?>(false,s=>s,ct);
            if(state is not null)
            {
                if(!Eligible(state,c,sample)||!await Auth(new(c,"prepare_existing",state.PublicKey),ct))return null;
            }
            else
            {
                // New local metadata does not prove a fresh independent
                // issuance floor. The trusted caller must separately prove it.
                if(!await Auth(new(c,"prepare_new"),ct))return null;
                state=Locked<State?>(true,old=>
                {
                    long at=sample();if(old is not null)return Eligible(old,c,sample)?old:null;
                    string name=KeyName(c);if(CngKey.Exists(name,Provider,CngKeyOpenOptions.Silent))return null;
                    var settings=new CngKeyCreationParameters{Provider=Provider,ExportPolicy=CngExportPolicies.None,KeyUsage=CngKeyUsages.Signing,KeyCreationOptions=CngKeyCreationOptions.None,UIPolicy=new CngUIPolicy(CngUIProtectionLevels.None)};
                    using var key=CngKey.Create(CngAlgorithm.ECDsaP256,name,settings);
                    if(key.IsMachineKey||key.IsEphemeral||key.ExportPolicy!=CngExportPolicies.None||key.KeyUsage!=CngKeyUsages.Signing)return null;
                    using var ec=new ECDsaCng(key);var row=new State(1,c,PublicPoint(ec),true,at,Array.Empty<NonceRecord>());
                    WriteLocked(row,ct);return row;
                },ct);
            }
            if(state is null)return null;
            if(!PrivateMatches(state))return null; // non-exporting durable possession/policy readback
            if(!await Auth(new(c,"prepared",state.PublicKey),ct))return null;
            var confirmed=Read(c,sample,ct);if(confirmed is null||confirmed.PublicKey!=state.PublicKey||ct.IsCancellationRequested)return null;
            if(!PrivateMatches(confirmed)||ct.IsCancellationRequested)return null;
            return state.PublicKey;
        }
        catch{return null;}
    }
    private static object[] ApprovalFields(Approval a)=>new object[]{a.Scope,a.Instance,a.Role,a.DevicePublicKey,a.BrokerPublicKey,a.Generation,a.GrantId,a.ApprovalId,a.IssuedAt,a.ExpiresAt,a.GrantExpiresAt};
    private static byte[] ApprovalPayload(Approval a)=>Wire(new object[]{"YTM_WAKE_ENROLL_P256_V2","owner-approval"}.Concat(ApprovalFields(a)).ToArray());
    private static byte[] EnrollmentPayload(Approval a,string c,long exp)=>Wire(new object[]{"YTM_WAKE_ENROLL_P256_V2","device-possession"}.Concat(ApprovalFields(a)).Concat(new object[]{c,exp}).ToArray());
    private static byte[] EnvelopePayload(Envelope e)=>Wire("YTM_WAKE_ISSUER_ENVELOPE_P256_V1",e.OwnerScope,e.BrokerOrigin,e.IssuerPublicKey,e.TicketNonce,e.TicketChallenge,e.TicketExpiresAt,Encoding.UTF8.GetString(ApprovalPayload(e.Approval)),e.ApprovalSignature);
    private static byte[] AttachPayload(Grant g,string c,long exp)=>Wire("YTM_WAKE_SOCKET_P256_LOCAL_V1",g.Scope,g.Instance,g.Role,g.GrantId,g.Generation,c,exp);
    private static bool ValidEnvelope(Envelope? e,Context c,string pub,long at)
    {
        var a=e?.Approval;if(e is null||a is null)return false;
        return e.OwnerScope==c.OwnerScope&&e.BrokerOrigin==c.BrokerOrigin&&e.IssuerPublicKey==c.IssuerPublicKey&&Hex(e.TicketNonce,32)&&Base64Url(e.TicketChallenge,43)&&
            Time(e.TicketExpiresAt)&&Hex(e.ApprovalSignature,128)&&Hex(e.Signature,128)&&a.Scope==c.Scope&&a.Instance==c.Instance&&a.Role=="native"&&a.DevicePublicKey==pub&&a.BrokerPublicKey==c.BrokerPublicKey&&
            Hex(a.GrantId,32)&&Hex(a.ApprovalId,32)&&Pos(a.Generation)&&Time(a.IssuedAt)&&Time(a.ExpiresAt)&&Time(a.GrantExpiresAt)&&a.IssuedAt<=at&&at<e.TicketExpiresAt&&e.TicketExpiresAt-at<=60000&&
            e.TicketExpiresAt<=a.ExpiresAt&&a.ExpiresAt>a.IssuedAt&&a.ExpiresAt-a.IssuedAt<=120000&&a.GrantExpiresAt>=a.ExpiresAt&&a.GrantExpiresAt-a.IssuedAt<=86400000;
    }
    // Verify before sending anything to a qualified broker. SignEnrollmentAsync
    // repeats these checks against the actually persisted installation key.
    internal static bool VerifyIssuerEnvelope(Envelope? e,Context c,string expectedDeviceKey,long at)
    {
        try{return e is not null&&ValidContext(c)&&Pub(expectedDeviceKey)&&expectedDeviceKey!=c.IssuerPublicKey&&expectedDeviceKey!=c.BrokerPublicKey&&Time(at)&&
            ValidEnvelope(e,c,expectedDeviceKey,at)&&Verify(c.IssuerPublicKey,e.ApprovalSignature,ApprovalPayload(e.Approval))&&
            Verify(c.IssuerPublicKey,e.Signature,EnvelopePayload(e));}
        catch{return false;}
    }
    private async Task<string?> FinishProof(Context c,State initial,string domain,string nonce,long expires,byte[] payload,AuthorityCheck check,Func<long> sample,Func<bool> live,CancellationToken ct)
    {
        if(!live()||!await Auth(check,ct)||!live())return null;
        bool marked=Locked(false,row=>
        {
            if(row is null||!Eligible(row,c,sample)||row.PublicKey!=initial.PublicKey||!live()||row.Nonces.Any(n=>n.Domain==domain&&n.Nonce==nonce))return false;
            long at=sample();var nonces=row.Nonces.Where(n=>n.ExpiresAt>at).ToList();if(nonces.Count>=MaxNonces)return false;
            nonces.Add(new(domain,nonce,expires));WriteLocked(row with{ClockHigh=at,Nonces=nonces.ToArray()},ct);return true;
        },ct);
        if(!marked||!live())return null;
        var fresh=Read(c,sample,ct);
        if(fresh is null||fresh.PublicKey!=initial.PublicKey||!fresh.Nonces.Any(n=>n.Domain==domain&&n.Nonce==nonce&&n.ExpiresAt==expires)||!live())return null;
        string signature=WithSigner(fresh,signer=>Lower(signer.SignData(payload,HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation)));
        if(!live()||!Verify(initial.PublicKey,signature,payload)||!await Auth(check with{Phase="signed_"+domain},ct)||!live())return null;
        var last=Read(c,sample,ct);
        return last is not null&&last.PublicKey==initial.PublicKey&&last.Nonces.Any(n=>n.Domain==domain&&n.Nonce==nonce&&n.ExpiresAt==expires)&&live()&&!ct.IsCancellationRequested?signature:null;
    }
    internal async Task<string?> SignEnrollmentAsync(Context c,Envelope e,string challenge,long expires,CancellationToken ct)
    {
        if(!enabled||!ValidContext(c)||!Hex(challenge,32)||!Time(expires))return null;
        try
        {
            var sample=Sampler();var state=Read(c,sample,ct);if(state is null)return null;
            bool Live(){long at=sample();return ValidEnvelope(e,c,state.PublicKey,at)&&at<expires&&expires-at<=30000&&expires<=e.TicketExpiresAt&&!ct.IsCancellationRequested;}
            if(!Live()||!Verify(c.IssuerPublicKey,e.ApprovalSignature,ApprovalPayload(e.Approval))||!Live()||!Verify(c.IssuerPublicKey,e.Signature,EnvelopePayload(e))||!Live())return null;
            return await FinishProof(c,state,"enroll",challenge,expires,EnrollmentPayload(e.Approval,challenge,expires),new(c,"sign_enroll",state.PublicKey,Envelope:e,Challenge:challenge,ExpiresAt:expires),sample,Live,ct);
        }
        catch{return null;}
    }
    internal Task<string?> SignAttachmentAsync(Context c,Grant g,string challenge,long expires,CancellationToken ct)=>
        SignAttachmentCoreAsync(c,g,challenge,expires,null,ct);
    private async Task<string?> SignAttachmentCoreAsync(Context c,Grant g,string challenge,long expires,string? ticket,CancellationToken ct,Func<long>? operationClock=null)
    {
        if(!enabled||!ValidContext(c)||g is null||!Hex(challenge,32)||!Time(expires)||ticket is not null&&!Hex(ticket,64))return null;
        try
        {
            var sample=operationClock??Sampler();var state=Read(c,sample,ct);if(state is null)return null;
            bool Live(){long at=sample();return g.Scope==c.Scope&&g.Instance==c.Instance&&g.Role=="native"&&g.PublicKey==c.BrokerPublicKey&&g.DevicePublicKey==state.PublicKey&&
                g.BrokerOrigin==c.BrokerOrigin&&g.IssuerPublicKey==c.IssuerPublicKey&&Hex(g.GrantId,32)&&Pos(g.Generation)&&Time(g.IssuedAt)&&Time(g.ExpiresAt)&&
                g.IssuedAt<=at&&at<expires&&expires-at<=30000&&expires<=g.ExpiresAt&&g.ExpiresAt-g.IssuedAt<=86400000&&!ct.IsCancellationRequested;}
            if(!Live())return null;
            // Current independently authorized grant AND actual challenge from
            // pinned broker must be verified by this mandatory trusted callback.
            return await FinishProof(c,state,"attach",challenge,expires,AttachPayload(g,challenge,expires),new(c,"sign_attach",state.PublicKey,Grant:g,Challenge:challenge,ExpiresAt:expires,Ticket:ticket),sample,Live,ct);
        }
        catch{return null;}
    }
    // Third fixed signature purpose. The local non-exportable key never
    // signs arbitrary caller bytes or a new key supplied by the network.
    internal async Task<string?> SignTargetPinAsync(Context c,TargetPinChallenge q,TargetPinReservation r,Func<bool> stillCurrent,
        Func<string,string,CancellationToken,Task<bool>> checkLocalPin,CancellationToken ct)
    {
        if(!enabled||!ValidContext(c)||q is null||r is null||!Pub(nonceFloorPublicKey)||stillCurrent is null||checkLocalPin is null||ct.IsCancellationRequested)return null;
        try
        {
            var sample=Sampler();var state=Read(c,sample,ct);if(state is null)return null;
            bool Live()
            {
                long at=sample();
                return !ct.IsCancellationRequested&&stillCurrent()&&q.Scope==c.Scope&&q.Instance==c.Instance&&q.OwnerScope==c.OwnerScope&&q.Role=="native"&&
                    q.BrokerOrigin==c.BrokerOrigin&&q.IssuerPublicKey==c.IssuerPublicKey&&q.BrokerPublicKey==c.BrokerPublicKey&&q.DevicePublicKey==state.PublicKey&&
                    new[]{q.DevicePublicKey,q.BrokerPublicKey,q.IssuerPublicKey,nonceFloorPublicKey}.Distinct(StringComparer.Ordinal).Count()==4&&
                    new[]{q.RoomScope,q.BindingDigest,q.HeadDigest,q.OwnerPinDigest,q.QualificationDigest}.All(x=>Hex(x,64))&&
                    new[]{q.OwnerSessionId,q.TargetSessionId,q.Nonce}.All(x=>Hex(x,32))&&q.OwnerSessionId!=q.TargetSessionId&&
                    Origin(q.ClientOrigin)&&q.ClientOrigin!=q.BrokerOrigin&&Time(q.HeadSequence)&&Pos(q.ConsentGeneration)&&Time(q.Generation)&&Time(q.IssuedAt)&&Time(q.ExpiresAt)&&
                    q.IssuedAt<=at&&at<q.ExpiresAt&&q.ExpiresAt-q.IssuedAt<=4000&&
                    r.Phase=="reserved"&&r.PreviousReceiptDigest is null&&r.Nonce==q.Nonce&&r.ExpiresAt==q.ExpiresAt&&Time(r.ObservedAt)&&r.ObservedAt>=q.IssuedAt&&r.ObservedAt<=at&&Hex(r.Signature,128);
            }
            if(!Live()||!await checkLocalPin(q.OwnerPinDigest,q.ClientOrigin,ct)||!Live())return null;
            var payload=Wire("YTM_WAKE_TARGET_PIN_POSSESSION_P256_V1",q.RoomScope,q.Scope,q.Instance,q.Role,q.OwnerScope,q.OwnerSessionId,q.TargetSessionId,q.BindingDigest,q.HeadSequence,q.HeadDigest,q.OwnerPinDigest,q.ClientOrigin,q.BrokerOrigin,q.DevicePublicKey,q.BrokerPublicKey,q.IssuerPublicKey,q.ConsentGeneration,q.Generation,q.QualificationDigest,q.Nonce,q.IssuedAt,q.ExpiresAt);
            if(r.ChallengeDigest!=Lower(SHA256.HashData(payload))||!Live()||
                !Verify(nonceFloorPublicKey!,r.Signature,Wire("YTM_WAKE_TARGET_PIN_NONCE_FLOOR_V1",r.ChallengeDigest,r.Nonce,r.Phase,r.PreviousReceiptDigest!,r.ObservedAt,r.ExpiresAt))||!Live())return null;
            string? proof=await FinishProof(c,state,"target-pin",q.Nonce,q.ExpiresAt,payload,new(c,"sign_target-pin",state.PublicKey,TargetPin:q,Reservation:r,NonceFloorPublicKey:nonceFloorPublicKey),sample,Live,ct);
            return proof is not null&&Live()&&await checkLocalPin(q.OwnerPinDigest,q.ClientOrigin,ct)&&Live()?proof:null;
        }
        catch{return null;}
    }
    // Exact browser-compatible subprotocol offer shared by the future
    // ClientWebSocket transport. The callback must prove the ticket is from
    // the pinned broker for this current grant; the broker verifies/consumes it.
    // No reusable operator token, custom auth header or query credential.
    internal async Task<string[]?> BuildAttachmentProtocolsAsync(Context c,Grant g,SocketChallenge challenge,CancellationToken ct)
    {
        if(!enabled||challenge is null||!Hex(challenge.Ticket,64))return null;
        try
        {
            var sample=Sampler();
            var proof=await SignAttachmentCoreAsync(c,g,challenge.Challenge,challenge.ExpiresAt,challenge.Ticket,ct,sample);
            if(proof is null||ct.IsCancellationRequested||sample()>=challenge.ExpiresAt)return null;
            var bytes=JsonSerializer.SerializeToUtf8Bytes(new{challenge=challenge.Challenge,expiresAt=challenge.ExpiresAt,ticket=challenge.Ticket,proof});
            string encoded=Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');
            return sample()<challenge.ExpiresAt&&!ct.IsCancellationRequested?new[]{"ytmr-wake-p256-v1","ytmr-wake-proof-v1."+encoded}:null;
        }catch{return null;}
    }
    internal Task<bool> RevokeAsync(CancellationToken ct)
    {
        if(!enabled)return Task.FromResult(false);
        try{return Task.FromResult(Locked(true,s=>
        {
            if(s is null)return true;long at=clock();
            WriteLocked(s with{Active=false,ClockHigh=Time(at)?Math.Max(at,s.ClockHigh):s.ClockHigh},ct);return true;
        },ct,revokePreInit:true));}
        catch{return Task.FromResult(false);}
    }
}
