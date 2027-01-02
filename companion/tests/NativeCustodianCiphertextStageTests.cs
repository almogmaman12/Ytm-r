using System.Security.Cryptography;
using System.Security.AccessControl;
using System.Security.Principal;
using YtmCompanion;

internal static class NativeCustodianCiphertextStageTests
{
    private static void Check(bool yes,string step="unspecified"){if(!yes)throw new Exception("Native custodian ciphertext stage invariant failed: "+step);}
    private static string AccessDescriptor(FileSystemSecurity acl)=>acl.GetSecurityDescriptorSddlForm(AccessControlSections.Access);
    // .NET FileSystemSecurity.Persist only writes *modified* ACL sections.
    // Passing the untouched object from GetAccessControl back to SetAccessControl
    // would leave the deliberately widened DACL in place.
    private static void RestoreDirectoryAccess(DirectoryInfo directory,DirectorySecurity original)
    {
        var restore=directory.GetAccessControl();
        restore.SetSecurityDescriptorBinaryForm(original.GetSecurityDescriptorBinaryForm(),AccessControlSections.Access);
        directory.SetAccessControl(restore);
        Check(AccessDescriptor(directory.GetAccessControl())==AccessDescriptor(original),"parent DACL exact restoration");
    }
    private static void RestoreFileAccess(FileInfo file,FileSecurity original)
    {
        var restore=file.GetAccessControl();
        restore.SetSecurityDescriptorBinaryForm(original.GetSecurityDescriptorBinaryForm(),AccessControlSections.Access);
        file.SetAccessControl(restore);
        Check(AccessDescriptor(file.GetAccessControl())==AccessDescriptor(original),"file DACL exact restoration");
    }
    private static string Hash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    internal static void Run()
    {
        // Random synthetic ciphertext-like bytes only; no actual journal key,
        // provider credentials, records, or enrollment state.
        string dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ytmr-custody-stage-test-"+Guid.NewGuid().ToString("N"));
        string term=Hash(RandomNumberGenerator.GetBytes(32));
        _=NativeCustodianCiphertextStage.OpenSynthetic(dir,term); // validate local drive before fixture creation
        // A disposable explicit owner-only directory, not a broad inherited
        // runner ACL. Real ancestor-boundary checks remain mandatory.
        using(var identity=WindowsIdentity.GetCurrent())
        {
            var owner=identity.User??throw new Exception("Native fixture Windows owner unavailable.");
            var privateAcl=new DirectorySecurity();privateAcl.SetOwner(owner);privateAcl.SetAccessRuleProtection(true,false);
            privateAcl.AddAccessRule(new FileSystemAccessRule(owner,FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
            new DirectoryInfo(dir).Create(privateAcl);
        }
        try
        {
            byte[] a=RandomNumberGenerator.GetBytes(96),b=RandomNumberGenerator.GetBytes(96);
            foreach(string bad in new[]{@"\\not-a-real-host\share\ytmr-custody-stage-test-invalid",@"\\?\C:\ytmr-custody-stage-test-invalid",
                @"\\.\C:\ytmr-custody-stage-test-invalid",dir+@"\..\ytmr-custody-stage-test-alias"})
            {
                bool denied=false;
                try{_ = NativeCustodianCiphertextStage.OpenSynthetic(bad,term);}catch(InvalidDataException){denied=true;}
                Check(denied);
            }
            // An untrusted write-capable ancestor blocks even genesis:
            // no custody directory or lock may be created before this denial.
            var parentInfo=new DirectoryInfo(dir);var parentAcl=parentInfo.GetAccessControl();
            var widenedParent=parentInfo.GetAccessControl();widenedParent.AddAccessRule(new FileSystemAccessRule(
                new SecurityIdentifier(WellKnownSidType.WorldSid,null),FileSystemRights.WriteData|FileSystemRights.DeleteSubdirectoriesAndFiles,AccessControlType.Allow));
            parentInfo.SetAccessControl(widenedParent);
            var rejected=NativeCustodianCiphertextStage.OpenSynthetic(dir,term);
            Check(rejected.Stage(NativeCustodianCiphertextStage.Genesis,a,Hash(a)) is null&&!Directory.Exists(Path.Combine(dir,"stage-"+term)),"unsafe ancestor denied before creation");
            RestoreDirectoryAccess(parentInfo,parentAcl);
            var host=NativeCustodianCiphertextStage.OpenSynthetic(dir,term);var genesis=NativeCustodianCiphertextStage.Genesis;
            Check(host.Stage(genesis,a,Hash(b)) is null);
            var first=host.Stage(genesis,a,Hash(a));Check(first is not null&&first.LocalBytesOnly&&!first.Acceptance&&!first.ApplicationAck&&first.Head.Sequence==1,"owner-only genesis stage");
            var reopened=NativeCustodianCiphertextStage.OpenSynthetic(dir,term);
            Check(reopened.Readback(first!.Head,Hash(a))?.SequenceEqual(a)==true,"reopen/readback");
            Check(reopened.Stage(genesis,b,Hash(b)) is null);
            Check(reopened.Readback(first.Head,Hash(b)) is null);
            var second=reopened.Stage(first.Head,b,Hash(b));Check(second is not null&&second.Head.Sequence==2&&!second.Acceptance,"second immutable stage");
            Check(reopened.Readback(first.Head,Hash(a)) is null);
            Check(reopened.Readback(second!.Head,Hash(b))?.SequenceEqual(b)==true);
            // Simulate stale local restore/deletion; independently retained
            // latest sequence rejects rolled-back ledger and no repair occurs.
            string folder=Path.Combine(dir,"stage-"+term),last=Path.Combine(folder,"00000002.dpapi");
            var original=File.ReadAllBytes(last);var corrupt=original.ToArray();corrupt[corrupt.Length/2]^=0xff;
            File.WriteAllBytes(last,corrupt);Check(reopened.Readback(second.Head,Hash(b)) is null);
            File.WriteAllBytes(last,original);Check(reopened.Readback(second.Head,Hash(b))?.SequenceEqual(b)==true,"readback after exact fixture restoration");
            var originalAcl=new FileInfo(last).GetAccessControl();
            var widened=new FileInfo(last).GetAccessControl();widened.AddAccessRule(new FileSystemAccessRule(
                new SecurityIdentifier(WellKnownSidType.WorldSid,null),FileSystemRights.ReadData,AccessControlType.Allow));
            new FileInfo(last).SetAccessControl(widened);Check(reopened.Readback(second.Head,Hash(b)) is null);
            RestoreFileAccess(new FileInfo(last),originalAcl);Check(reopened.Readback(second.Head,Hash(b))?.SequenceEqual(b)==true,"readback after exact fixture restoration");
            File.Delete(last);Check(reopened.Readback(second.Head,Hash(b)) is null);
            Check(reopened.Stage(second.Head,b,Hash(b)) is null);
            Check(!File.Exists(last));
            // Corrupt partial record must block even when expected prior
            // head would otherwise be valid; no truncate or overwrite.
            File.WriteAllText(last,"partial");Check(reopened.Stage(first.Head,b,Hash(b)) is null);
            Check(File.ReadAllText(last)=="partial");
        }
        finally{Directory.Delete(dir,true);}
    }
}
