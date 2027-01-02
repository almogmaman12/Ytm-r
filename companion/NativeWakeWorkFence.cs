namespace YtmCompanion;

// Process-local proof of no overlapping native callback work. Not an admission
// lock: ordinary operations are never blocked or cancelled by standby checks.
// A new work epoch invalidates every previously captured opaque token, even
// when the callback completes before the next observation.
internal sealed class NativeWakeWorkFence
{
    private readonly object gate=new();
    private long epoch;
    private int active;
    private bool poisoned;
    private sealed record Marker(NativeWakeWorkFence Owner,long Epoch);
    private sealed class Lease(NativeWakeWorkFence owner):IDisposable
    {
        private NativeWakeWorkFence? live=owner;
        public void Dispose()=>Interlocked.Exchange(ref live,null)?.Leave();
    }
    internal IDisposable Enter()
    {
        lock(gate)
        {
            if(epoch==long.MaxValue||active==int.MaxValue)poisoned=true;
            else {epoch++;active++;}
            return new Lease(this);
        }
    }
    private void Leave()
    {
        lock(gate){if(!poisoned){if(active<=0)poisoned=true;else active--;}}
    }
    internal object? Capture()
    {
        lock(gate)return !poisoned&&active==0?new Marker(this,epoch):null;
    }
    internal bool IsCurrent(object? proof)
    {
        lock(gate)return !poisoned&&active==0&&proof is Marker marker&&ReferenceEquals(marker.Owner,this)&&marker.Epoch==epoch;
    }
}
