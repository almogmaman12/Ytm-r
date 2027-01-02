using System.Net.WebSockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace YtmCompanion;

// A narrow authenticated connection. Controls require explicit local opt-in and a fixed action allowlist.
// Owner chooses a trusted HTTPS relay in local settings.
internal sealed record NativeCredentials(string Token, string PcCode, string RelayUrl)
{
    public static string NormalizeRelay(string? raw)
    {
        if (!Uri.TryCreate(raw?.Trim(),UriKind.Absolute,out var uri) || uri.Scheme != Uri.UriSchemeHttps ||
            string.IsNullOrEmpty(uri.Host) || uri.UserInfo.Length != 0 || uri.Query.Length != 0 ||
            uri.Fragment.Length != 0 || uri.AbsolutePath != "/")
            throw new ArgumentException("Enter a trusted HTTPS relay origin, without a path, credentials or query.");
        return uri.GetLeftPart(UriPartial.Authority);
    }
    public Uri SocketUri()
    {
        Validate();
        return new UriBuilder(NormalizeRelay(RelayUrl)) { Scheme = "wss", Path = "/ws",
            Query = "role=native&token=" + Uri.EscapeDataString(Token) }.Uri;
    }
    public void Validate()
    {
        _ = NormalizeRelay(RelayUrl);
        if (Token is null || !Regex.IsMatch(Token, @"\A[A-Za-z0-9_-]{20,200}\z") ||
            PcCode is null || PcCode.Length < 8 || PcCode.Length > 256)
            throw new ArgumentException("Enter the relay token and PC code (at least eight characters).");
    }
    public string Protect()
    {
        Validate();
        return Convert.ToBase64String(ProtectedData.Protect(JsonSerializer.SerializeToUtf8Bytes(this), null, DataProtectionScope.CurrentUser));
    }
    public static NativeCredentials Unprotect(string data)
    {
        var value = JsonSerializer.Deserialize<NativeCredentials>(ProtectedData.Unprotect(Convert.FromBase64String(data), null, DataProtectionScope.CurrentUser))
            ?? throw new InvalidDataException("Invalid native credentials.");
        value.Validate();
        return value;
    }
    public string Proof(string nonce) =>
        Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(PcCode), Encoding.UTF8.GetBytes($"{Token}|native|{nonce}"))).ToLowerInvariant();
}

internal sealed class NativeMonitor : IDisposable
{
    private CancellationTokenSource? stop;
    private Task? worker;
    private readonly object wakeGate=new();
    private readonly NativeWakeWorkFence? wakeWork;
    private ClientWebSocket? wakeSocket;
    private CancellationTokenSource? wakeInnerSession;
    private Task? wakeSender,wakeReceiver;
    private NativeCredentials? wakeConfig;
    private CancellationTokenSource? wakeSession;
    private CancellationTokenSource? signedWakeRetry;
    private long signedWakeExpiresAt;
    private long signedWakeObservedAt;
    private WakeReconnectProof.Enrollment? signedWakeEnrollment;
    private long wakeAttempt;
    private long wakeAuthenticatedAttempt;
    private readonly INativeWakeEnrollmentStore? wakeEnrollment;
    private readonly NativeWakeDeviceKeyStore? wakeDeviceKey;
    private readonly NativeWakeEnrollmentBridge? wakeEnrollmentBridge;
    private readonly Func<CancellationToken,Task<PasswordVault.WakeLocalPin?>>? readWakeLocalPin;
    private readonly Func<NativeWakeDeviceKeyStore.TargetPinChallenge,NativeWakeDeviceKeyStore.TargetPinReservation,CancellationToken,Task<NativeWakeDeviceKeyStore.Context?>>? readQualifiedWakeContext;

    private readonly Func<object> updateSnapshot;
    private readonly Func<object> companionSnapshot;
    private readonly Func<string,JsonElement,CancellationToken,Task<(bool ok,string message)>> updateAction;
    private readonly Func<FileAccessPolicy> filePolicy;
    private readonly Func<JsonElement,string,CancellationToken,Task<object>>? passwordRequest;
    public NativeMonitor(Func<object> snapshot, Func<object> companion, Func<string,JsonElement,CancellationToken,Task<(bool ok,string message)>> action, Func<FileAccessPolicy>? files=null, Func<JsonElement,string,CancellationToken,Task<object>>? passwordRequest=null, INativeWakeEnrollmentStore? wakeEnrollment=null,NativeWakeDeviceKeyStore? wakeDeviceKey=null,Func<CancellationToken,Task<PasswordVault.WakeLocalPin?>>? readWakeLocalPin=null,Func<NativeWakeDeviceKeyStore.TargetPinChallenge,NativeWakeDeviceKeyStore.TargetPinReservation,CancellationToken,Task<NativeWakeDeviceKeyStore.Context?>>? readQualifiedWakeContext=null,NativeWakeEnrollmentBridge? wakeEnrollmentBridge=null)
    { updateSnapshot=snapshot; companionSnapshot=companion; updateAction=action; filePolicy=files??(()=>new FileAccessPolicy(false,false,false)); this.passwordRequest=passwordRequest; this.wakeEnrollment=wakeEnrollment;this.wakeDeviceKey=wakeDeviceKey;this.readWakeLocalPin=readWakeLocalPin;this.readQualifiedWakeContext=readQualifiedWakeContext;this.wakeEnrollmentBridge=wakeEnrollmentBridge; wakeWork=wakeEnrollment is NativeWakeEnrollmentStore&&wakeDeviceKey is not null?new NativeWakeWorkFence():null; }
    private volatile string connectionStatus="Off";
    private int resumeRequested;
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string,TaskCompletionSource<JsonElement>> preferencePending=new();
    private volatile Func<object,CancellationToken,Task>? preferenceSend;
    internal async Task<JsonElement> RequestExtensionSettings(string action,string? key=null,bool? value=null)
    {
        using var work=TrackWakeWork();
        var send=preferenceSend??throw new InvalidOperationException("Connect the companion to its trusted relay first.");
        string request=Guid.NewGuid().ToString("N");
        var completion=new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        if(!preferencePending.TryAdd(request,completion))throw new InvalidOperationException("Duplicate settings request.");
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(action=="check"?40:15));
        try
        {
            await send(new{type="extension_settings",request,action,key,value},timeout.Token);
            return await completion.Task.WaitAsync(timeout.Token);
        }
        finally{preferencePending.TryRemove(request,out _);}
    }
    internal string ConnectionStatus=>connectionStatus;
    internal void SignalResume(){using var work=TrackWakeWork();Interlocked.Exchange(ref resumeRequested,1);}
    internal static bool CanAccelerateRetry(int code)=>code!=4003&&code!=4008;
    // This proof deliberately does not activate standby or suppress any
    // heartbeat. Only the future authenticated independent handoff caller can
    // use it, together with broker, remote participants, local updates and
    // application-work readiness. Unknown file evidence always blocks.
    private sealed class WakeWorkTicket(object fence,NativeCredentials config,CancellationTokenSource session,ClientWebSocket socket,CancellationTokenSource innerSession,long attempt,FileAccessPolicy policy,string favoritesDigest,string watchesDigest)
    {
        // No public serializable fields/properties. This is a private,
        // process-local object capability, never a wire or diagnostic value.
        internal readonly object Fence=fence;
        internal readonly NativeCredentials Config=config;
        internal readonly CancellationTokenSource Session=session,InnerSession=innerSession;
        internal readonly ClientWebSocket Socket=socket;
        internal readonly long Attempt=attempt;
        internal readonly FileAccessPolicy Policy=policy;
        internal readonly string FavoritesDigest=favoritesDigest,WatchesDigest=watchesDigest;
    }
    private IDisposable? TrackWakeWork()=>wakeWork?.Enter();
    internal static bool IsAuthenticatedWakeSocketOpen(ClientWebSocket? socket,CancellationTokenSource? innerSession)
    {
        try{return socket?.State==WebSocketState.Open&&innerSession is not null&&!innerSession.IsCancellationRequested;}
        catch{return false;}
    }
    private bool CurrentWakeWork(WakeWorkTicket proof)
    {
        lock(wakeGate)return wakeEnrollment is NativeWakeEnrollmentStore&&wakeDeviceKey is not null&&!proof.Session.IsCancellationRequested&&
            ReferenceEquals(wakeSession,proof.Session)&&ReferenceEquals(wakeConfig,proof.Config)&&
            ReferenceEquals(wakeSocket,proof.Socket)&&ReferenceEquals(wakeInnerSession,proof.InnerSession)&&
            IsAuthenticatedWakeSocketOpen(proof.Socket,proof.InnerSession)&&wakeSender is {IsCompleted:false}&&wakeReceiver is {IsCompleted:false}&&proof.Attempt>0&&
            wakeAttempt==proof.Attempt&&wakeAuthenticatedAttempt==proof.Attempt&&connectionStatus=="Connected"&&
            Volatile.Read(ref resumeRequested)==0&&preferencePending.IsEmpty&&wakeWork?.IsCurrent(proof.Fence)==true;
    }
    internal object? TryCaptureNativeWakeWork()
    {
        try
        {
            var fence=wakeWork?.Capture();if(fence==null)return null;
            NativeCredentials? config;CancellationTokenSource? session,innerSession;ClientWebSocket? socket;long attempt;
            lock(wakeGate){config=wakeConfig;session=wakeSession;socket=wakeSocket;innerSession=wakeInnerSession;attempt=wakeAttempt;}
            if(config==null||session==null||socket==null||innerSession==null)return null;
            var proof=new WakeWorkTicket(fence,config,session,socket,innerSession,attempt,filePolicy(),"","");
            if(!CurrentWakeWork(proof))return null;
            var favorites=FileFavorites.ForRoom(config).NoWakeWorkDigest(false);
            var watches=FileFavorites.ForRoom(config,true).NoWakeWorkDigest(true);
            if(favorites==null||watches==null)return null;
            proof=new WakeWorkTicket(fence,config,session,socket,innerSession,attempt,proof.Policy,favorites,watches);
            return TryRevalidateNativeWakeWork(proof)?proof:null;
        }
        catch{return null;}
    }
    internal bool TryRevalidateNativeWakeWork(object? candidate)
    {
        if(candidate is not WakeWorkTicket proof||!CurrentWakeWork(proof))return false;
        try
        {
            if(filePolicy()!=proof.Policy)return false;
            if(FileFavorites.ForRoom(proof.Config).NoWakeWorkDigest(false)!=proof.FavoritesDigest||
                FileFavorites.ForRoom(proof.Config,true).NoWakeWorkDigest(true)!=proof.WatchesDigest)return false;
            // Markers prove local callback continuity, not coherent whole
            // profile rollback or owner, broker, update and playback state.
            return filePolicy()==proof.Policy&&CurrentWakeWork(proof);
        }
        catch{return false;}
    }
    private static string WakeLocalBinding(NativeCredentials config)=>Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(
        new[]{"YTM_NATIVE_WAKE_LOCAL_CONFIG_V1",NativeCredentials.NormalizeRelay(config.RelayUrl),config.Token,config.PcCode}))).ToLowerInvariant();
    // Actual local possession preparation/signing seam. Only the exact
    // current ordinary authenticated native relay may use it, and the
    // mandatory store callback must independently verify owner consent and
    // the hosted issuance floor. No background caller or transport is added.
    private async Task<string?> WithCurrentWakeDeviceAsync(NativeWakeDeviceKeyStore.Context context,Func<NativeWakeDeviceKeyStore,Func<bool>,CancellationToken,Task<string?>> action,CancellationToken ct)
    {
        if(wakeDeviceKey is null||context is null||ct.IsCancellationRequested)return null;
        CancellationTokenSource? generation;NativeCredentials? config;long attempt;
        lock(wakeGate)
        {
            generation=wakeSession;config=wakeConfig;attempt=wakeAttempt;
            if(generation is null||config is null||generation.IsCancellationRequested||attempt<=0||wakeAuthenticatedAttempt!=attempt||connectionStatus!="Connected")return null;
        }
        try
        {
            if(context.Binding!=WakeLocalBinding(config))return null;
            using var cancel=CancellationTokenSource.CreateLinkedTokenSource(ct,generation.Token);
            cancel.CancelAfter(TimeSpan.FromSeconds(10));
            bool Current(){lock(wakeGate)return !cancel.IsCancellationRequested&&ReferenceEquals(wakeSession,generation)&&ReferenceEquals(wakeConfig,config)&&
                wakeAttempt==attempt&&wakeAuthenticatedAttempt==attempt&&connectionStatus=="Connected";}
            if(!Current())return null;
            var result=await action(wakeDeviceKey,Current,cancel.Token).WaitAsync(cancel.Token);
            return Current()?result:null;
        }
        catch{return null;}
    }
    internal Task<string?> TryPrepareWakeDeviceKeyAsync(NativeWakeDeviceKeyStore.Context context,CancellationToken ct)=>
        WithCurrentWakeDeviceAsync(context,(store,_,token)=>store.PrepareAsync(context,token),ct);
    internal Task<string?> TrySignWakeDeviceEnrollmentAsync(NativeWakeDeviceKeyStore.Context context,NativeWakeDeviceKeyStore.Envelope envelope,string challenge,long expires,CancellationToken ct)=>
        WithCurrentWakeDeviceAsync(context,(store,_,token)=>store.SignEnrollmentAsync(context,envelope,challenge,expires,token),ct);

    // A private future roundtrip handler. It must be called only with the
    // independently retained challenge/reservation and pinned nonce-floor
    // key. No production message handler or enabled store is constructed.
    internal Task<string?> TrySignWakeTargetPinAsync(NativeWakeDeviceKeyStore.Context context,NativeWakeDeviceKeyStore.TargetPinChallenge challenge,NativeWakeDeviceKeyStore.TargetPinReservation reservation,CancellationToken ct)=>
        WithCurrentWakeDeviceAsync(context,async(store,current,token)=>{
            if(readWakeLocalPin is null||challenge is null||!current())return null;
            var local=await readWakeLocalPin(token).WaitAsync(token);
            if(local is null||!current()||local.PublicPinDigest!=challenge.OwnerPinDigest||local.OwnerOrigin==challenge.ClientOrigin||local.OwnerOrigin==challenge.BrokerOrigin)return null;
            async Task<bool> CheckPin(string digest,string origin,CancellationToken checkToken)
            {
                if(!current()||digest!=local.PublicPinDigest||origin!=challenge.ClientOrigin)return false;
                var latest=await readWakeLocalPin(checkToken).WaitAsync(checkToken);
                return current()&&latest==local;
            }
            return await store.SignTargetPinAsync(context,challenge,reservation,current,CheckPin,token);
        },ct);

    // The future qualified transport may enroll only during this precise
    // ordinary authenticated session and with separately verified current
    // owner/host authority supplied by the real local store. No detach.
    internal async Task<bool> TryInstallWakeEnrollmentAsync(NativeWakeEnrollmentStore.Pin pin,CancellationToken ct)
    {
        if(wakeEnrollment is not NativeWakeEnrollmentStore store||ct.IsCancellationRequested||pin is null)return false;
        CancellationTokenSource? generation;NativeCredentials? config;long attempt;
        lock(wakeGate)
        {
            generation=wakeSession;config=wakeConfig;attempt=wakeAttempt;
            if(generation is null||config is null||generation.IsCancellationRequested||attempt<=0||wakeAuthenticatedAttempt!=attempt||connectionStatus!="Connected")return false;
        }
        try
        {
            if(pin.Binding!=WakeLocalBinding(config))return false;
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct,generation.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));var cancellation=timeout.Token;
            if(!await store.InstallVerifiedAsync(pin,cancellation).WaitAsync(cancellation))return false;
            // A local re-pair or lost session during enrollment cannot
            // authorize standby; the persisted record remains scope-bound and
            // the trusted authority must still validate it on every read.
            lock(wakeGate)return !cancellation.IsCancellationRequested&&ReferenceEquals(wakeSession,generation)&&ReferenceEquals(wakeConfig,config)&&
                wakeAttempt==attempt&&wakeAuthenticatedAttempt==attempt&&connectionStatus=="Connected";
        }catch{return false;}
    }
    // Explicit default-off integration seam for a future independently qualified
    // wake broker. It may accelerate the ordinary authenticated reconnect only.
    // No websocket is created, moved, closed or detached here; no command or
    // relay URL is accepted from a notice.
    internal async Task<bool> TrySignalSignedWakeAsync(WakeReconnectProof.Notice notice,CancellationToken ct)
    {
        var store=wakeEnrollment;
        if(store is null||ct.IsCancellationRequested)return false;
        CancellationTokenSource? generation;
        NativeCredentials? config;long attempt;
        lock(wakeGate)
        {
            generation=wakeSession;config=wakeConfig;attempt=wakeAttempt;
            if(generation is null||config is null||generation.IsCancellationRequested||connectionStatus!="Reconnecting")return false;
        }
        try
        {
            // Binding remains local; neither room credentials nor their digest
            // are ever sent to the independent broker. Re-pair/config edits
            // invalidate the old enrollment even at the same trusted origin.
            string binding=WakeLocalBinding(config);
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct,generation.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));var cancellation=timeout.Token;
            var enrollment=await store.ReadCurrentAsync(binding,cancellation).WaitAsync(cancellation);
            if(enrollment is null)return false;
            long proofAt=-1;
            var ok=await WakeReconnectProof.Accept(notice,enrollment,async request=>
                !cancellation.IsCancellationRequested&&await store.ClaimAsync(binding,request,cancellation).WaitAsync(cancellation),
                ()=>proofAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            if(!ok||cancellation.IsCancellationRequested)return false;
            var current=await store.ReadCurrentAsync(binding,cancellation).WaitAsync(cancellation);
            if(current!=enrollment)return false;
            lock(wakeGate)
            {
                long at=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if(cancellation.IsCancellationRequested||!ReferenceEquals(wakeSession,generation)||!ReferenceEquals(wakeConfig,config)||
                   generation.IsCancellationRequested||wakeAttempt!=attempt||connectionStatus!="Reconnecting"||at<proofAt||at<notice.IssuedAt||at>=notice.ExpiresAt)return false;
                signedWakeRetry=generation;signedWakeExpiresAt=notice.ExpiresAt;signedWakeObservedAt=at;signedWakeEnrollment=enrollment;return true;
            }
        }
        catch{return false;}
    }
    private async Task<bool> ConsumeSignedWakeRetryAsync(CancellationToken ct)
    {
        NativeCredentials? config;WakeReconnectProof.Enrollment? expected;long observed,expires,attempt;
        lock(wakeGate)
        {
            if(wakeSession is null||!ReferenceEquals(signedWakeRetry,wakeSession)||wakeSession.Token!=ct||ct.IsCancellationRequested)return false;
            signedWakeRetry=null;config=wakeConfig;expected=signedWakeEnrollment;signedWakeEnrollment=null;
            observed=signedWakeObservedAt;expires=signedWakeExpiresAt;attempt=wakeAttempt;
        }
        if(config is null||expected is null||wakeEnrollment is null)return false;
        try
        {
            // Do not turn a consumed but now revoked/expired notice into a
            // deferred reconnect. Bound the extra optional proof to 1s.
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);timeout.CancelAfter(TimeSpan.FromSeconds(1));
            long confirmedAt=-1;
            if(!await WakeReconnectProof.Reconfirm(expected,observed,expires,()=>wakeEnrollment.ReadCurrentAsync(WakeLocalBinding(config),timeout.Token).WaitAsync(timeout.Token),()=>confirmedAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()))return false;
            lock(wakeGate)
            {
                long at=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                return !timeout.IsCancellationRequested&&wakeSession?.Token==ct&&ReferenceEquals(wakeConfig,config)&&wakeAttempt==attempt&&connectionStatus=="Reconnecting"&&at>=confirmedAt&&at<expires;
            }
        }
        catch{return false;}
    }

    public void Start(string protectedConfig, bool controlsEnabled)
    {
        Dispose();
        connectionStatus="Off";Interlocked.Exchange(ref resumeRequested,0);
        if (string.IsNullOrEmpty(protectedConfig)) return;
        NativeCredentials config;
        try { config = NativeCredentials.Unprotect(protectedConfig); }
        catch { connectionStatus="Invalid saved credentials";return; } // damaged or other-user credentials fail closed
        var cts = new CancellationTokenSource();
        lock(wakeGate){wakeSession=cts;wakeConfig=config;wakeSocket=null;wakeInnerSession=null;wakeSender=null;wakeReceiver=null;signedWakeRetry=null;signedWakeEnrollment=null;signedWakeExpiresAt=0;wakeAttempt=0;wakeAuthenticatedAttempt=0;}
        stop = cts;connectionStatus="Connecting";
        worker = Task.Run(() => Run(config, controlsEnabled, cts.Token));
    }
    public void Dispose()
    {
        lock(wakeGate){wakeSession=null;wakeConfig=null;wakeSocket=null;wakeInnerSession=null;wakeSender=null;wakeReceiver=null;signedWakeRetry=null;signedWakeEnrollment=null;wakeAuthenticatedAttempt=0;}
        preferenceSend=null;
        var old = stop;
        var task = worker;
        stop = null;
        worker = null;
        if (old is null) return;
        old.Cancel();
        if (task is null) old.Dispose();
        else _ = task.ContinueWith(_ => old.Dispose(), TaskScheduler.Default);
    }
    private sealed class RelayClosedException(int code):Exception { public int Code {get;}=code; }
    internal static int RetrySeconds(int failures,int closeCode=0)
    {
        if(closeCode==4003||closeCode==4008)return 900; // Authentication or explicit suspension.
        return failures switch { <=1=>3,2=>6,3=>12,4=>24,5=>48,_=>120 };
    }
    private async Task Run(NativeCredentials config, bool controlsEnabled, CancellationToken ct)
    {
        int failures=0;
        var watch=new FileWatch(FileFavorites.ForRoom(config,true));
        while (!ct.IsCancellationRequested)
        {
            int code=0;
            lock(wakeGate){if(wakeSession?.Token==ct){wakeAttempt++;wakeAuthenticatedAttempt=0;wakeSocket=null;wakeInnerSession=null;wakeSender=null;wakeReceiver=null;signedWakeRetry=null;signedWakeEnrollment=null;signedWakeExpiresAt=0;}}
            try { connectionStatus="Connecting";await Session(config,controlsEnabled,watch,ct,()=>{lock(wakeGate){if(wakeSession?.Token==ct&&ReferenceEquals(wakeConfig,config))wakeAuthenticatedAttempt=wakeAttempt;}failures=0;connectionStatus="Connected";Interlocked.Exchange(ref resumeRequested,0);}); if(!ct.IsCancellationRequested)DiagnosticLog.Add("Relay session ended"); }
            catch(OperationCanceledException) when(ct.IsCancellationRequested){break;}
            catch(RelayClosedException e){code=e.Code;DiagnosticLog.Add(code==4003?"Relay authentication rejected":code==4000?"Waiting for previous connection":"Relay disconnected");}
            catch { DiagnosticLog.Add("Relay connection failed"); }
            finally { lock(wakeGate){if(wakeSession?.Token==ct)wakeAuthenticatedAttempt=0;} }
            failures=Math.Min(6,failures+1);
            connectionStatus=code==4003||code==4008?"Authentication cooldown":"Reconnecting";
            try
            {
                int seconds=RetrySeconds(failures,code);bool signedAcceleration=false;
                // Resume can accelerate a transient reconnect, never bypass a rejected-auth cooldown.
                while(seconds-->0)
                {
                    if(CanAccelerateRetry(code))
                    {
                        if(Interlocked.Exchange(ref resumeRequested,0)==1)break;
                        if(await ConsumeSignedWakeRetryAsync(ct)){signedAcceleration=true;break;}
                    }
                    await Task.Delay(1000,ct);
                }
                // Ordinary retry/resume jitter stays unchanged. A verified signed
                // grant is time-bound; never defer its dispatch by extra jitter.
                if(!signedAcceleration)await Task.Delay(Random.Shared.Next(0,750),ct);
            }
            catch(OperationCanceledException){break;}
        }
    }
    private async Task Session(NativeCredentials config, bool controlsEnabled, FileWatch watch, CancellationToken ct, Action authenticated)
    {
        using var ws = new ClientWebSocket();
        ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(25);
        using var auth = CancellationTokenSource.CreateLinkedTokenSource(ct);
        auth.CancelAfter(TimeSpan.FromSeconds(25));
        var uri = config.SocketUri();
        await ws.ConnectAsync(uri, auth.Token);
        using (var first = await Read(ws, auth.Token))
        {
            var root = first.RootElement;
            if (root.GetProperty("type").GetString() != "challenge") return;
            var nonce = root.GetProperty("nonce").GetString() ?? "";
            if (!Regex.IsMatch(nonce, @"\A[0-9a-f]{32}\z")) return;
            await Send(ws, new { type = "auth", proof = config.Proof(nonce) }, auth.Token);
        }
        using (var second = await Read(ws, auth.Token))
        {
            var root = second.RootElement;
            if (root.GetProperty("type").GetString() != "authed" ||
                !root.TryGetProperty("guarded", out var guarded) || guarded.ValueKind != JsonValueKind.True) return;
        }
        authenticated();DiagnosticLog.Add("Relay authenticated");
        using var session = CancellationTokenSource.CreateLinkedTokenSource(ct);
        using var gate = new SemaphoreSlim(1);
        Func<object,CancellationToken,Task> sendPreferences=async (message,callerCt)=>{
            using var linked=CancellationTokenSource.CreateLinkedTokenSource(callerCt,session.Token);
            await gate.WaitAsync(linked.Token);
            try{await Send(ws,message,linked.Token);}finally{gate.Release();}
        };
        preferenceSend=sendPreferences;
        var sender = Snapshots(ws, gate, controlsEnabled, watch, session.Token);
        var receiver = ReceiveControls(ws, gate, controlsEnabled, FileFavorites.ForRoom(config), watch, session.Token);
        try
        {
            // Only after guarded auth AND the actual inner sender/receiver
            // tasks are established. Neither a pre-start nor a completed
            // inner session can be treated as prospective idle.
            lock(wakeGate)
            {
                if(wakeWork is not null&&wakeSession?.Token==ct&&ReferenceEquals(wakeConfig,config)&&
                    wakeAttempt>0&&wakeAuthenticatedAttempt==wakeAttempt&&connectionStatus=="Connected"&&
                    IsAuthenticatedWakeSocketOpen(ws,session)&&!sender.IsCompleted&&!receiver.IsCompleted)
                {wakeSocket=ws;wakeInnerSession=session;wakeSender=sender;wakeReceiver=receiver;}
            }
            await await Task.WhenAny(sender, receiver);
        }
        finally
        {
            if(ReferenceEquals(preferenceSend,sendPreferences))preferenceSend=null;
            lock(wakeGate)
            {
                if(ReferenceEquals(wakeSocket,ws)&&ReferenceEquals(wakeInnerSession,session))
                {wakeSocket=null;wakeInnerSession=null;wakeSender=null;wakeReceiver=null;}
            }
            session.Cancel();
            try { await Task.WhenAll(sender, receiver); } catch { }
        }
    }
    private async Task ReceiveControls(ClientWebSocket ws, SemaphoreSlim gate, bool enabled, FileFavorites favorites, FileWatch watch, CancellationToken ct)
    {
        var browser=new FilePreview(favorites:favorites,watch:watch);
        var previousPolicy=filePolicy();
        var seenFileRequests=new HashSet<string>();
        var aiFingerprints=new Dictionary<string,(string hash,long fullAt)>();
        var passwordConnection=Guid.NewGuid().ToString("N");
        using var passwordLifetime=CancellationTokenSource.CreateLinkedTokenSource(ct);
        Task? passwordInFlight=null;
        // This receiver is created after the real guarded authentication.
        // The exact outer session/attempt must remain current through both
        // asynchronous independent context resolution and the same-socket send.
        CancellationTokenSource? targetGeneration;NativeCredentials? targetConfig;long targetAttempt;
        lock(wakeGate){targetGeneration=wakeSession;targetConfig=wakeConfig;targetAttempt=wakeAttempt;}
        using var targetLifetime=CancellationTokenSource.CreateLinkedTokenSource(ct);
        Task? targetInFlight=null;
        bool CurrentTargetSocket()
        {
            lock(wakeGate)return !targetLifetime.IsCancellationRequested&&ws.State==WebSocketState.Open&&targetGeneration is not null&&targetConfig is not null&&
                ReferenceEquals(wakeSession,targetGeneration)&&ReferenceEquals(wakeConfig,targetConfig)&&targetAttempt>0&&wakeAttempt==targetAttempt&&wakeAuthenticatedAttempt==targetAttempt&&connectionStatus=="Connected";
        }
        async Task RunWakeTargetProof(JsonElement frame)
        {
            using var work=TrackWakeWork();
            if(wakeDeviceKey is null||readQualifiedWakeContext is null||readWakeLocalPin is null||!CurrentTargetSocket()||
                !NativeWakeTargetFrame.TryParse(frame,out var challenge,out var reservation)||challenge is null||reservation is null)return;
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(targetLifetime.Token);
            try
            {
                long at=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),high=at;
                bool Live()
                {
                    long now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    if(now<high)return false;high=now;
                    return CurrentTargetSocket()&&!deadline.IsCancellationRequested&&challenge.IssuedAt<=now&&now<challenge.ExpiresAt;
                }
                if(!Live())return;deadline.CancelAfter(TimeSpan.FromMilliseconds(challenge.ExpiresAt-at));
                var initialPin=await readWakeLocalPin(deadline.Token).WaitAsync(deadline.Token);
                if(initialPin is null||initialPin.PublicPinDigest!=challenge.OwnerPinDigest||!Live())return;
                // This optional private dependency is not constructed by the
                // production Companion. It must authenticate the exact
                // independent retained binding, head and local context.
                var context=await readQualifiedWakeContext(challenge,reservation,deadline.Token).WaitAsync(deadline.Token);
                if(context is null||!Live())return;
                var signature=await TrySignWakeTargetPinAsync(context,challenge,reservation,deadline.Token).WaitAsync(deadline.Token);
                if(signature is null||!Live()||!Regex.IsMatch(signature,@"\A[0-9a-f]{128}\z"))return;
                await gate.WaitAsync(deadline.Token);
                try
                {
                    var finalPin=await readWakeLocalPin(deadline.Token).WaitAsync(deadline.Token);
                    // Final local pin/current connection check in the same
                    // synchronous turn as dispatch, never a replaced socket.
                    if(finalPin!=initialPin||!Live())return;
                    await Send(ws,new {type="wake_target_proof_result",nonce=challenge.Nonce,signature},deadline.Token);
                }
                finally{gate.Release();}
            }
            catch{} // Never log proof/challenge or emit failure data.
        }
        async Task RunWakeIssuerEnvelope(JsonElement frame)
        {
            using var work=TrackWakeWork();
            if(wakeEnrollmentBridge is null||wakeDeviceKey is null||wakeEnrollment is not NativeWakeEnrollmentStore||
                readWakeLocalPin is null||!CurrentTargetSocket()||!NativeWakeTargetFrame.TryParseIssuer(frame,out var envelope)||envelope is null)return;
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(targetLifetime.Token);
            try
            {
                long at=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if(at<envelope.Approval.IssuedAt||at>=envelope.TicketExpiresAt)return;
                deadline.CancelAfter(TimeSpan.FromMilliseconds(envelope.TicketExpiresAt-at));
                var local=await readWakeLocalPin(deadline.Token).WaitAsync(deadline.Token);
                if(local is null||!CurrentTargetSocket())return;
                async Task<bool> CurrentPin(CancellationToken token)=>CurrentTargetSocket()&&
                    await readWakeLocalPin(token).WaitAsync(token)==local&&CurrentTargetSocket();
                await wakeEnrollmentBridge.ReceiveAsync(envelope,CurrentTargetSocket,CurrentPin,
                    async(context,e,nonce,expires,token)=>await CurrentPin(token)?
                        await TrySignWakeDeviceEnrollmentAsync(context,e,nonce,expires,token):null,
                    async(pin,token)=>await CurrentPin(token)&&await TryInstallWakeEnrollmentAsync(pin,token)&&await CurrentPin(token),deadline.Token);
            }
            catch{} // Neither broker proof nor local owner pin is logged.
        }
        async Task RunPasswordRequest(JsonElement request)
        {
            using var work=TrackWakeWork();
            var token=passwordLifetime.Token;
            try
            {
                var response=await passwordRequest!(request,passwordConnection,token);
                await gate.WaitAsync(token);
                try{await Send(ws,response,token);}finally{gate.Release();}
            }
            catch(OperationCanceledException) when(token.IsCancellationRequested){}
            catch{} // Never log password request content.
        }
        try
        {
        while (ws.State == WebSocketState.Open)
        {
            using var readTimeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
            readTimeout.CancelAfter(TimeSpan.FromSeconds(55));
            using var frame = await Read(ws, readTimeout.Token);
            using var work=TrackWakeWork();
            var m = frame.RootElement;
            if (m.ValueKind != JsonValueKind.Object || !m.TryGetProperty("type",out var type) || type.ValueKind != JsonValueKind.String) continue;
            if(type.GetString()=="extension_settings")
            {
                if(m.TryGetProperty("request",out var request)&&request.ValueKind==JsonValueKind.String&&preferencePending.TryGetValue(request.GetString()!,out var completion))
                    completion.TrySetResult(m.Clone());
                continue;
            }
            if(type.GetString()=="ai_share_sync")
            {
                if(m.TryGetProperty("revoked",out var revoked)&&revoked.ValueKind==JsonValueKind.String&&Regex.IsMatch(revoked.GetString()!,@"\A[0-9a-f]{32}\z"))
                {
                    try{favorites.RevokeAi(revoked.GetString()!);}catch{}
                    aiFingerprints.Remove(revoked.GetString()!);
                    continue;
                }
                if(m.TryGetProperty("error",out _)&&m.TryGetProperty("id",out var failedId)&&failedId.ValueKind==JsonValueKind.String)
                    aiFingerprints.Remove(failedId.GetString()!);
                if(m.TryGetProperty("shares",out var shares)&&shares.ValueKind==JsonValueKind.Array&&shares.GetArrayLength()<=20)
                {
                    var manualRequest=m.TryGetProperty("manualRequest",out var mr)&&mr.ValueKind==JsonValueKind.String
                        &&Regex.IsMatch(mr.GetString()??"",@"\A[0-9a-f]{32}\z")&&shares.GetArrayLength()==1?mr.GetString():null;
                    // Never accept paths from the relay. Resolve only explicitly approved sources in this room.
                    var policy=filePolicy();
                    if(!policy.Enabled)continue;
                    (FileFavorites.Bookmark file,FileFavorites.AiGrant authorization)[] grants;
                    try{grants=favorites.Read().SelectMany(x=>(x.AiGrants??[]).Select(g=>(x,g))).ToArray();}
                    catch{continue;}
                    foreach(var share in shares.EnumerateArray())
                    {
                        if(share.ValueKind!=JsonValueKind.Object)continue;
                        string Field(string key)=>share.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
                        var shareId=Field("id");var mode=Field("mode");var configVersion=Field("configVersion");
                        if(!Regex.IsMatch(shareId,@"\A[0-9a-f]{32}\z")||!Regex.IsMatch(configVersion,@"\A[0-9a-f]{32}\z"))continue;
                        var (file,grant)=grants.FirstOrDefault(x=>x.authorization.Source==shareId&&x.authorization.Source==Field("source")&&x.authorization.Mode==mode);
                        if(file==null||grant==null||filePolicy()!=policy)
                        {
                            if(manualRequest!=null)
                            {
                                await gate.WaitAsync(ct);
                                try{await Send(ws,new{type="ai_share_sync",action="unavailable",id=shareId,request=manualRequest},ct);}
                                finally{gate.Release();}
                            }
                            continue;
                        }
                        bool live=share.TryGetProperty("allowUnsaved",out var l)&&l.ValueKind==JsonValueKind.True;
                        object payload;string? fingerprint=null;bool accepted=true,full=true;
                        try
                        {
                            if(live!=grant.Unsaved||FilePreview.AiWeeklyPrefix(share)!=grant.WeeklyPrefix)throw new IOException();
                            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);
                            deadline.CancelAfter(TimeSpan.FromSeconds(7));
                            if(mode=="schedule")
                            {
                                share.TryGetProperty("aliases",out var aliases);
                                if(grant.Employee!=Field("employee")||grant.Aliases!=AiWorkSchedule.AliasKey(aliases))throw new IOException();
                                var (schedule,warnings)=grant.WeeklyPrefix!=null
                                    ?await browser.ExtractWeeklyAi(file,grant,policy,deadline.Token)
                                    :AiWorkSchedule.Parse(await browser.ExtractAi(file.Root,file.Path,live,policy,deadline.Token),grant.Employee!,grant.Aliases!);
                                // Keep the last good snapshot on ambiguity rather than publishing removals.
                                if(warnings.Contains("ambiguous_shift")||warnings.Contains("no_tables"))
                                {accepted=false;payload=new{type="ai_share_sync",action="failure",id=shareId,configVersion,warnings};}
                                else payload=new{type="ai_share_sync",action="publish",id=shareId,configVersion,schedule,warnings};
                            }
                            else if(mode=="document")
                            {
                                var doc=await browser.ExtractAi(file.Root,file.Path,live,policy,deadline.Token);
                                string[] paragraphs=doc.paragraphs.Concat(doc.tables.SelectMany(t=>t.Select(row=>string.Join(" | ",row.cells.Select(c=>c.text))))).ToArray();
                                if(paragraphs.Length>500||paragraphs.Any(p=>p.Length>12000))throw new IOException();
                                payload=new{type="ai_share_sync",action="publish",id=shareId,configVersion,paragraphs};
                            }
                            else throw new IOException();
                            var encoded=JsonSerializer.SerializeToUtf8Bytes(payload);
                            if(encoded.Length>60_000)throw new IOException();
                            if(accepted)
                                fingerprint=Convert.ToHexString(SHA256.HashData(encoded));
                            if(manualRequest==null&&fingerprint!=null&&aiFingerprints.TryGetValue(shareId,out var old)&&old.hash==fingerprint
                                &&Environment.TickCount64-old.fullAt<600_000)
                            {full=false;payload=new{type="ai_share_sync",action="unchanged",id=shareId,configVersion};}
                        }
                        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
                        catch{payload=new{type="ai_share_sync",action="failure",id=shareId,configVersion};}
                        await gate.WaitAsync(ct);
                        try
                        {
                            if(filePolicy()!=policy)continue;
                            if(manualRequest==null)await Send(ws,payload,ct);
                            else
                            {
                                var fields=JsonSerializer.SerializeToElement(payload).EnumerateObject()
                                    .ToDictionary(v=>v.Name,v=>(object?)v.Value);
                                fields["request"]=manualRequest;
                                await Send(ws,fields,ct);
                            }
                            if(fingerprint!=null&&full)
                            {
                                if(aiFingerprints.Count>=100&&!aiFingerprints.ContainsKey(shareId))aiFingerprints.Clear();
                                aiFingerprints[shareId]=(fingerprint,Environment.TickCount64);
                            }
                            else if(fingerprint==null)aiFingerprints.Remove(shareId);
                        }
                        finally{gate.Release();}
                    }
                }
                continue;
            }
            if(type.GetString()=="wake_target_proof_challenge")
            {
                // Default-off; don't parse, sign, send or queue an attempt
                // unless the private store/resolver have actually been
                // supplied by a future qualified source revision.
                if(wakeDeviceKey!=null&&readQualifiedWakeContext!=null&&readWakeLocalPin!=null&&
                    (targetInFlight==null||targetInFlight.IsCompleted))
                    targetInFlight=RunWakeTargetProof(m.Clone());
                continue;
            }
            if(type.GetString()=="wake_issuer_envelope")
            {
                if(wakeEnrollmentBridge!=null&&wakeDeviceKey!=null&&wakeEnrollment is NativeWakeEnrollmentStore&&readWakeLocalPin!=null&&
                    (targetInFlight==null||targetInFlight.IsCompleted))
                    targetInFlight=RunWakeIssuerEnvelope(m.Clone());
                continue;
            }
            if(type.GetString()=="password_vault_request")
            {
                // Local enrollment confirmation can remain visible for a while.
                // Keep receiving relay frames/heartbeats and serialize only the
                // password dispatch so an overlapping request cannot race it.
                if(passwordRequest!=null && (passwordInFlight==null||passwordInFlight.IsCompleted))
                    passwordInFlight=RunPasswordRequest(m.Clone());
                continue;
            }
            if(type.GetString()=="files_request")
            {
                try{
                    var fileId=m.GetProperty("id").GetString()??"";
                    var request=m.GetProperty("request").GetString()??"";
                    var key=m.GetProperty("key").GetString()??"";
                    if(!Regex.IsMatch(fileId,@"\A[0-9a-f]{32}\z")||!Regex.IsMatch(request,@"\A[A-Za-z0-9_-]{1,32}\z")||key.Length>180)continue;
                    if(seenFileRequests.Count>=2048)seenFileRequests.Clear();
                    if(!seenFileRequests.Add(fileId))continue;
                    using var deadline=CancellationTokenSource.CreateLinkedTokenSource(ct);
                    deadline.CancelAfter(TimeSpan.FromSeconds(32));
                    var policy=filePolicy();
                    if(policy!=previousPolicy){if(policy.Enabled!=previousPolicy.Enabled||policy.Documents!=previousPolicy.Documents||policy.Downloads!=previousPolicy.Downloads)browser=new FilePreview(favorites:favorites,watch:watch);else browser.ClearLive();previousPolicy=policy;}
                    var payload=await browser.Read(m,policy,deadline.Token);
                    foreach(var part in FilePreview.Seal(request,fileId,key,payload))
                    {
                        ct.ThrowIfCancellationRequested();
                        if(policy!=filePolicy())break;
                        await gate.WaitAsync(ct);
                        try{await Send(ws,part,ct);}finally{gate.Release();}
                        await Task.Delay(35,ct);
                    }
                }catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
                catch{}
                continue;
            }
            if(type.GetString()!="native_action")continue;
            if (!m.TryGetProperty("id",out var r) || r.ValueKind != JsonValueKind.String ||
                !Regex.IsMatch(r.GetString() ?? "", @"\A[0-9a-f]{32}\z")) continue;
            var id = r.GetString();
            string? action = m.TryGetProperty("action",out var a) && a.ValueKind == JsonValueKind.String ? a.GetString() : null;
            m.TryGetProperty("value",out var value);
            bool ok=false;
            string message="Windows controls are disabled in the companion.";
            if (enabled)
            {
                ct.ThrowIfCancellationRequested();
                if ((action == "connection_restart" || action=="extension_integrity") && value.ValueKind == JsonValueKind.Null ||
                    action == "companion_check" && value.ValueKind == JsonValueKind.Null ||
                    action == "companion_update" && value.ValueKind == JsonValueKind.String && CompanionUpdater.ParseVersion(value.GetString(),out _) ||
                    action == "extension_check" && value.ValueKind == JsonValueKind.Null ||
                    action == "extension_rollback_check" && value.ValueKind == JsonValueKind.String && Regex.IsMatch(value.GetString() ?? "", @"\A\d{1,5}(\.\d{1,5}){1,3}\z") ||
                    action == "extension_rollback" && value.ValueKind == JsonValueKind.String && Regex.IsMatch(value.GetString() ?? "", @"\A[0-9a-f]{64}\z") ||
                    action == "extension_update" && value.ValueKind == JsonValueKind.String && Regex.IsMatch(value.GetString() ?? "", @"\A[0-9a-f]{64}\z"))
                    (ok,message) = await updateAction(action!,value.Clone(),ct);
                else if (action is null || !WindowsControls.Valid(action,value)) message="Unsupported action or value.";
                else
                {
                    try { message=WindowsControls.Execute(action,value); ok=true; if (action is "chrome_open" or "chrome_close" or "chrome_profile_open") await Task.Delay(1200,ct); }
                    catch { message="Windows could not complete this action. Check the device or app locally."; }
                }
            }
            await gate.WaitAsync(ct);
            try
            {
                await Send(ws, await SnapshotAsync(enabled,ct), ct);
                await Send(ws,new { type="native_result", id, ok, message },ct);
            }
            finally { gate.Release(); }
            if(ok&&action=="connection_restart"){DiagnosticLog.Add("Owner requested relay reconnect");return;}
        }
        }
        finally
        {
            targetLifetime.Cancel();
            passwordLifetime.Cancel();
            if(targetInFlight!=null)try{await targetInFlight;}catch{}
            if(passwordInFlight!=null)try{await passwordInFlight;}catch{}
        }
    }
    private async Task Snapshots(ClientWebSocket ws, SemaphoreSlim gate, bool enabled, FileWatch watch, CancellationToken ct)
    {
        int tick=0;
        while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
        {
            using (TrackWakeWork())
            {
            await gate.WaitAsync(ct);
            try
            {
                if(tick++%4==0)
                {
                    await Send(ws,await SnapshotAsync(enabled,ct),ct);
                    if(filePolicy().Enabled)await Send(ws,new {type="ai_share_sync",action="list"},ct);
                }
                var policy=filePolicy();int changes=0;
                try{changes=watch.Poll(policy);}catch{}
                if(changes>0&&policy==filePolicy())await Send(ws,new{type="document_changed",count=changes},ct);
                await Send(ws,new {type="ping"},ct);
            }
            finally { gate.Release(); }
            }
            for(int second=0;second<15;second++)
            {
                await Task.Delay(1000,ct);
                // Promptly ping and publish a fresh snapshot on resume without interrupting remote actions.
                if(Interlocked.Exchange(ref resumeRequested,0)==1){tick=0;break;}
            }
        }
    }
    private static async Task<JsonDocument> Read(ClientWebSocket ws, CancellationToken ct)
    {
        var buf = new byte[4096];
        using var output = new MemoryStream();
        WebSocketReceiveResult result;
        do
        {
            result = await ws.ReceiveAsync(new ArraySegment<byte>(buf), ct);
            if(result.MessageType==WebSocketMessageType.Close)throw new RelayClosedException((int)(result.CloseStatus??WebSocketCloseStatus.Empty));
            if (result.MessageType != WebSocketMessageType.Text || output.Length + result.Count > 65536)
                throw new InvalidDataException("Unexpected native frame.");
            output.Write(buf, 0, result.Count);
        } while (!result.EndOfMessage);
        return JsonDocument.Parse(output.ToArray());
    }
    private static Task Send(ClientWebSocket ws, object data, CancellationToken ct) =>
        ws.SendAsync(new ArraySegment<byte>(JsonSerializer.SerializeToUtf8Bytes(data)), WebSocketMessageType.Text, true, ct);
    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatus
    {
        public uint Length, Load;
        public ulong TotalPhys, AvailPhys, TotalPageFile, AvailPageFile, TotalVirtual, AvailVirtual, AvailExtendedVirtual;
    }
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatus buffer);
    private static async Task<string> ReadStartupCore()
    {
        var task=await Windows.ApplicationModel.StartupTask.GetAsync("YtmCompanionStartup");
        return task.State.ToString();
    }
    private static async Task<string> StartupState(CancellationToken ct)
    {
        if(!Store.Packaged)return "Unpackaged";
        try{return await ReadStartupCore().WaitAsync(TimeSpan.FromSeconds(3),ct);}
        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
        catch{return "Unknown";}
    }
    private async Task<object> SnapshotAsync(bool controlsEnabled,CancellationToken ct)
    {
        var memory = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        bool available = GlobalMemoryStatusEx(ref memory);
        var power = SystemInformation.PowerStatus;
        var battery = power.BatteryChargeStatus;
        int? percent = battery.HasFlag(BatteryChargeStatus.NoSystemBattery) || battery == BatteryChargeStatus.Unknown
            ? null : Math.Clamp((int)Math.Round(power.BatteryLifePercent * 100), 0, 100);
        var policy=filePolicy();
        return new
        {
            type = "native_snapshot",
            startupState = await StartupState(ct),
            controls = controlsEnabled,
            filesEnabled = policy.Enabled,
            aiSyncNow = true,
            fileFavorites = true,
            fileWatches = true,
            fileLive = true,
            fileEditCopy = true,
            fileLiveUnsaved = policy.Enabled && policy.UnsavedWord,
            extensionUpdate = updateSnapshot(),
            companionUpdate = companionSnapshot(),
            chromeRunning = WindowsControls.ChromeRunning(),
            chromeOpen = WindowsControls.ChromeOpen(),
            canLaunchChromeMinimized = controlsEnabled,
            chromeProfiles = controlsEnabled ? WindowsControls.ReadChromeProfiles() : Array.Empty<WindowsControls.ChromeProfile>(),
            audio = controlsEnabled ? WindowsControls.ReadAudio() : null,
            nowPlaying = controlsEnabled ? await NowPlaying.ReadAsync(ct) : null,
            version = typeof(Program).Assembly.GetName().Version?.ToString(4),
            uptime = Math.Max(0L, Environment.TickCount64 / 1000),
            ramTotal = available ? (long?)(memory.TotalPhys / 1048576) : null,
            ramAvailable = available ? (long?)(memory.AvailPhys / 1048576) : null,
            battery = percent,
            power = power.PowerLineStatus == PowerLineStatus.Online ? "ac" :
                power.PowerLineStatus == PowerLineStatus.Offline ? "battery" : "unknown"
        };
    }
}
