using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using YtmCompanion;

internal static class PasswordRecoveryTests
{
    private const string Original="synthetic-old-password";
    private const string Replacement="synthetic-new-password";
    private const string Origin="https://relay.example.com";
    private const string Request="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private static void Check(bool ok,string message){if(!ok)throw new Exception(message);}
    private static byte[] Aad(string op,string challenge,string direction)
        => JsonSerializer.SerializeToUtf8Bytes(new[]{"ytmr-password-v1","companion",op,challenge,direction});
    private static byte[] CopyAad()=>Encoding.UTF8.GetBytes("ytmr-password-v1/companion/copy");
    private static (string iv,string data) Seal(byte[] key,byte[] clear,byte[] aad)
    {
        byte[] iv=RandomNumberGenerator.GetBytes(12),bytes=new byte[clear.Length+16];
        using(var aes=new AesGcm(key,16))aes.Encrypt(iv,clear,bytes.AsSpan(0,clear.Length),bytes.AsSpan(clear.Length),aad);
        return(PasswordVault.Encode(iv),PasswordVault.Encode(bytes));
    }
    private static byte[] Open(byte[] key,string iv,string data,byte[] aad)
    {
        var ciphertext=PasswordVault.Decode(data,6144);var clear=new byte[ciphertext.Length-16];
        using(var aes=new AesGcm(key,16))aes.Decrypt(PasswordVault.Decode(iv,12),ciphertext.AsSpan(0,clear.Length),ciphertext.AsSpan(clear.Length),clear,aad);
        return clear;
    }
    private static JsonObject WithoutPassword(byte[] bytes)
    {
        var obj=JsonNode.Parse(bytes)!.AsObject();
        obj.Remove("Salt");obj.Remove("PasswordHash");obj.Remove("PasswordVaultState");
        return obj;
    }
    internal static void Run(string config,string tempRoot)
    {
        var recoveryDir=Path.Combine(tempRoot,"passkey-recovery-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(recoveryDir);
        try
        {
            var path=Path.Combine(recoveryDir,"settings.json");
            var settings=new Settings{ExtensionFolder=@"C:\Example\Extension",PublicKey=PublisherTrust.PublicKey??"",
                AutomaticUpdates=true,StartWithWindows=true,AutomaticCrashRecovery=true,NativeConfig=config,
                CloudAutoConfig="synthetic-opaque-protected-value",NativeCompanionUpdates=true,NativeRemoteUpdates=false,
                NativeFiles=true,NativeFilesDocuments=true,NativeFilesDownloads=false,NativeFilesUnsavedWord=false,
                NativeFilesLiveDefaultApplied=true,NativeControls=false};
            Store.SetPassword(settings,Original);
            // Exercise migration from a preceding version's opted-in encrypted
            // code-only state. Never expose it without a newly approved pin.
            var legacy=new{authKey=RandomNumberGenerator.GetBytes(32),copyIv=PasswordVault.Encode(RandomNumberGenerator.GetBytes(12)),
                copyData=PasswordVault.Encode(RandomNumberGenerator.GetBytes(32))};
            settings.PasswordVaultState=Convert.ToBase64String(ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(legacy),
                Encoding.UTF8.GetBytes("ytmr-password-v1/companion/local-state"),DataProtectionScope.CurrentUser));
            Store.SaveTo(settings,path);Store.BackupBeforeUpdate(path);
            settings.NativeFilesDocuments=false;settings.NativeCompanionUpdates=false;
            Store.SaveTo(settings,path);
            string[] copies=[path,Store.MirrorPath(path),Store.UpdateBackupPath(path)];
            var original=copies.Select(File.ReadAllBytes).ToArray();
            var handler=new PasswordVault();
            int commits=0;
            void Commit(Settings next){Store.SavePasswordStateTo(next,path);settings=next;commits++;}
            void Unchanged(byte[][] prior)
                =>Check(copies.Zip(prior).All(pair=>File.ReadAllBytes(pair.First).SequenceEqual(pair.Second)),
                    "Rejected/cancelled recovery changed settings or backups");
            JsonElement Call(object message,string connection="phone-session",Func<string,bool>? confirm=null,CancellationToken ct=default)
                =>JsonSerializer.SerializeToElement(handler.Process(settings,JsonSerializer.SerializeToElement(message),connection,Commit,ct,confirm));
            JsonElement Status()=>Call(new{target="companion",request=Request,action="status"});
            JsonElement Challenge(string op,Func<string,bool>? confirm=null)
                =>Call(new{target="companion",request=Request,action="challenge",operation=op},confirm:confirm);
            static string Ch(JsonElement value)=>value.GetProperty("challenge").GetString()!;
            static bool Error(JsonElement value)=>value.TryGetProperty("error",out _);
            static bool Success(JsonElement value)=>value.TryGetProperty("data",out _);
            static string? S(JsonElement value,string key)=>value.GetProperty(key).GetString();
            using var signer=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            using var impostor=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            string id=PasswordVault.Encode(RandomNumberGenerator.GetBytes(32));
            string publicKey=PasswordVault.Encode(signer.ExportSubjectPublicKeyInfo());
            object Proof(string challenge,byte flags=5,string origin=Origin,string rp="relay.example.com",
                ECDsa? key=null,string? credential=null,bool crossOrigin=false,string type="webauthn.get")
            {
                var auth=new byte[37];SHA256.HashData(Encoding.UTF8.GetBytes(rp)).CopyTo(auth,0);auth[32]=flags;
                var client=JsonSerializer.SerializeToUtf8Bytes(new{type,challenge,origin,crossOrigin});
                var signature=(key??signer).SignData(auth.Concat(SHA256.HashData(client)).ToArray(),
                    HashAlgorithmName.SHA256,DSASignatureFormat.Rfc3279DerSequence);
                return new{credentialId=credential??id,authenticatorData=PasswordVault.Encode(auth),
                    clientDataJSON=PasswordVault.Encode(client),signature=PasswordVault.Encode(signature)};
            }
            object ExecuteMessage(byte[] auth,string op,string challenge,object payload)
            {
                var e=Seal(auth,JsonSerializer.SerializeToUtf8Bytes(payload),Aad(op,challenge,"request"));
                return new{target="companion",request=Request,action="execute",operation=op,challenge,iv=e.iv,data=e.data};
            }
            (byte[] auth,byte[] vault) StartLocal()
            {
                var seed=PasswordVault.Decode(handler.BeginPairing(settings),32);
                try{return(PasswordVault.Derive(seed,"auth"),PasswordVault.Derive(seed,"vault"));}
                finally{CryptographicOperations.ZeroMemory(seed);}
            }
            object Registration(string ch)=>new{credentialId=id,publicKey,assertion=Proof(ch)};
            Check(!Status().GetProperty("enrolled").GetBoolean()&&!Status().GetProperty("available").GetBoolean(),
                "Legacy state was treated as passkey enrollment");
            Check(handler.ReadWakeLocalPin(settings)==null,"Legacy vault supplied a wake owner pin");
            Check(Error(Challenge("reveal"))&&Error(Challenge("enroll",_=>true)),
                "Remote code-only or unsolicited enrollment succeeded");
            var (cancelAuth,cancelVault)=StartLocal();
            Check(Status().GetProperty("pairing").GetBoolean(),"Local pairing not advertised");
            var cancelChallenge=Ch(Challenge("enroll",_=>true));
            var cancelRequest=ExecuteMessage(cancelAuth,"enroll",cancelChallenge,Registration(cancelChallenge));
            Check(Error(Call(cancelRequest,confirm:_=>false))&&Error(Call(cancelRequest,confirm:_=>true)),
                "Denied local confirmation was reused");
            CryptographicOperations.ZeroMemory(cancelAuth);CryptographicOperations.ZeroMemory(cancelVault);
            Check(!Status().GetProperty("pairing").GetBoolean()&&commits==0,"Denied enrollment remained active");
            Unchanged(original);
            var (auth,vault)=StartLocal();
            var first=Challenge("enroll",_=>true);
            Check(S(first,"origin")==Origin,"Enrollment origin was not trusted HTTPS origin");
            var ch=Ch(first);
            var enrollment=Call(ExecuteMessage(auth,"enroll",ch,Registration(ch)),confirm:_=>true);
            Check(Success(enrollment)&&Status().GetProperty("enrolled").GetBoolean()&&!Status().GetProperty("available").GetBoolean()
                &&!Status().GetProperty("pairing").GetBoolean()&&Store.Verify(settings,Original)&&commits==1,
                "Enrollment failed or changed the old verifier");
            Check(!settings.PasswordVaultState.Contains(Original),"Plaintext persisted");
            var wakePin=handler.ReadWakeLocalPin(settings);
            string expectedPin=Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new[]{id,publicKey,Origin}))).ToLowerInvariant();
            Check(wakePin is not null&&wakePin.PublicPinDigest==expectedPin&&wakePin.OwnerOrigin==Origin&&
                wakePin.PrivateStateDigest.Length==64&&handler.ReadWakeLocalPin(settings)==wakePin,"Wake local paired pin was not retained exactly");
            // Source-only custodian enrollment receipt: an actual paired
            // owner passkey plus independent purpose-bound ES256 approval,
            // DPAPI durable readback; no actual Ed25519/X25519 key generated.
            {
                using var authority=ECDsa.Create(ECCurve.NamedCurves.nistP256);
                string Hash(byte[] bytes)=>Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
                string Tag(string label)=>Hash(Encoding.UTF8.GetBytes(label));
                string Sign(byte[] bytes)=>PasswordVault.Encode(authority.SignData(bytes,HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation));
                string authorityPub=PasswordVault.Encode(authority.ExportSubjectPublicKeyInfo()),authorityId=Hash(authority.ExportSubjectPublicKeyInfo());
                string custodyDir=Path.Combine(recoveryDir,"custodian-fixture");
                long at=1000000,elapsed=5000;
                var p=new NativeCustodianEnrollmentReceipt.Proposal(Tag("namespace"),Tag("deployment"),wakePin!.PublicPinDigest,
                    Tag("endpoint"),Tag("Ed25519 fingerprint only"),Tag("X25519 fingerprint only"),Tag("term"),Tag("floor"),Tag("qualified fixture"),at-1000,at+120000);
                var signed=new NativeCustodianEnrollmentReceipt.SignedProposal(p,Sign(NativeCustodianEnrollmentReceipt.ProposalBody(p)));
                string proposalDigest=NativeCustodianEnrollmentReceipt.ProposalDigest(p);
                NativeCustodianEnrollmentReceipt New(bool enabled=true)=>new(enabled,authorityPub,authorityId,custodyDir,()=>at,()=>elapsed);
                var off=New(false);
                Check(off.Begin(handler,settings,signed,proposalDigest)==null&&!Directory.Exists(custodyDir),"Disabled custody receipt touched disk");
                var receipt=New();
                Check(receipt.Begin(handler,settings,signed,Tag("stale"))==null,"Stale independent proposal admitted");
                Check(receipt.Begin(handler,settings,signed with{Signature=PasswordVault.Encode(RandomNumberGenerator.GetBytes(64))},proposalDigest)==null,"Forged proposal admitted");
                var c=receipt.Begin(handler,settings,signed,proposalDigest)??throw new Exception("Valid local custody challenge denied");
                string assertWrong=JsonSerializer.Serialize(Proof(c.OwnerChallenge,key:impostor));
                NativeCustodianEnrollmentReceipt.Approval Approval(NativeCustodianEnrollmentReceipt.Challenge challenge,string assertionText)
                {
                    var a=new NativeCustodianEnrollmentReceipt.Approval(challenge.ProposalDigest,challenge.OwnerChallenge,Hash(Encoding.UTF8.GetBytes(assertionText)),
                        NativeCustodianEnrollmentReceipt.ReceiptDigest(challenge,assertionText),p.ExpiresAt,"");
                    return a with{Signature=Sign(NativeCustodianEnrollmentReceipt.ApprovalBody(a))};
                }
                var bad=Approval(c,assertWrong);
                Check(!receipt.Complete(handler,settings,assertWrong,bad,bad.ReceiptDigest)&&!Directory.Exists(custodyDir),"Wrong owner passkey stored custody receipt");
                c=receipt.Begin(handler,settings,signed,proposalDigest)??throw new Exception("Fresh custody challenge denied");
                string assertion=JsonSerializer.Serialize(Proof(c.OwnerChallenge));var approval=Approval(c,assertion);
                Check(receipt.Complete(handler,settings,assertion,approval,approval.ReceiptDigest),"Approved DPAPI custody receipt failed");
                Check(!receipt.Complete(handler,settings,assertion,approval,approval.ReceiptDigest)&&receipt.Begin(handler,settings,signed,proposalDigest)==null,"Receipt replay/overwrite permitted");
                var restarted=New();
                Check(restarted.MatchesCurrent(handler,settings,proposalDigest,approval.ReceiptDigest)&&
                    !restarted.MatchesCurrent(handler,settings,proposalDigest,Tag("old receipt")),"Durable custody receipt pin mismatch");
                Check(restarted.MatchesCurrentTerm(handler,settings,proposalDigest,approval.ReceiptDigest,p.TermId,p.TermFloorDigest)&&
                    !restarted.MatchesCurrentTerm(handler,settings,proposalDigest,approval.ReceiptDigest,Tag("wrong term"),p.TermFloorDigest)&&
                    !restarted.MatchesCurrentTerm(handler,settings,proposalDigest,approval.ReceiptDigest,p.TermId,Tag("wrong floor")),
                    "Fixed-term ciphertext stage consent binding failed");
                string file=Path.Combine(custodyDir,"custodian-enrollment-receipt.v1.dpapi");
                Check(!Encoding.UTF8.GetString(File.ReadAllBytes(file)).Contains(assertion,StringComparison.Ordinal),"Passkey assertion persisted in plaintext");
                at+=120001;elapsed+=120001;
                Check(!restarted.MatchesCurrent(handler,settings,proposalDigest,approval.ReceiptDigest),"Expired custody term accepted");
            }


            Check(copies.Select(File.ReadAllBytes).Zip(original).All(pair=>JsonNode.DeepEquals(WithoutPassword(pair.First),WithoutPassword(pair.Second))),
                "Enrollment changed unrelated settings or historical permissions");
            Check(Error(Challenge("reveal")),"Missing copy was treated as revealed password");
            var beforeReset=copies.Select(File.ReadAllBytes).ToArray();
            object Reset(string challenge,object assertion,string copyIv="",string copyData="")
                =>new{assertion,password=Replacement,copyIv,copyData};
            foreach(var makeProof in new Func<string,object>[]{c=>new{},c=>Proof(c,flags:1),
                c=>Proof(c,origin:"https://evil.example.com"),c=>Proof(c,rp:"evil.example.com"),c=>Proof(c,key:impostor),
                c=>Proof(c,credential:PasswordVault.Encode(RandomNumberGenerator.GetBytes(32))),
                c=>Proof(c,crossOrigin:true),c=>Proof(c,type:"webauthn.create"),c=>Proof(PasswordVault.Encode(RandomNumberGenerator.GetBytes(32)))})
            {
                var challenge=Ch(Challenge("recover"));
                Check(Error(Call(ExecuteMessage(auth,"recover",challenge,Reset(challenge,makeProof(challenge))))),
                    "Invalid passkey assertion allowed recovery");
                Unchanged(beforeReset);
            }
            string wrong=Ch(Challenge("recover"));
            var wrongRequest=ExecuteMessage(auth,"recover",wrong,Reset(wrong,Proof(wrong)));
            Check(Error(Call(wrongRequest,"other-connection"))&&Error(Call(wrongRequest)),"Wrong session or replay accepted");
            Unchanged(beforeReset);
            string noSave=Ch(Challenge("recover"));
            using(var locked=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read))
            {
                Check(Error(Call(ExecuteMessage(auth,"recover",noSave,Reset(noSave,Proof(noSave))))),
                    "Recovery reported success even though primary was locked");
            }
            Unchanged(beforeReset);
            // Fresh proof and no consent to store a copy changes only the verifier.
            var recoveryChallenge=Challenge("recover");
            Check(S(recoveryChallenge,"credentialId")==id,"Challenge lacks pinned credential");
            var recover=Ch(recoveryChallenge);
            var recoverRequest=ExecuteMessage(auth,"recover",recover,Reset(recover,Proof(recover)));
            Check(Success(Call(recoverRequest))&&Error(Call(recoverRequest))&&commits==2&&Store.Verify(settings,Replacement)
                &&!Store.Verify(settings,Original)&&Status().GetProperty("enrolled").GetBoolean()&&!Status().GetProperty("available").GetBoolean(),
                "Approved phone reset failed, replayed, or opted in to storage without consent");
            var wakeAfterReset=handler.ReadWakeLocalPin(settings);
            Check(wakePin is not null&&wakeAfterReset is not null&&wakeAfterReset.PublicPinDigest==wakePin.PublicPinDigest&&wakeAfterReset.PrivateStateDigest!=wakePin.PrivateStateDigest,
                "Local password/vault replacement did not invalidate outstanding wake pin state");

            // Ensure exact old non-password settings and historical backup policies survive.
            foreach(var pair in copies.Select(File.ReadAllBytes).Zip(original))
            {
                var persisted=JsonSerializer.Deserialize<Settings>(pair.First)!;
                Check(Store.Verify(persisted,Replacement)&&!Store.Verify(persisted,Original)&&
                    JsonNode.DeepEquals(WithoutPassword(pair.First),WithoutPassword(pair.Second)),
                    "Recovered verifier missing in backup or unrelated fields changed");
            }
            Check(File.ReadAllBytes(path).SequenceEqual(File.ReadAllBytes(Store.MirrorPath(path))),"Primary and mirror differ");
            File.WriteAllText(path,"{invalid");
            settings=Store.LoadFrom(path,out var repaired);
            Check(repaired&&Store.Verify(settings,Replacement)&&handler.Enrolled(settings),"Mirror reload lost verified password or passkey");
            // A new endpoint instance (normal restart) can validate the pinned key.
            handler=new PasswordVault();
            string change=Ch(Challenge("change"));
            var copy=Seal(vault,Encoding.UTF8.GetBytes(Replacement),CopyAad());
            Check(Success(Call(ExecuteMessage(auth,"change",change,Reset(change,Proof(change),copy.iv,copy.data))))&&
                Status().GetProperty("available").GetBoolean(),"Explicit encrypted copy was not retained");
            string reveal=Ch(Challenge("reveal"));
            var revealRequest=ExecuteMessage(auth,"reveal",reveal,new{assertion=Proof(reveal)});
            var reply=Call(revealRequest);
            Check(Success(reply)&&Error(Call(revealRequest)),"Reveal failed or was replayable");
            using(var result=JsonDocument.Parse(Open(auth,S(reply,"iv")!,S(reply,"data")!,Aad("reveal",reveal,"response"))))
            {
                var clear=Open(vault,S(result.RootElement,"copyIv")!,S(result.RootElement,"copyData")!,CopyAad());
                Check(Encoding.UTF8.GetString(clear)==Replacement,"Encrypted password copy mismatched");
                CryptographicOperations.ZeroMemory(clear);
            }
            string disable=Ch(Challenge("disable"));
            Check(Success(Call(ExecuteMessage(auth,"disable",disable,new{assertion=Proof(disable)})))&&
                !handler.Enrolled(settings)&&settings.PasswordVaultState==""&&Store.Verify(settings,Replacement),
                "Disable failed or changed password");
            Check(copies.All(p=>JsonSerializer.Deserialize<Settings>(File.ReadAllBytes(p))!.PasswordVaultState==""),
                "Opt-out retained passkey in backup");
            CryptographicOperations.ZeroMemory(auth);CryptographicOperations.ZeroMemory(vault);
            Console.WriteLine("PASS: local owner approval and passkey recovery; legacy rejection, UV/origin/RP/key/challenge checks, replay, backup preservation, mirror repair, optional copy and revoke");
        }
        finally{Directory.Delete(recoveryDir,true);}
    }
}
