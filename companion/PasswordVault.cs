using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

// Local enrollment requires a fresh out-of-band random pairing code, an owner
// phone passkey assertion and a second explicit local confirmation. The
// endpoint retains an auth key, pinned public credential and optional opaque
// password copy; never the vault key or the full pairing code.
internal sealed class PasswordVault
{
    private const string Target = "companion";
    private const string Prefix = "ytmr-password-v1/companion/";
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes(Prefix + "local-state");
    private const int MaxSecretBytes = 1024;
    private sealed record State(byte[] authKey,string copyIv,string copyData,string? credentialId,string? publicKey,string? origin,string? scope);
    private sealed record Pairing(byte[] authKey,string scope,string previousState,string passwordHash,long expires);
    private Pairing? pairing;
    internal string BeginPairing(Settings current)
    {
        if(string.IsNullOrEmpty(current.PasswordHash))throw new InvalidOperationException();
        _=Origin(current);
        CancelPairing();
        var seed=RandomNumberGenerator.GetBytes(32);
        try
        {
            pairing=new Pairing(Derive(seed,"auth"),current.NativeConfig,current.PasswordVaultState,current.PasswordHash,
                Stopwatch.GetTimestamp()+120*Stopwatch.Frequency);
            return Encode(seed);
        }
        finally{CryptographicOperations.ZeroMemory(seed);}
    }
    internal void CancelPairing()
    {
        if(pairing!=null){CryptographicOperations.ZeroMemory(pairing.authKey);pairing=null;}
        challenges.Clear();
    }
    private bool IsPairing(Settings s,long now)
    {
        if(pairing==null)return false;
        if(pairing.expires<=now || pairing.scope!=s.NativeConfig || pairing.previousState!=s.PasswordVaultState ||
            pairing.passwordHash!=s.PasswordHash){CancelPairing();return false;}
        return true;
    }
    internal bool PairingActive(Settings s)=>IsPairing(s,Stopwatch.GetTimestamp());
    private static string Origin(Settings s)=>NativeCredentials.NormalizeRelay(NativeCredentials.Unprotect(s.NativeConfig).RelayUrl);
    private static string Scope(Settings s)
    {
        var credentials=NativeCredentials.Unprotect(s.NativeConfig);
        var material=JsonSerializer.SerializeToUtf8Bytes(new[]{NativeCredentials.NormalizeRelay(credentials.RelayUrl),credentials.Token,credentials.PcCode});
        try{return Encode(SHA256.HashData(material));}
        finally{CryptographicOperations.ZeroMemory(material);}
    }
    internal bool Enrolled(Settings s)
    {
        State? state=null;
        try{state=Open(s.PasswordVaultState,Origin(s),Scope(s));return true;}
        catch{return false;}
        finally{if(state!=null)CryptographicOperations.ZeroMemory(state.authKey);}
    }
    // Internal, local-only wake identity read. Nothing here is a password
    // operation or a wire message; never return the vault auth key, password,
    // recovery seed, encrypted copy or native credentials to the relay.
    internal sealed record WakeLocalPin(string PublicPinDigest,string PrivateStateDigest,string OwnerOrigin);
    internal WakeLocalPin? ReadWakeLocalPin(Settings current)
    {
        State? state=null;
        try
        {
            if(IsPairing(current,Stopwatch.GetTimestamp())||string.IsNullOrEmpty(current.PasswordHash))return null;
            string origin=Origin(current);state=Open(current.PasswordVaultState,origin,Scope(current));
            string LowerHash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            var pin=JsonSerializer.SerializeToUtf8Bytes(new[]{state.credentialId,state.publicKey,state.origin});
            // Stays inside this process, only detects replacement/revocation
            // while a target proof awaits independent floor verification.
            var local=JsonSerializer.SerializeToUtf8Bytes(new[]{current.PasswordVaultState,current.PasswordHash,current.NativeConfig});
            try{return new WakeLocalPin(LowerHash(pin),LowerHash(local),origin);}
            finally{CryptographicOperations.ZeroMemory(local);}
        }
        catch{return null;}
        finally{if(state is not null)CryptographicOperations.ZeroMemory(state.authKey);}
    }
    // Local-only custody enrollment proof: the caller has already verified
    // an independent purpose-bound proposal and creates the exact challenge.
    // No stored password, vault auth key, pairing seed or passkey private key
    // is exported. A changed local binding cannot authorize the receipt.
    internal bool VerifyCustodyOwnerAssertion(Settings current, WakeLocalPin expected,
        string challenge,string independentAuthorityDigest,JsonElement assertion)
    {
        State? state=null;
        try
        {
            if(ReadWakeLocalPin(current)!=expected)return false;
            state=Open(current.PasswordVaultState,Origin(current),Scope(current));
            string ownerKeyDigest=Convert.ToHexString(SHA256.HashData(Decode(state.publicKey!,120))).ToLowerInvariant();
            if(ownerKeyDigest==independentAuthorityDigest)return false;
            PasskeyProof.Verify(assertion,state.credentialId!,state.publicKey!,state.origin!,challenge);
            return ReadWakeLocalPin(current)==expected;
        }
        catch{return false;}
        finally{if(state is not null)CryptographicOperations.ZeroMemory(state.authKey);}
    }
    private sealed record Challenge(string operation, string connection, string state, long expires);
    private readonly Dictionary<string, Challenge> challenges = new(StringComparer.Ordinal);

    internal static string Encode(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');
    internal static byte[] Decode(string value, int max)
    {
        if (value.Length == 0 || value.Length > (max*4+2)/3 ||
            value.Any(c => !(char.IsAsciiLetterOrDigit(c)||c is '-' or '_')))
            throw new CryptographicException();
        var normalized=value.Replace('-','+').Replace('_','/');
        var bytes=Convert.FromBase64String(normalized.PadRight((normalized.Length+3)/4*4,'='));
        if(bytes.Length>max||Encode(bytes)!=value)throw new CryptographicException();
        return bytes;
    }
    private static byte[] Exact(string data,int size)
    {
        var bytes=Decode(data,size);
        return bytes.Length==size?bytes:throw new CryptographicException();
    }
    internal static byte[] Derive(byte[] seed,string purpose)
        => HKDF.DeriveKey(HashAlgorithmName.SHA256,seed,32,new byte[32],Encoding.UTF8.GetBytes(Prefix+purpose));
    private static (string iv,string data) Encrypt(byte[] key,byte[] plain,byte[] aad)
    {
        byte[] iv=RandomNumberGenerator.GetBytes(12), output=new byte[plain.Length+16];
        using(var aes=new AesGcm(key,16)) aes.Encrypt(iv,plain,output.AsSpan(0,plain.Length),output.AsSpan(plain.Length),aad);
        return (Encode(iv),Encode(output));
    }
    private static byte[] Decrypt(byte[] key,string iv,string data,byte[] aad)
    {
        var nonce=Exact(iv,12);
        if(data.Length>8192)throw new CryptographicException();
        var bytes=Decode(data,6144);
        if(bytes.Length<16)throw new CryptographicException();
        var plain=new byte[bytes.Length-16];
        try
        {
            using var aes=new AesGcm(key,16);
            aes.Decrypt(nonce,bytes.AsSpan(0,plain.Length),bytes.AsSpan(plain.Length),plain,aad);
            return plain;
        }
        catch{CryptographicOperations.ZeroMemory(plain);throw;}
    }
    private static byte[] Aad(string operation,string challenge,string direction)
        => JsonSerializer.SerializeToUtf8Bytes(new[]{"ytmr-password-v1",Target,operation,challenge,direction});
    private static string Wrap(State state)
    {
        var bytes=JsonSerializer.SerializeToUtf8Bytes(state);
        try{return Convert.ToBase64String(ProtectedData.Protect(bytes,Entropy,DataProtectionScope.CurrentUser));}
        finally{CryptographicOperations.ZeroMemory(bytes);}
    }
    private static State Open(string protectedState,string origin,string scope)
    {
        if(string.IsNullOrEmpty(protectedState)||protectedState.Length>100000)throw new CryptographicException();
        var bytes=ProtectedData.Unprotect(Convert.FromBase64String(protectedState),Entropy,DataProtectionScope.CurrentUser);
        try
        {
            var state=JsonSerializer.Deserialize<State>(bytes);
            if(state==null||state.authKey==null||state.authKey.Length!=32)throw new CryptographicException();
            try{
                if(state.origin!=origin || state.scope!=scope || string.IsNullOrEmpty(state.credentialId) || string.IsNullOrEmpty(state.publicKey))
                    throw new CryptographicException();
                PasskeyProof.ValidateCredential(state.credentialId,state.publicKey);
                ValidateCopy(state.copyIv,state.copyData);
                return state;
            }
            catch{CryptographicOperations.ZeroMemory(state.authKey);throw;}
        }
        finally{CryptographicOperations.ZeroMemory(bytes);}
    }
    private static void ValidateCopy(string iv,string data)
    {
        if(iv==""&&data=="")return;
        _=Exact(iv,12);
        if(data.Length>1400)throw new CryptographicException();
        byte[] bytes=Decode(data,MaxSecretBytes+16);
        if(bytes.Length<=16)throw new CryptographicException();
    }
    internal object Process(Settings current, JsonElement message,string connection,Action<Settings> commit,CancellationToken ct,Func<string,bool>? confirmEnrollment=null)
    {
        // Calls are serialized on the Companion UI thread. Monotonic expiration and
        // exact connection/state binding invalidate old challenges after restart or re-enrollment.
        string Field(string n)=>message.TryGetProperty(n,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
        string request=Field("request"),action=Field("action"),operation=Field("operation");
        object Error()=>new {type="password_vault_result",request,target=Target,error="Password vault request failed or is unavailable."};
        if(ct.IsCancellationRequested||Field("target")!=Target||request.Length!=32||request.Any(c=>!(c is >= '0' and <= '9' or >= 'a' and <= 'f')))return Error();
        State? state=null;
        try
        {
            long now=Stopwatch.GetTimestamp();
            foreach(var expired in challenges.Where(c=>c.Value.expires<=now).Select(c=>c.Key).ToArray())challenges.Remove(expired);
            var origin=Origin(current);var scope=Scope(current);
            bool pairingActive=IsPairing(current,now);
            if(action=="status")
            {
                try{state=Open(current.PasswordVaultState,origin,scope);}catch{}
                return new {type="password_vault_result",request,target=Target,available=state!=null&&state.copyData!="",
                    enrolled=state!=null,pairing=pairingActive,connected=true};
            }
            if(operation is not ("enroll" or "reveal" or "change" or "recover" or "disable"))return Error();
            if(operation=="enroll"&&(!pairingActive||confirmEnrollment==null))return Error();
            if(action=="challenge")
            {
                if(challenges.Count>=16)return Error();
                if(operation!="enroll")
                {
                    state=Open(current.PasswordVaultState,origin,scope);
                    if(operation=="reveal"&&state.copyData=="")return Error();
                }
                string challenge=Encode(RandomNumberGenerator.GetBytes(32));
                challenges.Add(challenge,new Challenge(operation,connection,current.PasswordVaultState,operation=="enroll"?Math.Min(pairing!.expires,now+120*Stopwatch.Frequency):now+60*Stopwatch.Frequency));
                if(operation=="enroll")return new {type="password_vault_result",request,target=Target,challenge,origin};
                return new {type="password_vault_result",request,target=Target,challenge,origin,credentialId=state!.credentialId};
            }
            if(action!="execute")return Error();
            string challengeValue=Field("challenge");
            // Consume first; no retry with the same challenge, even if the request fails.
            if(!challenges.Remove(challengeValue,out var pending)||pending.operation!=operation||pending.connection!=connection||
                pending.expires<=now||!string.Equals(pending.state,current.PasswordVaultState,StringComparison.Ordinal))return Error();
            Pairing? activePair=null;
            if(operation=="enroll")
            {
                // Consume pairing before any decryption or UI confirmation. A
                // bad proof or cancellation requires a fresh local code.
                activePair=pairing!;
                state=new State(activePair.authKey.ToArray(),"","",null,null,origin,scope);
                CancelPairing();
            }
            else state=Open(current.PasswordVaultState,origin,scope);
            byte[] clear=Decrypt(state.authKey,Field("iv"),Field("data"),Aad(operation,challengeValue,"request"));
            try
            {
                using var doc=JsonDocument.Parse(clear);
                var payload=doc.RootElement;
                if(payload.ValueKind!=JsonValueKind.Object ||
                    payload.EnumerateObject().GroupBy(x=>x.Name,StringComparer.Ordinal).Any(g=>g.Count()!=1))return Error();
                object answer;
                Settings? next=null;
                if(operation=="enroll")
                {
                    if(payload.EnumerateObject().Count()!=3)return Error();
                    string id=payload.GetProperty("credentialId").GetString()??"";
                    string key=payload.GetProperty("publicKey").GetString()??"";
                    PasskeyProof.Verify(payload.GetProperty("assertion"),id,key,origin,challengeValue);
                    if(ct.IsCancellationRequested || Stopwatch.GetTimestamp()>=activePair!.expires)return Error();
                    // A fingerprint gives the local owner a specific request
                    // to approve; the secret never appeared on the relay.
                    var fingerprint=Convert.ToHexString(SHA256.HashData(Decode(key,120))).Substring(0,16);
                    if(!confirmEnrollment!(fingerprint) || ct.IsCancellationRequested ||
                        Stopwatch.GetTimestamp()>=activePair.expires ||
                        current.NativeConfig!=activePair.scope || current.PasswordHash!=activePair.passwordHash ||
                        current.PasswordVaultState!=activePair.previousState)return Error();
                    next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(current))!;
                    next.PasswordVaultState=Wrap(state with {credentialId=id,publicKey=key});
                    answer=new {ok=true};
                }
                else if(operation=="reveal")
                {
                    if(payload.EnumerateObject().Count()!=1||state.copyData=="")return Error();
                    PasskeyProof.Verify(payload.GetProperty("assertion"),state.credentialId!,state.publicKey!,origin,challengeValue);
                    answer=new {state.copyIv,state.copyData};
                }
                else
                {
                    PasskeyProof.Verify(payload.GetProperty("assertion"),state.credentialId!,state.publicKey!,origin,challengeValue);
                    next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(current))!;
                    if(operation is "change" or "recover")
                    {
                        if(payload.EnumerateObject().Count()!=4)return Error();
                        var password=payload.GetProperty("password").GetString()??"";
                        var copyIv=payload.GetProperty("copyIv").GetString()??"";
                        var copyData=payload.GetProperty("copyData").GetString()??"";
                        if(password.Length<6||Encoding.UTF8.GetByteCount(password)>MaxSecretBytes)return Error();
                        ValidateCopy(copyIv,copyData);
                        Store.SetPassword(next,password); // invalidates old vault first
                        next.PasswordVaultState=Wrap(state with {copyIv=copyIv,copyData=copyData});
                    }
                    else
                    {
                        if(payload.EnumerateObject().Count()!=1)return Error();
                        next.PasswordVaultState="";
                    }
                    answer=new {ok=true};
                }
                var response=JsonSerializer.SerializeToUtf8Bytes(answer);
                try
                {
                    var (iv,data)=Encrypt(state.authKey,response,Aad(operation,challengeValue,"response"));
                    if(ct.IsCancellationRequested)return Error();
                    if(next!=null) { commit(next); CancelPairing(); }
                    return new {type="password_vault_result",request,target=Target,challenge=challengeValue,iv,data};
                }
                finally{CryptographicOperations.ZeroMemory(response);}
            }
            finally{CryptographicOperations.ZeroMemory(clear);}
        }
        catch{return Error();}
        finally{if(state!=null)CryptographicOperations.ZeroMemory(state.authKey);}
    }
}
