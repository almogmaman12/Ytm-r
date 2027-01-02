using System.Security.Cryptography;
using System.Security.AccessControl;
using System.Security.Principal;
using YtmCompanion;

internal static class NativeCustodianCiphertextStageTests
{
    private static void Check(bool yes){if(!yes)throw new Exception("Native custodian ciphertext stage invariant failed.");}
    private static string Hash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    internal static void Run()
    {
        // Random synthetic ciphertext-like bytes only; no actual journal key,
        // provider credentials, records, or enrollment state.
        string dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ytmr-custody-stage-test-"+Guid.NewGuid().ToString("N"));
        string term=Hash(RandomNumberGenerator.GetBytes(32));
        _=NativeCustodianCiphertextStage.OpenSynthetic(dir,term); // validate local drive before fixture creation
        Directory.CreateDirectory(dir);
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
            Check(rejected.Stage(NativeCustodianCiphertextStage.Genesis,a,Hash(a)) is null&&!Directory.Exists(Path.Combine(dir,"stage-"+term)));
            parentInfo.SetAccessControl(parentAcl);
            var host=NativeCustodianCiphertextStage.OpenSynthetic(dir,term);var genesis=NativeCustodianCiphertextStage.Genesis;
            Check(host.Stage(genesis,a,Hash(b)) is null);
            var first=host.Stage(genesis,a,Hash(a));Check(first is not null&&first.LocalBytesOnly&&!first.Acceptance&&!first.ApplicationAck&&first.Head.Sequence==1);
            var reopened=NativeCustodianCiphertextStage.OpenSynthetic(dir,term);
            Check(reopened.Readback(first!.Head,Hash(a))?.SequenceEqual(a)==true);
            Check(reopened.Stage(genesis,b,Hash(b)) is null);
            Check(reopened.Readback(first.Head,Hash(b)) is null);
            var second=reopened.Stage(first.Head,b,Hash(b));Check(second is not null&&second.Head.Sequence==2&&!second.Acceptance);
            Check(reopened.Readback(first.Head,Hash(a)) is null);
            Check(reopened.Readback(second!.Head,Hash(b))?.SequenceEqual(b)==true);
            // Simulate stale local restore/deletion; independently retained
            // latest sequence rejects rolled-back ledger and no repair occurs.
            string folder=Path.Combine(dir,"stage-"+term),last=Path.Combine(folder,"00000002.dpapi");
            var original=File.ReadAllBytes(last);var corrupt=original.ToArray();corrupt[corrupt.Length/2]^=0xff;
            File.WriteAllBytes(last,corrupt);Check(reopened.Readback(second.Head,Hash(b)) is null);
            File.WriteAllBytes(last,original);Check(reopened.Readback(second.Head,Hash(b))?.SequenceEqual(b)==true);
            var originalAcl=new FileInfo(last).GetAccessControl();
            var widened=new FileInfo(last).GetAccessControl();widened.AddAccessRule(new FileSystemAccessRule(
                new SecurityIdentifier(WellKnownSidType.WorldSid,null),FileSystemRights.ReadData,AccessControlType.Allow));
            new FileInfo(last).SetAccessControl(widened);Check(reopened.Readback(second.Head,Hash(b)) is null);
            new FileInfo(last).SetAccessControl(originalAcl);Check(reopened.Readback(second.Head,Hash(b))?.SequenceEqual(b)==true);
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
