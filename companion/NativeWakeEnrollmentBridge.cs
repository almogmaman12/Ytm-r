// Ordinary authenticated native session => qualified independent broker
// enrollment => independently read-back grant => durable local consent.
// No production transport is configured by default; no socket handoff, sleep
// switch, raw room credential, local binding digest or password data goes out.
using static YtmCompanion.NativeWakeDeviceKeyStore;

namespace YtmCompanion;

internal sealed class NativeWakeEnrollmentBridge
{
    internal sealed record PriorPin(Context Context,string DevicePublicKey,long Generation,long ConsentGeneration,string QualificationDigest,long QualificationExpiresAt);
    internal sealed record Challenge(string Nonce,long ExpiresAt);
    internal sealed record VerifiedGrant(WakeReconnectProof.Enrollment Enrollment,long ConsentGeneration,string QualificationDigest,long QualificationExpiresAt);
    // An implementation must use only independently qualified pinned origin
    // and credentials from its private constructor; no network frame may set
    // its URL or authentication. Current issuance and final readback are
    // independent evidence, not the finish response or an echo of input.
    internal interface ITrustedBroker
    {
        Task<bool> VerifyCurrentIssuanceAsync(Envelope envelope,CancellationToken ct);
        Task<Challenge?> ChallengeAsync(Envelope envelope,CancellationToken ct);
        Task<bool> FinishAsync(Envelope envelope,Challenge challenge,string deviceProof,CancellationToken ct);
        Task<VerifiedGrant?> ReadVerifiedGrantAsync(string grantId,CancellationToken ct);
    }
    private readonly Func<CancellationToken,Task<PriorPin?>> readPriorPin;
    private readonly ITrustedBroker broker;
    private readonly Func<long> clock;
    private readonly Dictionary<string,long> attempted=new();
    private int busy;
    private long clockHigh=-1;
    internal NativeWakeEnrollmentBridge(Func<CancellationToken,Task<PriorPin?>> readPriorPin,ITrustedBroker broker,Func<long>? clock=null)
    {
        this.readPriorPin=readPriorPin??throw new ArgumentNullException(nameof(readPriorPin));
        this.broker=broker??throw new ArgumentNullException(nameof(broker));
        this.clock=clock??(()=>DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
    }
    private static bool Hex(string? value,int n)=>value is not null&&value.Length==n&&value.All(c=>c is >= '0' and <= '9' or >= 'a' and <= 'f');
    internal async Task<bool> ReceiveAsync(Envelope e,Func<bool> current,Func<CancellationToken,Task<bool>> currentLocalPin,
        Func<Context,Envelope,string,long,CancellationToken,Task<string?>> sign,
        Func<NativeWakeEnrollmentStore.Pin,CancellationToken,Task<bool>> install,CancellationToken ct)
    {
        if(Interlocked.CompareExchange(ref busy,1,0)!=0)return false;
        try
        {
            if(e is null||e.Approval is null)return false;
            var a=e.Approval;long high=-1,now=0;
            bool Live()
            {
                now=clock();if(now<high||now<clockHigh||now<0||now>9007199254740991L)return false;high=clockHigh=now;
                return !ct.IsCancellationRequested&&current()&&now>=a.IssuedAt&&now<e.TicketExpiresAt&&e.TicketExpiresAt-now<=60000;
            }
            if(!Live())return false;
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(TimeSpan.FromMilliseconds(e.TicketExpiresAt-now));
            var cancellation=deadline.Token;
            bool Ready()=>!cancellation.IsCancellationRequested&&Live();
            var prior=await readPriorPin(cancellation).WaitAsync(cancellation);
            if(prior is null||prior.Context is null||!Ready()||prior.Generation<0||prior.Generation>=9007199254740991L||
               a.Generation!=prior.Generation+1||prior.ConsentGeneration<=0||prior.ConsentGeneration>9007199254740991L||
               !Hex(prior.QualificationDigest,64)||prior.QualificationExpiresAt<a.GrantExpiresAt||
               a.ApprovalId!=e.TicketNonce||!VerifyIssuerEnvelope(e,prior.Context,prior.DevicePublicKey,now)||!Ready())return false;
            // Never repeat a ticket after a broker request or ambiguous result.
            // The trusted broker must separately enforce durable one-use and
            // reject previously consumed issuances across process restarts.
            foreach(var id in attempted.Where(x=>x.Value<=now).Select(x=>x.Key).ToArray())attempted.Remove(id);
            if(attempted.Count>=128||!attempted.TryAdd(e.TicketNonce,e.TicketExpiresAt))return false;
            if(!await currentLocalPin(cancellation).WaitAsync(cancellation)||!Ready())return false;
            if(!await broker.VerifyCurrentIssuanceAsync(e,cancellation).WaitAsync(cancellation)||!Ready())return false;
            var c=await broker.ChallengeAsync(e,cancellation).WaitAsync(cancellation);
            if(c is null||!Ready()||!Hex(c.Nonce,32)||c.ExpiresAt<=now||c.ExpiresAt-now>30000||c.ExpiresAt>e.TicketExpiresAt)return false;
            var proof=await sign(prior.Context,e,c.Nonce,c.ExpiresAt,cancellation).WaitAsync(cancellation);
            if(!Hex(proof,128)||!Ready()||now>=c.ExpiresAt)return false;
            if(!await currentLocalPin(cancellation).WaitAsync(cancellation)||!Ready()||now>=c.ExpiresAt)return false;
            if(!await broker.FinishAsync(e,c,proof!,cancellation).WaitAsync(cancellation)||!Ready())return false;
            // The independently retained floor must confirm the *exact*
            // issued grant and still-current consent before installation.
            var saved=await broker.ReadVerifiedGrantAsync(a.GrantId,cancellation).WaitAsync(cancellation);
            var expected=new WakeReconnectProof.Enrollment(a.Scope,a.Instance,a.Role,a.GrantId,a.Generation,a.IssuedAt,a.GrantExpiresAt,a.BrokerPublicKey);
            if(saved is null||!Ready()||saved.Enrollment!=expected||
               saved.ConsentGeneration!=prior.ConsentGeneration||saved.QualificationDigest!=prior.QualificationDigest||
               saved.QualificationExpiresAt!=prior.QualificationExpiresAt)return false;
            if(!await broker.VerifyCurrentIssuanceAsync(e,cancellation).WaitAsync(cancellation)||!Ready())return false;
            if(!await currentLocalPin(cancellation).WaitAsync(cancellation)||!Ready())return false;
            // The credential-binding digest is local-only and never included
            // in the broker readback or envelope. Construct the pin here.
            var local=new NativeWakeEnrollmentStore.Pin(prior.Context.Binding,expected,saved.QualificationDigest,saved.QualificationExpiresAt,saved.ConsentGeneration);
            return await install(local,cancellation).WaitAsync(cancellation)&&Ready();
        }
        catch{return false;}
        finally{Volatile.Write(ref busy,0);}
    }
}
