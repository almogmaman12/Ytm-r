// Executes real CurrentUser Windows CNG + DPAPI on disposable unique names.
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using YtmCompanion;
using static YtmCompanion.NativeWakeDeviceKeyStore;

internal static class NativeWakeDeviceKeyTests
{
    static readonly CngProvider Provider=CngProvider.MicrosoftSoftwareKeyStorageProvider;
    static readonly JsonSerializerOptions WireOptions=new(){Encoder=JavaScriptEncoder.UnsafeRelaxedJsonEscaping};
    static string Hex(byte[] b)=>Convert.ToHexString(b).ToLowerInvariant();
    static string Id()=>Hex(RandomNumberGenerator.GetBytes(16));
    static string Point(ECDsa e){var p=e.ExportParameters(false);return "04"+Hex(p.Q.X!)+Hex(p.Q.Y!);}
    static byte[] Wire(params object[] values)=>JsonSerializer.SerializeToUtf8Bytes(values,WireOptions);
    static string Sign(ECDsa e,byte[] body)=>Hex(e.SignData(body,HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation));
    static void Require(bool value,string why){if(!value)throw new Exception(why);}
    static bool Verify(string publicKey,string? signature,byte[] body)
    {
        if(signature is null)return false;var raw=Convert.FromHexString(publicKey);
        using var e=ECDsa.Create(new ECParameters{Curve=ECCurve.NamedCurves.nistP256,Q=new ECPoint{X=raw[1..33],Y=raw[33..65]}});
        return e.VerifyData(body,Convert.FromHexString(signature),HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }
    static void CleanupKey(Context c)
    {
        string name=NativeWakeDeviceKeyStore.KeyName(c);
        if(CngKey.Exists(name,Provider,CngKeyOpenOptions.Silent)){using var key=CngKey.Open(name,Provider,CngKeyOpenOptions.Silent);key.Delete();}
    }
    public static async Task Run()
    {
        string root=Path.Combine(Path.GetTempPath(),"ytmr-native-device-key-test-"+Guid.NewGuid().ToString("N"));
        using var issuer=ECDsa.Create(ECCurve.NamedCurves.nistP256);using var broker=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var c=new Context(Hex(RandomNumberGenerator.GetBytes(32)),Id(),Id(),Id(),"https://fictional-broker.example",Point(issuer),Point(broker));
        var race=c with{Binding=Hex(RandomNumberGenerator.GetBytes(32)),Instance=Id()};
        string main=Path.Combine(root,"main"),raceDir=Path.Combine(root,"race");
        try
        {
            long at=1000000;bool allowed=true;string deniedPhase="";int calls=0;
            Task<bool> Authority(AuthorityCheck q,CancellationToken ct){Interlocked.Increment(ref calls);return Task.FromResult(allowed&&!ct.IsCancellationRequested&&q.Phase!=deniedPhase);}
            var off=new NativeWakeDeviceKeyStore(false,Authority,()=>at,main);
            Require(await off.PrepareAsync(c,CancellationToken.None) is null&&!await off.RevokeAsync(CancellationToken.None)&&calls==0&&!Directory.Exists(main),"Disabled native key store touched authority/disk");
            var one=new NativeWakeDeviceKeyStore(true,Authority,()=>at,main);
            using(var monitor=new NativeMonitor(()=>new object(),()=>new object(),(_,_,_)=>Task.FromResult((true,"")),wakeDeviceKey:one,readWakeLocalPin:_=>throw new Exception("Unstarted monitor read local pin")))
            {
                Require(await monitor.TryPrepareWakeDeviceKeyAsync(c,CancellationToken.None) is null&&calls==0&&!Directory.Exists(main),"Unstarted native monitor admitted key preparation");
                Require(await monitor.TrySignWakeTargetPinAsync(c,null!,null!,CancellationToken.None) is null&&calls==0&&!Directory.Exists(main),"Unstarted native monitor admitted target proof");
            }
            allowed=false;Require(await one.PrepareAsync(c,CancellationToken.None) is null&&!Directory.Exists(main),"Denied native preparation touched disk");allowed=true;
            deniedPhase="prepare_new";Require(await one.PrepareAsync(c,CancellationToken.None) is null&&!Directory.Exists(main),"Unverified independent identity floor permitted key creation");deniedPhase="";
            string? point=await one.PrepareAsync(c,CancellationToken.None);Require(point is not null,"Native CNG possession key preparation failed");
            var two=new NativeWakeDeviceKeyStore(true,Authority,()=>at,main);
            Require(await two.PrepareAsync(c,CancellationToken.None)==point,"Native CNG durable identity readback failed");
            Require(await one.PrepareAsync(c with{Binding=new string('b',64)},CancellationToken.None) is null,"Different credential binding replaced native key");
            deniedPhase="prepare_existing";Require(await two.PrepareAsync(c,CancellationToken.None) is null,"Existing identity floor denied but returned key");deniedPhase="";
            using(var key=CngKey.Open(NativeWakeDeviceKeyStore.KeyName(c),Provider,CngKeyOpenOptions.Silent))
            {
                Require(!key.IsMachineKey&&!key.IsEphemeral&&key.ExportPolicy==CngExportPolicies.None&&key.KeyUsage==CngKeyUsages.Signing,"Native key export policy invalid");
                bool refused=false;try{var raw=key.Export(CngKeyBlobFormat.Pkcs8PrivateBlob);CryptographicOperations.ZeroMemory(raw);}catch(CryptographicException){refused=true;}
                Require(refused,"Native persisted possession key was exportable");
            }
            var a=new Approval(c.Scope,c.Instance,"native",point!,c.BrokerPublicKey,1,Id(),Id(),999000,1040000,1200000);
            object[] fields={a.Scope,a.Instance,a.Role,a.DevicePublicKey,a.BrokerPublicKey,a.Generation,a.GrantId,a.ApprovalId,a.IssuedAt,a.ExpiresAt,a.GrantExpiresAt};
            var approvalPayload=Wire(new object[]{"YTM_WAKE_ENROLL_P256_V2","owner-approval"}.Concat(fields).ToArray());
            var envelope=new Envelope(c.OwnerScope,c.BrokerOrigin,c.IssuerPublicKey,Id(),new string('A',43),1020000,a,Sign(issuer,approvalPayload),"");
            envelope=envelope with{Signature=Sign(issuer,Wire("YTM_WAKE_ISSUER_ENVELOPE_P256_V1",envelope.OwnerScope,envelope.BrokerOrigin,envelope.IssuerPublicKey,envelope.TicketNonce,envelope.TicketChallenge,envelope.TicketExpiresAt,Encoding.UTF8.GetString(approvalPayload),envelope.ApprovalSignature))};
            string challenge=Id();long expires=1010000;
            Require(await one.SignEnrollmentAsync(c,envelope with{Signature=new string('0',128)},challenge,expires,CancellationToken.None) is null,"Invalid issuer signature accepted");
            var sig=await one.SignEnrollmentAsync(c,envelope,challenge,expires,CancellationToken.None);
            Require(Verify(point!,sig,Wire(new object[]{"YTM_WAKE_ENROLL_P256_V2","device-possession"}.Concat(fields).Concat(new object[]{challenge,expires}).ToArray())),"Native exact enrollment signature wire mismatch");
            Require(await two.SignEnrollmentAsync(c,envelope,challenge,expires,CancellationToken.None) is null,"Enrollment challenge replay accepted");
            var g=new Grant(c.Scope,c.Instance,"native",a.GrantId,a.Generation,a.IssuedAt,a.GrantExpiresAt,c.BrokerPublicKey,point!,c.BrokerOrigin,c.IssuerPublicKey);
            string attach=Id();Require(await one.SignAttachmentAsync(c,g with{Role="agent"},attach,expires,CancellationToken.None) is null,"Native cross-role socket proof");
            sig=await two.SignAttachmentAsync(c,g,attach,expires,CancellationToken.None);
            Require(Verify(point!,sig,Wire("YTM_WAKE_SOCKET_P256_LOCAL_V1",g.Scope,g.Instance,g.Role,g.GrantId,g.Generation,attach,expires)),"Native attach signature wire mismatch");
            var ticket=new SocketChallenge(Id(),expires,new string('c',64));
            var protocols=await two.BuildAttachmentProtocolsAsync(c,g,ticket,CancellationToken.None);
            Require(protocols is not null&&protocols.Length==2&&protocols[0]=="ytmr-wake-p256-v1"&&protocols[1].StartsWith("ytmr-wake-proof-v1.",StringComparison.Ordinal),"Native exact attach protocol offer missing");
            var encoded=protocols![1]["ytmr-wake-proof-v1.".Length..].Replace('-','+').Replace('_','/');
            encoded=encoded.PadRight((encoded.Length+3)/4*4,'=');
            using(var doc=JsonDocument.Parse(Convert.FromBase64String(encoded)))
            {
                var v=doc.RootElement;Require(v.EnumerateObject().Select(x=>x.Name).SequenceEqual(new[]{"challenge","expiresAt","ticket","proof"})&&
                    v.GetProperty("challenge").GetString()==ticket.Challenge&&v.GetProperty("expiresAt").GetInt64()==ticket.ExpiresAt&&v.GetProperty("ticket").GetString()==ticket.Ticket&&
                    Verify(point!,v.GetProperty("proof").GetString(),Wire("YTM_WAKE_SOCKET_P256_LOCAL_V1",g.Scope,g.Instance,g.Role,g.GrantId,g.Generation,ticket.Challenge,ticket.ExpiresAt)),"Native exact attach offer proof mismatch");
            }
            Require(await two.BuildAttachmentProtocolsAsync(c,g,ticket,CancellationToken.None) is null,"Native attach protocol challenge replay accepted");
            using var nonceFloor=ECDsa.Create(ECCurve.NamedCurves.nistP256);
            var targetA=new NativeWakeDeviceKeyStore(true,Authority,()=>at,main,Point(nonceFloor));
            var targetB=new NativeWakeDeviceKeyStore(true,Authority,()=>at,main,Point(nonceFloor));
            string H()=>Hex(RandomNumberGenerator.GetBytes(32));
            var target=new TargetPinChallenge(H(),c.Scope,c.Instance,"native",c.OwnerScope,Id(),Id(),H(),3,H(),H(),"https://native.fixture.invalid",c.BrokerOrigin,point!,c.BrokerPublicKey,c.IssuerPublicKey,2,1,H(),Id(),at,at+3500);
            byte[] TargetBody(TargetPinChallenge q)=>Wire("YTM_WAKE_TARGET_PIN_POSSESSION_P256_V1",q.RoomScope,q.Scope,q.Instance,q.Role,q.OwnerScope,q.OwnerSessionId,q.TargetSessionId,q.BindingDigest,q.HeadSequence,q.HeadDigest,q.OwnerPinDigest,q.ClientOrigin,q.BrokerOrigin,q.DevicePublicKey,q.BrokerPublicKey,q.IssuerPublicKey,q.ConsentGeneration,q.Generation,q.QualificationDigest,q.Nonce,q.IssuedAt,q.ExpiresAt);
            TargetPinReservation Reserve(TargetPinChallenge q)
            {
                var r=new TargetPinReservation(Hex(SHA256.HashData(TargetBody(q))),q.Nonce,"reserved",null,at,q.ExpiresAt,"");
                return r with{Signature=Sign(nonceFloor,Wire("YTM_WAKE_TARGET_PIN_NONCE_FLOOR_V1",r.ChallengeDigest,r.Nonce,r.Phase,r.PreviousReceiptDigest!,r.ObservedAt,r.ExpiresAt))};
            }
            var reservation=Reserve(target);bool localPin=true;
            var frameOptions=new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase};
            var targetFrame=JsonSerializer.SerializeToElement(new{type="wake_target_proof_challenge",challenge=target,reservation},frameOptions);
            Require(NativeWakeTargetFrame.TryParse(targetFrame,out var parsedChallenge,out var parsedReservation)&&parsedChallenge==target&&parsedReservation==reservation,"Actual native wake target frame parser mismatch");
            using(var duplicate=JsonDocument.Parse(targetFrame.GetRawText().Replace("\"type\":\"wake_target_proof_challenge\"", "\"type\":\"wake_target_proof_challenge\",\"type\":\"wake_target_proof_challenge\"")))
                Require(!NativeWakeTargetFrame.TryParse(duplicate.RootElement,out _,out _),"Native inbound accepted duplicate field");

            Require(!NativeWakeTargetFrame.TryParse(JsonSerializer.SerializeToElement(new{type="wake_target_proof_challenge",challenge=target with{Role="agent"},reservation},frameOptions),out _,out _)&&
                !NativeWakeTargetFrame.TryParse(JsonSerializer.SerializeToElement(new{type="wake_target_proof_challenge",challenge=target,reservation,privateKey="fictional"},frameOptions),out _,out _),"Native inbound accepted cross-role or extra field");
            var wrongExpiry=target with{ExpiresAt=target.IssuedAt+4001};
            Require(!NativeWakeTargetFrame.TryParse(JsonSerializer.SerializeToElement(new{type="wake_target_proof_challenge",challenge=wrongExpiry,reservation=reservation with{ExpiresAt=wrongExpiry.ExpiresAt}},frameOptions),out _,out _),"Native inbound accepted oversized time window");
            Task<bool> LocalPin(string digest,string origin,CancellationToken ct)=>Task.FromResult(localPin&&digest==target.OwnerPinDigest&&origin==target.ClientOrigin&&!ct.IsCancellationRequested);
            Require(await targetA.SignTargetPinAsync(c,target,reservation with{Signature=new string('0',128)},()=>true,LocalPin,CancellationToken.None) is null,"Bad target reservation accepted");
            localPin=false;Require(await targetA.SignTargetPinAsync(c,target,reservation,()=>true,LocalPin,CancellationToken.None) is null,"Changed local owner pin accepted");localPin=true;
            var proofs=await Task.WhenAll(targetA.SignTargetPinAsync(c,target,reservation,()=>true,LocalPin,CancellationToken.None),targetB.SignTargetPinAsync(c,target,reservation,()=>true,LocalPin,CancellationToken.None));
            Require(proofs.Count(x=>x is not null)==1&&Verify(point!,proofs.First(x=>x is not null),TargetBody(target)),"Third-purpose CNG signature was not exact or durable one-use");
            Require(!Verify(point!,proofs.First(x=>x is not null),Wire("YTM_WAKE_SOCKET_P256_LOCAL_V1",target.Scope,target.Instance,target.Role,target.Nonce,target.ExpiresAt)),"Third-purpose signature crossed socket domain");
            var lostTarget=target with{Nonce=Id()};var lostTargetReceipt=Reserve(lostTarget);
            deniedPhase="signed_target-pin";
            Require(await targetA.SignTargetPinAsync(c,lostTarget,lostTargetReceipt,()=>true,LocalPin,CancellationToken.None) is null,"Target postclaim authority loss accepted");deniedPhase="";
            var targetReopen=new NativeWakeDeviceKeyStore(true,Authority,()=>at,main,Point(nonceFloor));
            Require(await targetReopen.SignTargetPinAsync(c,target,reservation,()=>true,LocalPin,CancellationToken.None) is null&&
                await targetReopen.SignTargetPinAsync(c,lostTarget,lostTargetReceipt,()=>true,LocalPin,CancellationToken.None) is null,"Native third-purpose nonce was replayable after reopen");
            string lost=Id();deniedPhase="signed_attach";Require(await one.SignAttachmentAsync(c,g,lost,expires,CancellationToken.None) is null,"Postclaim authority denial ignored");deniedPhase="";
            var reopened=new NativeWakeDeviceKeyStore(true,Authority,()=>at,main);
            Require(await reopened.PrepareAsync(c,CancellationToken.None)==point&&await reopened.SignAttachmentAsync(c,g,attach,expires,CancellationToken.None) is null&&
                await reopened.SignAttachmentAsync(c,g,lost,expires,CancellationToken.None) is null,"Native persisted key/replay floor not retained");
            at--;Require(await reopened.SignAttachmentAsync(c,g,Id(),expires,CancellationToken.None) is null,"Native key rollback accepted");at++;
            Require(await reopened.RevokeAsync(CancellationToken.None)&&await reopened.PrepareAsync(c,CancellationToken.None) is null&&
                await reopened.SignAttachmentAsync(c,g,Id(),expires,CancellationToken.None) is null,"Native key revoke ineffective");
            File.Delete(Path.Combine(main,"wake-device-key.v1.dpapi"));
            Require(await reopened.PrepareAsync(c,CancellationToken.None) is null&&!File.Exists(Path.Combine(main,"wake-device-key.v1.dpapi")),"Missing initialized native key metadata silently recreated");
            // First preparation awaits authority while a separate instance
            // commits a durable pre-initialization revoke tombstone.
            var entered=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            var resume=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            async Task<bool> Racing(AuthorityCheck q,CancellationToken ct){if(q.Phase=="prepare_new"){entered.TrySetResult(true);await resume.Task.WaitAsync(ct);}return true;}
            var racing=new NativeWakeDeviceKeyStore(true,Racing,()=>at,raceDir);var other=new NativeWakeDeviceKeyStore(true,Authority,()=>at,raceDir);
            var pending=racing.PrepareAsync(race,CancellationToken.None);await entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
            bool revoked=await other.RevokeAsync(CancellationToken.None);resume.TrySetResult(true);
            Require(revoked&&await pending.WaitAsync(TimeSpan.FromSeconds(5)) is null&&await other.PrepareAsync(race,CancellationToken.None) is null&&await other.RevokeAsync(CancellationToken.None)&&
                !CngKey.Exists(NativeWakeDeviceKeyStore.KeyName(race),Provider,CngKeyOpenOptions.Silent),"Native prepare raced committed pre-init revoke");
        }
        finally{CleanupKey(c);CleanupKey(race);if(Directory.Exists(root))Directory.Delete(root,true);}
    }
}
