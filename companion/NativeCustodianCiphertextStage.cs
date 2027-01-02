// Internal Windows durable byte custody. Not a signer, independent floor
// verifier, append acceptance, native effect or application ACK. Production
// cannot open this store until independently qualified host proof is wired.
// Only already encrypted native protocol evidence may enter this boundary.
using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

internal sealed class NativeCustodianCiphertextStage
{
    private const bool ProductionEnabled=false;
    internal const int MaxEntries=128, MaxEnvelopeBytes=256*1024, MaxWrappedBytes=400*1024;
    internal sealed record Head(int Sequence,string Digest);
    internal sealed record LocalReceipt(Head Head,string EnvelopeDigest,bool LocalBytesOnly=true,bool Acceptance=false,bool ApplicationAck=false);
    private sealed record Entry(int Version,string Term,int Sequence,string PreviousDigest,string EnvelopeDigest,string EnvelopeBase64);
    private readonly string folder,term,profileAnchor;
    private readonly SecurityIdentifier user;
    private readonly Func<bool> localEnrollmentStillCurrent;
    private readonly byte[] entropy;
    private static readonly string ZeroDigest=new('0',64);
    internal static readonly Head Genesis=new(0,ZeroDigest);

    private NativeCustodianCiphertextStage(string folder,string term,Func<bool> localEnrollmentStillCurrent)
    {
        if(!OperatingSystem.IsWindows()||!Hex(term)||term==ZeroDigest)throw new InvalidDataException();
        profileAnchor=RequireLocalFixedPath(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
        this.folder=RequireLocalFixedPath(folder);
        Must(this.folder.StartsWith(Path.TrimEndingDirectorySeparator(profileAnchor)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase));
        this.term=term;this.localEnrollmentStillCurrent=localEnrollmentStillCurrent;
        using var identity=WindowsIdentity.GetCurrent();
        user=identity.User??throw new InvalidDataException();
        entropy=Encoding.UTF8.GetBytes("YTM_NATIVE_CUSTODIAN_ENCRYPTED_SEGMENT_STAGE_V1|"+term);
    }
    // Future production caller must supply independently retained latest
    // proposal/receipt and signed log floor (verified outside this store).
    // Actual local enrollment consent is necessary but never a write grant.
    // No automatic enrollment or trust root; no production invocation.
    internal static NativeCustodianCiphertextStage? OpenForEnrolledHost(NativeCustodianEnrollmentReceipt receipt,PasswordVault vault,
        Settings settings,string proposalDigest,string receiptDigest,string term,string enrolledTermFloorDigest)
    {
        if(!ProductionEnabled)return null;
        if(!receipt.MatchesCurrentTerm(vault,settings,proposalDigest,receiptDigest,term,enrolledTermFloorDigest))return null;
        return new NativeCustodianCiphertextStage(Path.Combine(Store.Folder,"native-custodian-stage-v1-"+term),term,
            ()=>receipt.MatchesCurrentTerm(vault,settings,proposalDigest,receiptDigest,term,enrolledTermFloorDigest));
    }
    // Synthetic-only fixture, separate path and no production enrollment.
    // It cannot create an authority or permit any external call.
    internal static NativeCustodianCiphertextStage OpenSynthetic(string testDirectory,string term)
    {
        var root=RequireLocalFixedPath(testDirectory);
        var profile=RequireLocalFixedPath(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
        Must(String.Equals(Path.GetDirectoryName(root),profile,StringComparison.OrdinalIgnoreCase)&&
            Path.GetFileName(root).StartsWith("ytmr-custody-stage-test-",StringComparison.Ordinal));
        return new NativeCustodianCiphertextStage(Path.Combine(root,"stage-"+term),term,()=>true);
    }
    private static bool Hex(string? s)=>s is not null&&s.Length==64&&s.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    private static string Hash(byte[] b)=>Convert.ToHexString(SHA256.HashData(b)).ToLowerInvariant();
    private static bool Valid(Head? h)=>h is not null&&h.Sequence>=0&&h.Sequence<=MaxEntries&&Hex(h.Digest)&&(h.Sequence==0)==(h.Digest==ZeroDigest);
    private static void Must(bool ok){if(!ok)throw new InvalidDataException();}
    // Reject remote/UNC/device paths, mapped or substituted drives, path
    // aliases and non-NTFS volumes BEFORE any filesystem creation attempt.
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true,EntryPoint="QueryDosDeviceW")]
    private static extern uint QueryDosDevice(string device,StringBuilder target,int count);
    private static string RequireLocalFixedPath(string path)
    {
        Must(OperatingSystem.IsWindows()&&!string.IsNullOrEmpty(path)&&path.Length>=3&&
            char.IsAsciiLetter(path[0])&&path[1]==':'&&path[2]=='\\'&&!path[3..].Contains(':')&&!path.Contains('/'));
        // Reject "."/".." and trailing-dot/space aliases, including raw
        // UNC or device forms rather than normalizing them into a target.
        Must(path[3..].Split('\\',StringSplitOptions.RemoveEmptyEntries).All(c=>c!="."&&c!=".."&&!c.EndsWith(' ')&&!c.EndsWith('.')));
        var full=Path.GetFullPath(path);Must(String.Equals(full,path,StringComparison.OrdinalIgnoreCase));
        var root=Path.GetPathRoot(full);Must(root is not null&&root.Length==3);
        var map=new StringBuilder(32768);uint n=QueryDosDevice(root[..2],map,map.Capacity);
        const string prefix=@"\Device\HarddiskVolume";
        var mapped=map.ToString().Split('\0')[0];
        Must(n>0&&mapped.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)&&mapped.Length>prefix.Length&&mapped[prefix.Length..].All(char.IsAsciiDigit));
        var drive=new DriveInfo(root);Must(drive.DriveType==DriveType.Fixed&&String.Equals(drive.DriveFormat,"NTFS",StringComparison.OrdinalIgnoreCase));
        return full;
    }
    private bool TrustedWindowsController(SecurityIdentifier sid)=>sid.Equals(user)||
        sid.IsWellKnown(WellKnownSidType.LocalSystemSid)||sid.IsWellKnown(WellKnownSidType.BuiltinAdministratorsSid)||
        sid.Value=="S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"; // TrustedInstaller, Windows servicing
    private void VerifyAncestorBoundary()
    {
        Must(RequireLocalFixedPath(folder)==folder&&RequireLocalFixedPath(profileAnchor)==profileAnchor&&
            folder.StartsWith(Path.TrimEndingDirectorySeparator(profileAnchor)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase));
        var p=Path.GetDirectoryName(folder)??throw new InvalidDataException();
        NoReparseAncestors(p);
        for(;;)
        {
            var acl=new DirectoryInfo(p).GetAccessControl(AccessControlSections.Owner|AccessControlSections.Access);
            Must(acl.GetOwner(typeof(SecurityIdentifier)) is SecurityIdentifier owner&&TrustedWindowsController(owner));
            var descriptor=new RawSecurityDescriptor(acl.GetSecurityDescriptorBinaryForm(),0);
            Must((descriptor.ControlFlags&ControlFlags.DiscretionaryAclPresent)!=0&&descriptor.DiscretionaryAcl is not null);
            var isRoot=String.Equals(p,Path.GetPathRoot(p),StringComparison.OrdinalIgnoreCase);
            // Untrusted create-only on the volume root cannot replace the
            // root or existing profile ancestors. All actual descendants
            // must deny untrusted mutation, reparse, DACL or delete rights.
            var dangerous=FileSystemRights.Delete|FileSystemRights.DeleteSubdirectoriesAndFiles|FileSystemRights.ChangePermissions|
                FileSystemRights.TakeOwnership|FileSystemRights.WriteAttributes|FileSystemRights.WriteExtendedAttributes;
            if(!isRoot)dangerous|=FileSystemRights.WriteData|FileSystemRights.AppendData;
            const uint genericWriteOrAll=0x40000000u|0x10000000u;
            // Inspect raw DACL entries, not a high-level rule projection
            // which could silently omit callback/object or unknown ACEs.
            foreach(GenericAce entry in descriptor.DiscretionaryAcl!)
            {
                Must(entry is CommonAce);
                var ace=(CommonAce)entry;
                Must(!ace.IsCallback&&(ace.AceQualifier==AceQualifier.AccessAllowed||ace.AceQualifier==AceQualifier.AccessDenied));
                if(ace.AceQualifier!=AceQualifier.AccessAllowed||(ace.AceFlags&AceFlags.InheritOnly)!=0)continue;
                if(!TrustedWindowsController(ace.SecurityIdentifier))
                    Must(((uint)ace.AccessMask&((uint)dangerous|genericWriteOrAll))==0);
            }
            if(isRoot)break;
            p=Path.GetDirectoryName(p)??throw new InvalidDataException();
        }
    }
    private static void NoReparseAncestors(string path)
    {
        var p=Path.GetFullPath(path);
        for(;;)
        {
            Must((File.GetAttributes(p)&FileAttributes.ReparsePoint)==0);
            var parent=Path.GetDirectoryName(p);
            if(parent is null||parent==p)break;
            p=parent;
        }
    }
    private DirectorySecurity PrivateDirectorySecurity()
    {
        var acl=new DirectorySecurity();acl.SetOwner(user);acl.SetAccessRuleProtection(true,false);
        acl.AddAccessRule(new FileSystemAccessRule(user,FileSystemRights.FullControl,
            InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
        return acl;
    }
    private FileSecurity PrivateFileSecurity()
    {
        var acl=new FileSecurity();acl.SetOwner(user);acl.SetAccessRuleProtection(true,false);
        acl.AddAccessRule(new FileSystemAccessRule(user,FileSystemRights.FullControl,AccessControlType.Allow));
        return acl;
    }
    private FileStream CreatePrivateFile(string path)=>new FileInfo(path).Create(FileMode.CreateNew,
        FileSystemRights.FullControl,FileShare.None,4096,FileOptions.WriteThrough,PrivateFileSecurity());
    private void ExactPrivateAcl(FileSystemSecurity acl)
    {
        Must(Equals(acl.GetOwner(typeof(SecurityIdentifier)),user));
        var rules=acl.GetAccessRules(true,true,typeof(SecurityIdentifier));Must(rules.Count==1);
        var rule=(FileSystemAccessRule)rules[0];
        Must(Equals(rule.IdentityReference,user)&&rule.AccessControlType==AccessControlType.Allow&&
            (rule.FileSystemRights&FileSystemRights.FullControl)==FileSystemRights.FullControl&&
            (acl.AreAccessRulesProtected&&!rule.IsInherited));
    }
    private void VerifyFolder()
    {
        Must(localEnrollmentStillCurrent());VerifyAncestorBoundary();NoReparseAncestors(folder);
        ExactPrivateAcl(new DirectoryInfo(folder).GetAccessControl(AccessControlSections.Owner|AccessControlSections.Access));
    }
    // Never auto-recreate a missing non-genesis ledger. Provisioning only
    // when the independently verified external floor is empty, not because
    // a disk file disappeared. Existing user settings are never modified.
    private void EnsureFolder(Head expected)
    {
        VerifyAncestorBoundary();
        if(!Directory.Exists(folder))
        {
            Must(expected==Genesis);
            var parent=Path.GetDirectoryName(folder)??throw new InvalidDataException();
            NoReparseAncestors(parent);VerifyAncestorBoundary();
            new DirectoryInfo(folder).Create(PrivateDirectorySecurity());
        }
        VerifyFolder();
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct FileInfoNative
    {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Creation,Access,Write;
        public uint VolumeSerial,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle,out FileInfoNative info);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern uint GetFinalPathNameByHandle(SafeFileHandle handle,StringBuilder path,uint size,uint flags);
    private void VerifyFile(FileStream f,string path)
    {
        NoReparseAncestors(path);VerifyFolder();
        Must(GetFileInformationByHandle(f.SafeFileHandle,out var i)&&i.Links==1&&
            (i.Attributes&(uint)(FileAttributes.ReparsePoint|FileAttributes.Directory))==0);
        var final=new StringBuilder(32768);uint n=GetFinalPathNameByHandle(f.SafeFileHandle,final,(uint)final.Capacity,0);
        Must(n>0&&n<(uint)final.Capacity&&final.ToString().StartsWith(@"\\?\",StringComparison.Ordinal)&&
            String.Equals(Path.GetFullPath(final.ToString()[4..]),Path.GetFullPath(path),StringComparison.OrdinalIgnoreCase));
        ExactPrivateAcl(f.GetAccessControl());
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, EntryPoint="CreateFileW")]
    private static extern SafeFileHandle OpenDirectory(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
    private sealed record Held(SafeFileHandle Directory,FileStream LockFile):IDisposable
    {
        public void Dispose(){LockFile.Dispose();Directory.Dispose();}
    }
    private void VerifyDirectoryHandle(SafeFileHandle handle)
    {
        Must(!handle.IsInvalid&&GetFileInformationByHandle(handle,out var i)&&(i.Attributes&(uint)FileAttributes.Directory)!=0&&
             (i.Attributes&(uint)FileAttributes.ReparsePoint)==0);
        var final=new StringBuilder(32768);uint n=GetFinalPathNameByHandle(handle,final,(uint)final.Capacity,0);
        Must(n>0&&n<(uint)final.Capacity&&final.ToString().StartsWith(@"\\?\",StringComparison.Ordinal)&&
            String.Equals(Path.GetFullPath(final.ToString()[4..]),folder,StringComparison.OrdinalIgnoreCase));
        VerifyFolder();
    }
    private Held Lock(Head expected)
    {
        EnsureFolder(expected);var path=Path.Combine(folder,"ledger.lock");
        var directory=OpenDirectory(folder,0x80|0x20000,1|2,IntPtr.Zero,3,0x02000000|0x00200000,IntPtr.Zero);
        FileStream? f=null;
        try
        {
            VerifyDirectoryHandle(directory);
            if(!File.Exists(path))
            {
                Must(expected==Genesis&&!Directory.EnumerateFileSystemEntries(folder).Any());
                using var created=CreatePrivateFile(path);
                VerifyFile(created,path);created.Flush(true);
            }
            NoReparseAncestors(path);
            f=new FileStream(path,FileMode.Open,FileAccess.ReadWrite,FileShare.None,4096,FileOptions.WriteThrough);
            VerifyFile(f,path);Must(f.Length==0);VerifyDirectoryHandle(directory);
            return new Held(directory,f);
        }
        catch{f?.Dispose();directory.Dispose();throw;}
    }
    private string EntryPath(int n)=>Path.Combine(folder,n.ToString("D8",System.Globalization.CultureInfo.InvariantCulture)+".dpapi");
    private (Head Head,Entry? Last) Audit()
    {
        VerifyFolder();var paths=Directory.EnumerateFileSystemEntries(folder).Take(MaxEntries+2).ToArray();
        Must(paths.Length>=1&&paths.Length<=MaxEntries+1&&paths.Contains(Path.Combine(folder,"ledger.lock"),StringComparer.OrdinalIgnoreCase));
        var head=Genesis;Entry? last=null;
        for(int n=1;n<paths.Length;n++)
        {
            string p=EntryPath(n);Must(paths.Contains(p,StringComparer.OrdinalIgnoreCase));
            using var f=new FileStream(p,FileMode.Open,FileAccess.Read,FileShare.Read,4096,FileOptions.SequentialScan);
            VerifyFile(f,p);Must(f.Length>0&&f.Length<=MaxWrappedBytes);
            var bytes=new byte[checked((int)f.Length)];f.ReadExactly(bytes);
            var plain=ProtectedData.Unprotect(bytes,entropy,DataProtectionScope.CurrentUser);
            try
            {
                Must(plain.Length>0&&plain.Length<=MaxWrappedBytes);
                var e=JsonSerializer.Deserialize<Entry>(plain)??throw new InvalidDataException();
                Must(JsonSerializer.SerializeToUtf8Bytes(e).AsSpan().SequenceEqual(plain)&&e.Version==1&&e.Term==term&&
                    e.Sequence==n&&e.PreviousDigest==head.Digest&&Hex(e.EnvelopeDigest)&&e.EnvelopeBase64.Length<=4*((MaxEnvelopeBytes+2)/3));
                var encrypted=Convert.FromBase64String(e.EnvelopeBase64);
                Must(encrypted.Length>0&&encrypted.Length<=MaxEnvelopeBytes&&Convert.ToBase64String(encrypted)==e.EnvelopeBase64&&Hash(encrypted)==e.EnvelopeDigest);
                head=new Head(n,Hash(plain));last=e;
            }
            finally{CryptographicOperations.ZeroMemory(plain);}
        }
        VerifyFolder();return(head,last);
    }
    // Caller-provided expected digest is a comparison, NOT proof of external
    // authority/freshness. The actual signed independent latest-floor verifier
    // must supply it in any future host. Losing or reverting this local
    // directory cannot establish a new genesis or a new authority.
    internal LocalReceipt? Stage(Head expected,byte[] encryptedEnvelope,string expectedEnvelopeDigest)
    {
        try
        {
            Must(Valid(expected)&&expected.Sequence<MaxEntries&&encryptedEnvelope is not null&&encryptedEnvelope.Length>0&&encryptedEnvelope.Length<=MaxEnvelopeBytes&&Hex(expectedEnvelopeDigest));
            var immutableEnvelope=encryptedEnvelope.ToArray();Must(Hash(immutableEnvelope)==expectedEnvelopeDigest);
            using var gate=Lock(expected);var prior=Audit();Must(prior.Head==expected);
            var e=new Entry(1,term,expected.Sequence+1,expected.Digest,expectedEnvelopeDigest,Convert.ToBase64String(immutableEnvelope));
            var plain=JsonSerializer.SerializeToUtf8Bytes(e);
            try
            {
                var wrapped=ProtectedData.Protect(plain,entropy,DataProtectionScope.CurrentUser);
                Must(wrapped.Length>0&&wrapped.Length<=MaxWrappedBytes);VerifyFolder();
                var p=EntryPath(e.Sequence);
                // Partial creation is retained as a blocking artifact.
                // Never rename/replace, repair, truncate or prune evidence.
                using(var f=CreatePrivateFile(p))
                {VerifyFile(f,p);f.Write(wrapped);f.Flush(true);}
                var after=Audit();var calculated=new Head(e.Sequence,Hash(plain));
                Must(after.Head==calculated&&after.Last==e);VerifyDirectoryHandle(gate.Directory);
                return new LocalReceipt(after.Head,e.EnvelopeDigest);
            }
            finally{CryptographicOperations.ZeroMemory(plain);}
        }
        catch{return null;}
    }
    internal byte[]? Readback(Head expected,string expectedEnvelopeDigest)
    {
        try
        {
            Must(Valid(expected)&&expected.Sequence>0&&Hex(expectedEnvelopeDigest));
            using var gate=Lock(expected);var found=Audit();
            Must(found.Head==expected&&found.Last?.EnvelopeDigest==expectedEnvelopeDigest);
            var encrypted=Convert.FromBase64String(found.Last!.EnvelopeBase64);Must(Hash(encrypted)==expectedEnvelopeDigest);VerifyDirectoryHandle(gate.Directory);
            return encrypted;
        }
        catch{return null;}
    }
}
