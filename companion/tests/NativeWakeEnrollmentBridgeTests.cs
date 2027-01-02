using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using YtmCompanion;
using static YtmCompanion.NativeWakeDeviceKeyStore;
using static YtmCompanion.NativeWakeEnrollmentBridge;

internal static class NativeWakeEnrollmentBridgeTests
{
    private static string Hex(byte[] b)=>Convert.ToHexString(b).ToLowerInvariant();
    private static string Id()=>Hex(RandomNumberGenerator.GetBytes(16));
    private static string Point(ECDsa e){var p=e.ExportParameters(false);return "04"+Hex(p.Q.X!)+Hex(p.Q.Y!);}
    private static byte[] Wire(params object[] values)=>JsonSerializer.SerializeToUtf8Bytes(values,new JsonSerializerOptions{Encoder=JavaScriptEncoder.UnsafeRelaxedJsonEscaping});
    private static string Signature(ECDsa e,byte[] body)=>Hex(e.SignData(body,HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation));
    private static void Require(bool b,string why){if(!b)throw new Exception(why);}
    private sealed class Broker : ITrustedBroker
    {
        public VerifiedGrant? Readback;
        public bool Current=true,FailFinish=false;
        public Action? AfterFinish;
        public int Checks,Challenges,Finishes,Reads;
        public long Now;
        public Task<bool> VerifyCurrentIssuanceAsync(Envelope e,CancellationToken ct){Checks++;return Task.FromResult(Current);}
        public Task<Challenge?> ChallengeAsync(Envelope e,CancellationToken ct){Challenges++;return Task.FromResult<Challenge?>(new(Id(),Now+1000));}
        public Task<bool> FinishAsync(Envelope e,Challenge c,string proof,CancellationToken ct){Finishes++;AfterFinish?.Invoke();if(FailFinish)throw new IOException("Lost response");return Task.FromResult(true);}
        public Task<VerifiedGrant?> ReadVerifiedGrantAsync(string grantId,CancellationToken ct){Reads++;return Task.FromResult(Readback);}
    }
    internal static async Task Run()
    {
        using var issuer=ECDsa.Create(ECCurve.NamedCurves.nistP256);using var brokerKey=ECDsa.Create(ECCurve.NamedCurves.nistP256);using var device=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var c=new Context(new string('a',64),Id(),Id(),Id(),"https://fictional-broker.example",Point(issuer),Point(brokerKey));
        long at=1000000;
        var p=new PriorPin(c,Point(device),2,4,new string('b',64),at+60000);
        Envelope Issue()
        {
            string ticket=Id();
            var a=new Approval(c.Scope,c.Instance,"native",p.DevicePublicKey,c.BrokerPublicKey,p.Generation+1,Id(),ticket,at,at+5000,at+30000);
            byte[] body=Wire("YTM_WAKE_ENROLL_P256_V2","owner-approval",a.Scope,a.Instance,a.Role,a.DevicePublicKey,a.BrokerPublicKey,a.Generation,a.GrantId,a.ApprovalId,a.IssuedAt,a.ExpiresAt,a.GrantExpiresAt);
            var e=new Envelope(c.OwnerScope,c.BrokerOrigin,c.IssuerPublicKey,ticket,new string('A',43),at+5000,a,Signature(issuer,body),"");
            return e with{Signature=Signature(issuer,Wire("YTM_WAKE_ISSUER_ENVELOPE_P256_V1",e.OwnerScope,e.BrokerOrigin,e.IssuerPublicKey,e.TicketNonce,e.TicketChallenge,e.TicketExpiresAt,Encoding.UTF8.GetString(body),e.ApprovalSignature))};
        }
        var b=new Broker{Now=at};bool socket=true,owner=true;int installs=0,signs=0;
        var bridge=new NativeWakeEnrollmentBridge(_=>Task.FromResult<PriorPin?>(p),b,()=>at);
        VerifiedGrant Readback(Envelope e)
        {
            var a=e.Approval;
            return new(new WakeReconnectProof.Enrollment(a.Scope,a.Instance,a.Role,a.GrantId,a.Generation,a.IssuedAt,a.GrantExpiresAt,a.BrokerPublicKey),p.ConsentGeneration,p.QualificationDigest,p.QualificationExpiresAt);
        }
        Task<bool> Receive(Envelope e)=>bridge.ReceiveAsync(e,()=>socket,_=>Task.FromResult(owner),
            (ctx,approval,nonce,expires,ct)=>{signs++;Require(ctx==c,"Changed local context");return Task.FromResult<string?>(new string('a',128));},
            (pin,ct)=>{installs++;Require(pin.Binding==c.Binding&&pin.ConsentGeneration==p.ConsentGeneration,"Wrong local grant binding");return Task.FromResult(true);},CancellationToken.None);
        var ok=Issue();b.Readback=Readback(ok);
        var options=new JsonSerializerOptions{PropertyNamingPolicy=JsonNamingPolicy.CamelCase};
        var raw=JsonSerializer.SerializeToElement(new{type="wake_issuer_envelope",envelope=ok},options);
        Require(NativeWakeTargetFrame.TryParseIssuer(raw,out var parsed)&&parsed==ok,"Exact native issuer frame rejected");
        using(var duplicate=JsonDocument.Parse(raw.GetRawText().Replace("\"type\":\"wake_issuer_envelope\"","\"type\":\"wake_issuer_envelope\",\"type\":\"wake_issuer_envelope\"")))
            Require(!NativeWakeTargetFrame.TryParseIssuer(duplicate.RootElement,out _),"Duplicate issuer frame accepted");
        Require(!NativeWakeTargetFrame.TryParseIssuer(JsonSerializer.SerializeToElement(new{type="wake_issuer_envelope",envelope=ok,brokerUrl="https://wrong.example"},options),out _),"Network-selected broker accepted");
        Require(!await Receive(ok with{Signature=new string('0',128)})&&b.Challenges==0,"Bad issuer signature reached broker");
        Require(await Receive(ok)&&installs==1&&signs==1&&b.Checks==2&&b.Challenges==1&&b.Finishes==1&&b.Reads==1,"Native authenticated bridge roundtrip failed");
        Require(!await Receive(ok)&&b.Challenges==1,"Duplicate ticket retried");
        var ambiguous=Issue();b.Readback=Readback(ambiguous);b.FailFinish=true;
        Require(!await Receive(ambiguous)&&installs==1&&b.Finishes==2,"Lost response authorized installation");
        b.FailFinish=false;
        Require(!await Receive(ambiguous)&&b.Finishes==2,"Lost response retried ticket");
        var badRead=Issue();b.Readback=Readback(badRead) with{ConsentGeneration=p.ConsentGeneration+1};
        Require(!await Receive(badRead)&&installs==1,"Wrong consent readback authorized installation");
        var changed=Issue();b.Readback=Readback(changed);b.AfterFinish=()=>socket=false;
        Require(!await Receive(changed)&&installs==1,"Replacement session authorized installation");
        socket=true;b.AfterFinish=()=>owner=false;
        var revoked=Issue();b.Readback=Readback(revoked);
        Require(!await Receive(revoked)&&installs==1,"Local owner revocation authorized installation");
    }
}
