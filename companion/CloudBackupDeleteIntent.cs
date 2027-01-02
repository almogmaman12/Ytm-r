using System.Globalization;
using System.Runtime.InteropServices;
using System.ComponentModel;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

// Only the exact owner-confirmed, authenticated backup generation is erased.
// Persistent state contains no raw credentials, recovery password or envelope.
internal sealed record CloudBackupDeleteIntent(int Version,string OperationId,string ExpectedUpdated,string ExpectedDigest,string ScopeBinding,string Room)
{
    internal static string Hash(string value)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();
    internal static string Scope(NativeCredentials c)=>Hash(JsonSerializer.Serialize(new[]{"ytmr-backup-delete-local-v1",NativeCredentials.NormalizeRelay(c.RelayUrl),c.Token,c.PcCode}));
    internal static string RoomOf(NativeCredentials c)=>Hash("companion-backup|"+c.Token);
    private static bool Hex(string? s)=>s?.Length==64&&s.All(ch=>ch is >= '0' and <= '9' or >= 'a' and <= 'f');
    private static bool Uuid(string? s)=>s is not null&&Guid.TryParseExact(s,"D",out var g)&&g.ToString("D")==s&&s[14]=='4'&&"89ab".Contains(s[19]);
    private static bool Timestamp(string? s)=>s is not null&&long.TryParse(s,NumberStyles.None,CultureInfo.InvariantCulture,out var value)&&value>=0&&value.ToString(CultureInfo.InvariantCulture)==s;
    private static bool Exact(JsonElement value,params string[] fields)=>value.ValueKind==JsonValueKind.Object&&value.EnumerateObject().Count()==fields.Length&&fields.All(name=>value.TryGetProperty(name,out _))&&value.EnumerateObject().Select(p=>p.Name).Distinct().Count()==fields.Length;
    internal void Validate(NativeCredentials c)
    {
        c.Validate();
        if(Version!=1||!Uuid(OperationId)||!Timestamp(ExpectedUpdated)||!Hex(ExpectedDigest)||ScopeBinding!=Scope(c)||Room!=RoomOf(c))throw new InvalidDataException("Pending cloud backup deletion could not be verified. No new deletion was sent.");
    }
    internal static CloudBackupDeleteIntent Prepare(NativeCredentials c,JsonElement get)
    {
        c.Validate();
        if(!Exact(get,"envelope","updated")||get.GetProperty("envelope").ValueKind!=JsonValueKind.String||!get.GetProperty("updated").TryGetInt64(out var updated)||updated<0)throw new InvalidDataException("Cloud backup generation unconfirmed.");
        var envelope=get.GetProperty("envelope").GetString()!;
        if(envelope.Length<4||envelope.Length>12000||Convert.ToBase64String(Convert.FromBase64String(envelope))!=envelope)throw new InvalidDataException("Cloud backup generation invalid.");
        return new(1,Guid.NewGuid().ToString("D"),updated.ToString(CultureInfo.InvariantCulture),Hash(envelope),Scope(c),RoomOf(c));
    }
    internal object Wire()=>new{version=Version,operationId=OperationId,expectedUpdated=ExpectedUpdated,expectedDigest=ExpectedDigest};
    internal bool Confirms(JsonElement reply,bool historical=false)
    {
        try {
            if(historical){if(!Exact(reply,"outcome","currentState","nativeReceipt")||reply.GetProperty("outcome").GetString()!="historical_delete_verified"||reply.GetProperty("currentState").GetString()!="newer_backup_retained")return false;}
            else if(!Exact(reply,"deleted","nativeReceipt")||reply.GetProperty("deleted").ValueKind!=JsonValueKind.True)return false;
            var r=reply.GetProperty("nativeReceipt");
            return Exact(r,"version","kind","operationId","expectedUpdated","expectedDigest","room","verified","receiptDigest","independentAcceptance","durableJournalAck")&&
                r.GetProperty("version").GetInt32()==1&&r.GetProperty("kind").GetString()=="legacy-native-only-backup-delete"&&
                r.GetProperty("operationId").GetString()==OperationId&&r.GetProperty("expectedUpdated").GetString()==ExpectedUpdated&&r.GetProperty("expectedDigest").GetString()==ExpectedDigest&&r.GetProperty("room").GetString()==Room&&
                r.GetProperty("verified").ValueKind==JsonValueKind.True&&Hex(r.GetProperty("receiptDigest").GetString())&&
                r.GetProperty("independentAcceptance").ValueKind==JsonValueKind.False&&r.GetProperty("durableJournalAck").ValueKind==JsonValueKind.False;
        }catch{return false;}
    }
}

internal sealed class CloudBackupDeleteStore
{
    private readonly string path;
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool MoveFileEx(string existing,string destination,uint flags);
    // Same-user concurrent sessions are fenced as well as the UI busy lock.
    // Never delete the lock file; all sessions open the same immutable path.
    internal FileStream Acquire()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        return new FileStream(path+".lock",FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
    }
    internal CloudBackupDeleteStore(string folder)=>path=Path.Combine(folder,"cloud-delete-pending.v1");
    internal bool HasPending()
    {
        // File.Exists would return false on denied access. Unknown state is
        // NOT permission to use a legacy deletion or to overwrite a backup.
        try{var a=File.GetAttributes(path);if((a&(FileAttributes.Directory|FileAttributes.ReparsePoint))!=0)throw new InvalidDataException("Invalid pending deletion state.");return true;}
        catch(FileNotFoundException){return false;}
        catch(DirectoryNotFoundException){return false;}
    }
    internal CloudBackupDeleteIntent Load(NativeCredentials c)
    {
        using var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
        if(stream.Length<1||stream.Length>8192)throw new InvalidDataException("Pending deletion state invalid.");
        byte[] encrypted=new byte[checked((int)stream.Length)];stream.ReadExactly(encrypted);
        byte[] raw=ProtectedData.Unprotect(encrypted,null,DataProtectionScope.CurrentUser);
        try{var intent=JsonSerializer.Deserialize<CloudBackupDeleteIntent>(raw)??throw new InvalidDataException("Pending deletion invalid.");intent.Validate(c);return intent;}
        finally{CryptographicOperations.ZeroMemory(raw);}
    }
    internal void Create(CloudBackupDeleteIntent intent,NativeCredentials c)
    {
        intent.Validate(c);if(HasPending())throw new InvalidOperationException("A deletion is already pending.");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
        byte[] raw=JsonSerializer.SerializeToUtf8Bytes(intent);
        try{
            byte[] encrypted=ProtectedData.Protect(raw,null,DataProtectionScope.CurrentUser);
            using(var file=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,4096,FileOptions.WriteThrough)){file.Write(encrypted);file.Flush(true);}
            // Never overwrite the winner of another preparation attempt.
            if(!MoveFileEx(temp,path,0x00000008))throw new Win32Exception(Marshal.GetLastWin32Error(),"Pending deletion durable move failed.");
            if(Load(c)!=intent)throw new InvalidDataException("Pending deletion readback failed.");
        }finally{CryptographicOperations.ZeroMemory(raw);if(File.Exists(temp))File.Delete(temp);}
    }
    internal void Complete(CloudBackupDeleteIntent expected,NativeCredentials c,JsonElement reply,bool historical=false)
    {
        if(Load(c)!=expected||!expected.Confirms(reply,historical))throw new InvalidDataException("Native backup deletion receipt unconfirmed.");
        File.Delete(path);
        if(HasPending())throw new IOException("Pending deletion could not be completed.");
    }
}
