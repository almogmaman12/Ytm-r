using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

// Local enrollment uses a CSPRNG recovery key. Only a distinct auth key and
// the opaque, vault-key encrypted password copy are retained. The counterpart
// vault key and recovery secret are never saved or sent through this endpoint.
internal sealed class PasswordVault
{
    private const string Target = "companion";
    private const string Prefix = "ytmr-password-v1/companion/";
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes(Prefix + "local-state");
    private const int MaxSecretBytes = 1024;
    private sealed record State(byte[] authKey, string copyIv, string copyData);
    private sealed record Challenge(string operation, string connection, string state, long expires);
    private readonly Dictionary<string, Challenge> challenges = new(StringComparer.Ordinal);

    internal static string Encode(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');
    private static byte[] Decode(string value, int max)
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
    private static State Open(string protectedState)
    {
        if(string.IsNullOrEmpty(protectedState)||protectedState.Length>100000)throw new CryptographicException();
        var bytes=ProtectedData.Unprotect(Convert.FromBase64String(protectedState),Entropy,DataProtectionScope.CurrentUser);
        try
        {
            var state=JsonSerializer.Deserialize<State>(bytes);
            if(state==null||state.authKey==null||state.authKey.Length!=32)throw new CryptographicException();
            try{ValidateCopy(state.copyIv,state.copyData);return state;}
            catch{CryptographicOperations.ZeroMemory(state.authKey);throw;}
        }
        finally{CryptographicOperations.ZeroMemory(bytes);}
    }
    private static void ValidateCopy(string iv,string data)
    {
        _=Exact(iv,12);
        if(data.Length>1400)throw new CryptographicException();
        byte[] bytes=Decode(data,MaxSecretBytes+16);
        if(bytes.Length<=16)throw new CryptographicException();
    }
    internal static (string protectedState,string recoveryKey) Enroll(Settings current,string password)
    {
        if(string.IsNullOrEmpty(current.PasswordHash)||!Store.Verify(current,password))
            throw new InvalidOperationException("Incorrect Companion password.");
        if(password.Length<6||Encoding.UTF8.GetByteCount(password)>MaxSecretBytes)throw new ArgumentException("Unsupported password length.");
        byte[] seed=RandomNumberGenerator.GetBytes(32),auth=Derive(seed,"auth"),vault=Derive(seed,"vault"),plain=Encoding.UTF8.GetBytes(password);
        try
        {
            var (iv,data)=Encrypt(vault,plain,Encoding.UTF8.GetBytes(Prefix+"copy"));
            return (Wrap(new State(auth,iv,data)),Encode(seed));
        }
        finally
        {
            CryptographicOperations.ZeroMemory(seed);CryptographicOperations.ZeroMemory(auth);
            CryptographicOperations.ZeroMemory(vault);CryptographicOperations.ZeroMemory(plain);
        }
    }

    internal object Process(Settings current, JsonElement message,string connection,Action<Settings> commit,CancellationToken ct)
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
            if(action=="status")
            {
                bool available=false;
                try{state=Open(current.PasswordVaultState);available=true;}catch{}
                return new {type="password_vault_result",request,target=Target,available,connected=true};
            }
            if(operation is not ("reveal" or "change" or "recover" or "disable"))return Error();
            if(action=="challenge")
            {
                if(challenges.Count>=16)return Error();
                state=Open(current.PasswordVaultState);
                string challenge=Encode(RandomNumberGenerator.GetBytes(32));
                challenges.Add(challenge,new Challenge(operation,connection,current.PasswordVaultState,now+60*Stopwatch.Frequency));
                return new {type="password_vault_result",request,target=Target,challenge};
            }
            if(action!="execute")return Error();
            string challengeValue=Field("challenge");
            // Consume first; no retry with the same challenge, even if the request fails.
            if(!challenges.Remove(challengeValue,out var pending)||pending.operation!=operation||pending.connection!=connection||
                pending.expires<=now||!string.Equals(pending.state,current.PasswordVaultState,StringComparison.Ordinal))return Error();
            state=Open(current.PasswordVaultState);
            byte[] clear=Decrypt(state.authKey,Field("iv"),Field("data"),Aad(operation,challengeValue,"request"));
            try
            {
                using var doc=JsonDocument.Parse(clear);
                var payload=doc.RootElement;
                if(payload.ValueKind!=JsonValueKind.Object)return Error();
                object answer;
                Settings? next=null;
                if(operation=="reveal")
                {
                    if(payload.EnumerateObject().Any())return Error();
                    answer=new {state.copyIv,state.copyData};
                }
                else
                {
                    next=JsonSerializer.Deserialize<Settings>(JsonSerializer.Serialize(current))!;
                    if(operation is "change" or "recover")
                    {
                        if(payload.EnumerateObject().Count()!=3)return Error();
                        var password=payload.GetProperty("password").GetString()??"";
                        var copyIv=payload.GetProperty("copyIv").GetString()??"";
                        var copyData=payload.GetProperty("copyData").GetString()??"";
                        if(password.Length<6||Encoding.UTF8.GetByteCount(password)>MaxSecretBytes)return Error();
                        ValidateCopy(copyIv,copyData);
                        Store.SetPassword(next,password); // invalidates old vault first
                        next.PasswordVaultState=Wrap(new State(state.authKey,copyIv,copyData));
                    }
                    else
                    {
                        if(payload.EnumerateObject().Any())return Error();
                        next.PasswordVaultState="";
                    }
                    answer=new {ok=true};
                }
                var response=JsonSerializer.SerializeToUtf8Bytes(answer);
                try
                {
                    var (iv,data)=Encrypt(state.authKey,response,Aad(operation,challengeValue,"response"));
                    if(ct.IsCancellationRequested)return Error();
                    if(next!=null) { commit(next); challenges.Clear(); }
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
