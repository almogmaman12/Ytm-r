// Source-only local authorization receipt. Not an Ed25519 signer, X25519
// unwrap device, authority grant, listener, wake authorization or release.
// No actual key generation, export, or credential modification.
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

internal sealed class NativeCustodianEnrollmentReceipt
{
    internal sealed record Proposal(string Namespace,string DeploymentDigest,string OwnerPinDigest,string EndpointDigest,
        string SignerDigest,string CustodyKeyDigest,string TermId,string TermFloorDigest,string QualificationDigest,long NotBefore,long ExpiresAt);
    internal sealed record SignedProposal(Proposal Proposal,string Signature);
    internal sealed record Challenge(string ProposalDigest,string Nonce,string OwnerChallenge,long IssuedAt,long ExpiresAt);
    internal sealed record Approval(string ProposalDigest,string OwnerChallenge,string AssertionDigest,string ReceiptDigest,long ExpiresAt,string Signature);
    private sealed record Pending(SignedProposal Proposal,Challenge Challenge,PasswordVault.WakeLocalPin LocalPin,long Deadline);
    private sealed record Record(int Version,SignedProposal Proposal,Challenge Challenge,string Assertion,Approval Approval,PasswordVault.WakeLocalPin LocalPin);
    private static readonly byte[] Entropy=Encoding.UTF8.GetBytes("YTM_NATIVE_CUSTODIAN_ENROLLMENT_RECEIPT_V1");
    private readonly bool enabled;
    private readonly string? authorityPublicKey,authorityDigest;
    private readonly string folder,filePath;
    private readonly Func<long> clock;
    private readonly Func<long> ticks;
    private readonly object gate=new();
    private long high=-1,mono=-1,baseWall=-1,baseMono=-1;
    private bool poisoned;
    private Pending? pending;
    private const long MaxSafe=9007199254740991L;
    private const int MaxBytes=65536;
    internal NativeCustodianEnrollmentReceipt(bool enabled=false,string? authorityPublicKey=null,string? authorityDigest=null,
        string? testFolder=null,Func<long>? clock=null,Func<long>? ticks=null)
    {
        this.enabled=enabled;this.authorityPublicKey=authorityPublicKey;this.authorityDigest=authorityDigest;
        this.clock=clock??(()=>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        this.ticks=ticks??(()=>(long)(Stopwatch.GetTimestamp()*(1000.0/Stopwatch.Frequency)));
        folder=Path.GetFullPath(testFolder??Store.Folder);filePath=Path.Combine(folder,"custodian-enrollment-receipt.v1.dpapi");
    }
    private static bool Hex(string? s)=>s is not null&&s.Length==64&&s.Any(c=>c!='0')&&s.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    private static byte[] Wire(params object[] fields)=>JsonSerializer.SerializeToUtf8Bytes(fields);
    private static string Hash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    private static bool ValidTime(long t)=>t>0&&t<=MaxSafe;
    private long Time()
    {
        long at=clock(),m=ticks();
        if(poisoned||!ValidTime(at)||at<high||m<0||m<mono||
            baseWall>=0&&Math.Abs((double)(at-baseWall)-(m-baseMono))>250){poisoned=true;throw new CryptographicException();}
        if(baseWall<0){baseWall=at;baseMono=m;}
        high=at;mono=m;return at;
    }
    private static bool Valid(Proposal? p)=>p is not null&&new[]{p.Namespace,p.DeploymentDigest,p.OwnerPinDigest,p.EndpointDigest,p.SignerDigest,p.CustodyKeyDigest,
        p.TermId,p.TermFloorDigest,p.QualificationDigest}.All(Hex)&&p.SignerDigest!=p.CustodyKeyDigest&&ValidTime(p.NotBefore)&&ValidTime(p.ExpiresAt)&&
        p.ExpiresAt>p.NotBefore&&p.ExpiresAt-p.NotBefore<=86400000;
    internal static byte[] ProposalBody(Proposal p)=>Wire("YTM_CUSTODIAN_FIXED_TERM_PROPOSAL_V1",p.Namespace,p.DeploymentDigest,p.OwnerPinDigest,
        p.EndpointDigest,p.SignerDigest,p.CustodyKeyDigest,p.TermId,p.TermFloorDigest,p.QualificationDigest,p.NotBefore,p.ExpiresAt);
    internal static string ProposalDigest(Proposal p)=>Hash(ProposalBody(p));
    private static string OwnerChallenge(string proposalDigest,string nonce,long issued,long expires)=>
        PasswordVault.Encode(SHA256.HashData(Wire("YTM_CUSTODIAN_OWNER_ENROLLMENT_V1",proposalDigest,nonce,issued,expires)));
    internal static string ReceiptDigest(Challenge c,string assertion)=>
        Hash(Wire("YTM_CUSTODIAN_OWNER_RECEIPT_V1",c.ProposalDigest,c.OwnerChallenge,Hash(Encoding.UTF8.GetBytes(assertion)),c.IssuedAt,c.ExpiresAt));
    internal static byte[] ApprovalBody(Approval a)=>Wire("YTM_CUSTODIAN_INDEPENDENT_RECEIPT_APPROVAL_V1",a.ProposalDigest,a.OwnerChallenge,a.AssertionDigest,a.ReceiptDigest,a.ExpiresAt);
    private bool Verify(byte[] body,string signature)
    {
        if(!Hex(authorityDigest)||authorityPublicKey is null)return false;
        var pub=PasswordVault.Decode(authorityPublicKey,120);
        if(Hash(pub)!=authorityDigest)return false;
        var sig=PasswordVault.Decode(signature,64);
        if(sig.Length!=64)return false;
        using var key=ECDsa.Create();key.ImportSubjectPublicKeyInfo(pub,out var consumed);
        if(consumed!=pub.Length||key.ExportParameters(false).Curve.Oid.Value!="1.2.840.10045.3.1.7")return false;
        return key.VerifyData(body,sig,HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }
    private bool ProposalValid(SignedProposal? signed,string expected,PasswordVault.WakeLocalPin? pin,long at)
    {
        var p=signed?.Proposal;
        return Valid(p)&&pin is not null&&p!.OwnerPinDigest==pin.PublicPinDigest&&Hex(expected)&&ProposalDigest(p)==expected&&
            p.NotBefore<=at&&at<p.ExpiresAt&&p.SignerDigest!=authorityDigest&&p.CustodyKeyDigest!=authorityDigest&&Verify(ProposalBody(p),signed!.Signature);
    }
    // A private trusted provisioning call only. No wire dispatch exists.
    // The independently pinned proposal proves a prospective fixed term,
    // not a valid signer/custodian or actual ownership. Owner passkey consent
    // must be fresh and exactly for the enrollment domain.
    internal Challenge? Begin(PasswordVault vault,Settings current,SignedProposal signed,string expectedProposalDigest)
    {
        if(!enabled)return null;
        lock(gate)
        {
            try
            {
                pending=null;long at=Time();
                if(File.Exists(filePath))return null; // no overwrite/rotation/re-enrollment here
                var pin=vault.ReadWakeLocalPin(current);
                if(!ProposalValid(signed,expectedProposalDigest,pin,at))return null;
                long expires=Math.Min(signed.Proposal.ExpiresAt,at+60000);
                string nonce=Hash(RandomNumberGenerator.GetBytes(32));
                var c=new Challenge(expectedProposalDigest,nonce,OwnerChallenge(expectedProposalDigest,nonce,at,expires),at,expires);
                pending=new Pending(signed,c,pin!,mono+expires-at);
                return c;
            }
            catch{return null;}
        }
    }
    private bool ValidRecord(Record r,PasswordVault vault,Settings current,string expectedProposalDigest,string expectedReceiptDigest,bool fresh)
    {
        long at=Time();var c=r.Challenge;var a=r.Approval;
        if(r.Version!=1||r.LocalPin!=vault.ReadWakeLocalPin(current)||!ProposalValid(r.Proposal,expectedProposalDigest,r.LocalPin,at)||
            c.ProposalDigest!=expectedProposalDigest||!Hex(c.Nonce)||!ValidTime(c.IssuedAt)||!ValidTime(c.ExpiresAt)||
            c.IssuedAt<r.Proposal.Proposal.NotBefore||c.ExpiresAt<=c.IssuedAt||c.ExpiresAt-c.IssuedAt>60000||
            c.ExpiresAt>r.Proposal.Proposal.ExpiresAt||at<c.IssuedAt||fresh&&at>=c.ExpiresAt||
            c.OwnerChallenge!=OwnerChallenge(c.ProposalDigest,c.Nonce,c.IssuedAt,c.ExpiresAt)||r.Assertion.Length>8192||
            a.ProposalDigest!=c.ProposalDigest||a.OwnerChallenge!=c.OwnerChallenge||a.AssertionDigest!=Hash(Encoding.UTF8.GetBytes(r.Assertion))||
            a.ReceiptDigest!=expectedReceiptDigest||a.ReceiptDigest!=ReceiptDigest(c,r.Assertion)||!Hex(expectedReceiptDigest)||
            a.ExpiresAt!=r.Proposal.Proposal.ExpiresAt||!Verify(ApprovalBody(a),a.Signature))return false;
        using var doc=JsonDocument.Parse(r.Assertion,new JsonDocumentOptions{MaxDepth=4});
        return vault.VerifyCustodyOwnerAssertion(current,r.LocalPin,c.OwnerChallenge,authorityDigest!,doc.RootElement);
    }
    private static void RejectLink(string path){if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new IOException();}
    private Record Read()
    {
        RejectLink(folder);RejectLink(filePath);
        using var stream=new FileStream(filePath,FileMode.Open,FileAccess.Read,FileShare.Read,4096,FileOptions.SequentialScan);
        if(stream.Length<=0||stream.Length>MaxBytes)throw new IOException();
        var protectedBytes=new byte[checked((int)stream.Length)];stream.ReadExactly(protectedBytes);
        var plain=ProtectedData.Unprotect(protectedBytes,Entropy,DataProtectionScope.CurrentUser);
        try
        {
            if(plain.Length==0||plain.Length>MaxBytes)throw new IOException();
            var r=JsonSerializer.Deserialize<Record>(plain)??throw new IOException();
            if(!JsonSerializer.SerializeToUtf8Bytes(r).AsSpan().SequenceEqual(plain))throw new IOException();
            return r;
        }
        finally{CryptographicOperations.ZeroMemory(plain);}
    }
    // One-use local pending challenge. External approval must authenticate
    // and retain this receipt digest BEFORE local installation. An existing
    // file (even partial/corrupt) blocks a second install: no silent recovery.
    internal bool Complete(PasswordVault vault,Settings current,string assertion,Approval approval,string expectedReceiptDigest)
    {
        if(!enabled)return false;
        lock(gate)
        {
            var p=pending;pending=null;
            try
            {
                if(p is null||Time()>=p.Challenge.ExpiresAt||mono>=p.Deadline||assertion.Length>8192)return false;
                var r=new Record(1,p.Proposal,p.Challenge,assertion,approval,p.LocalPin);
                if(!ValidRecord(r,vault,current,p.Challenge.ProposalDigest,expectedReceiptDigest,true))return false;
                if(!Directory.Exists(folder))Directory.CreateDirectory(folder);
                RejectLink(folder);
                var plain=JsonSerializer.SerializeToUtf8Bytes(r);
                try
                {
                    var wrapped=ProtectedData.Protect(plain,Entropy,DataProtectionScope.CurrentUser);
                    if(wrapped.Length>MaxBytes||Time()>=p.Challenge.ExpiresAt||mono>=p.Deadline||
                        vault.ReadWakeLocalPin(current)!=p.LocalPin)return false;
                    // CREATE_NEW is atomic. Flush before readback; an interrupted
                    // write leaves a blocking file, never an older valid receipt.
                    using(var stream=new FileStream(filePath,FileMode.CreateNew,FileAccess.Write,FileShare.None,4096,FileOptions.WriteThrough))
                    {stream.Write(wrapped);stream.Flush(flushToDisk:true);}
                    return ValidRecord(Read(),vault,current,p.Challenge.ProposalDigest,expectedReceiptDigest,true)&&mono<p.Deadline;
                }
                finally{CryptographicOperations.ZeroMemory(plain);}
            }
            catch{return false;}
        }
    }
    // Expected proposal/receipt digests are independently retained *latest*
    // trusted pins, never loaded from this DPAPI file or the application DB.
    // A live term and still-current local owner pin are both necessary.
    // This is proof of enrollment consent only; never a signer/lease grant.
    internal bool MatchesCurrent(PasswordVault vault,Settings current,string expectedProposalDigest,string expectedReceiptDigest)
    {
        if(!enabled)return false;
        lock(gate){try{return ValidRecord(Read(),vault,current,expectedProposalDigest,expectedReceiptDigest,false);}catch{return false;}}
    }
    // Fixed-term binding for future encrypted segment custody. This still
    // proves only consent, not independent journal/authority acceptance.
    internal bool MatchesCurrentTerm(PasswordVault vault,Settings current,string expectedProposalDigest,string expectedReceiptDigest,
        string expectedTermId,string expectedEnrolledTermFloorDigest)
    {
        if(!enabled||!Hex(expectedTermId)||!Hex(expectedEnrolledTermFloorDigest))return false;
        lock(gate)
        {
            try
            {
                var r=Read();
                return r.Proposal.Proposal.TermId==expectedTermId&&r.Proposal.Proposal.TermFloorDigest==expectedEnrolledTermFloorDigest&&
                    ValidRecord(r,vault,current,expectedProposalDigest,expectedReceiptDigest,false);
            }
            catch{return false;}
        }
    }

}
