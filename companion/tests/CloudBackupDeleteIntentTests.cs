using System.Text.Json;
using YtmCompanion;

internal static class CloudBackupDeleteIntentTests
{
    public static async Task Run()
    {
        string temp=Path.Combine(Path.GetTempPath(),"ytmr-backup-delete-test-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temp);
        var credentials=new NativeCredentials("abcdefghijklmnopqrstuvwx_1234","test-only-pc-code","https://relay.example.com");
        var different=new NativeCredentials("abcdefghijklmnopqrstuvwx_1235","test-only-pc-code","https://relay.example.com");
        JsonElement Json(object o)=>JsonSerializer.SerializeToElement(o);
        void Check(bool value,string message){if(!value)throw new Exception(message);}
        async Task Fails(Func<Task> run){try{await run();}catch{return;}throw new Exception("Expected unconfirmed native deletion");}
        try {
            var store=new CloudBackupDeleteStore(temp);
            var actions=new List<string>();CloudBackupDeleteIntent? original=null;bool persistedBeforeSend=false;
            var backup=Convert.ToBase64String(new byte[]{1,2,3,4});
            await Fails(()=>CloudBackup.DeleteSelectedCore(credentials,store,true,(c,a,i)=>{
                actions.Add(a);
                if(a=="get")return Task.FromResult(Json(new{envelope=backup,updated=1800000000000L}));
                original=i;persistedBeforeSend=store.HasPending();
                throw new TimeoutException();
            }));
            Check(actions.SequenceEqual(new[]{"get","delete_native"})&&original is not null&&persistedBeforeSend,"Initial exact request path");
            var recovered=new CloudBackupDeleteStore(temp);Check(recovered.Load(credentials)==original,"DPAPI restart recovers exact intent");
            var encrypted=System.Text.Encoding.UTF8.GetString(File.ReadAllBytes(Path.Combine(temp,"cloud-delete-pending.v1")));
            Check(!encrypted.Contains(credentials.Token)&&!encrypted.Contains(credentials.PcCode)&&!encrypted.Contains(backup)&&!encrypted.Contains(original!.OperationId),"No raw credential or envelope or UUID persistence");
            int wrongCalls=0;await Fails(()=>CloudBackup.DeleteSelectedCore(different,recovered,false,(_,_,_)=>{wrongCalls++;throw new Exception("Wrong room must not send");}));Check(wrongCalls==0,"Wrong room did not send");
            actions.Clear();CloudBackupDeleteIntent? retried=null;
            await Fails(()=>CloudBackup.DeleteSelectedCore(credentials,recovered,false,(_,a,i)=>{
                actions.Add(a);retried=i;return Task.FromResult(Json(new{deleted=true}));
            }));
            Check(actions.SequenceEqual(new[]{"delete_native","verify_delete_native"})&&retried==original&&recovered.HasPending(),"Malformed legacy reply cannot clear or downgrade; historical query uses same intent");
            var receipt=new{version=1,kind="legacy-native-only-backup-delete",operationId=original!.OperationId,expectedUpdated=original.ExpectedUpdated,expectedDigest=original.ExpectedDigest,room=original.Room,verified=true,receiptDigest=new string('a',64),independentAcceptance=false,durableJournalAck=false};
            var changed=Json(new{deleted=true,nativeReceipt=new{version=1,kind="legacy-native-only-backup-delete",operationId=original.OperationId,expectedUpdated=original.ExpectedUpdated,expectedDigest=new string('b',64),room=original.Room,verified=true,receiptDigest=new string('a',64),independentAcceptance=false,durableJournalAck=false}});
            await Fails(()=>CloudBackup.DeleteSelectedCore(credentials,recovered,false,(_,a,i)=>Task.FromResult(changed)));
            Check(recovered.HasPending(),"Wrong generation receipt cannot clear pending state");
            actions.Clear();
            await Fails(()=>CloudBackup.DeleteSelectedCore(credentials,recovered,false,(_,a,i)=>{
                actions.Add(a);Check(i==original,"Historical query retained original intent");
                if(a=="delete_native")throw new TimeoutException();
                return Task.FromResult(Json(new{outcome="historical_delete_verified",currentState="absent",nativeReceipt=receipt}));
            }));
            Check(actions.SequenceEqual(new[]{"delete_native","verify_delete_native"})&&recovered.HasPending(),"Historical absence is not confirmed newer state");
            actions.Clear();
            var historical=await CloudBackup.DeleteSelectedCore(credentials,recovered,false,(_,a,i)=>{
                actions.Add(a);Check(i==original,"Original retry only");
                if(a=="delete_native")throw new TimeoutException();
                return Task.FromResult(Json(new{outcome="historical_delete_verified",currentState="newer_backup_retained",nativeReceipt=receipt}));
            });
            Check(historical==CloudBackupDeleteOutcome.HistoricalNewerRetained&&actions.SequenceEqual(new[]{"delete_native","verify_delete_native"})&&!recovered.HasPending(),"Strict historical receipt clears only original pending intent without claiming current deletion");
            var currentStore=new CloudBackupDeleteStore(temp);currentStore.Create(original!,credentials);
            var current=await CloudBackup.DeleteSelectedCore(credentials,currentStore,false,(_,a,i)=>{Check(a=="delete_native"&&i==original,"Original retry only");return Task.FromResult(Json(new{deleted=true,nativeReceipt=receipt}));});
            Check(current==CloudBackupDeleteOutcome.CurrentDeleted&&!currentStore.HasPending(),"Matching confirmed native receipt clears pending state");
            await CloudBackup.DeleteSelectedCore(credentials,recovered,false,(_,a,i)=>{Check(a=="delete"&&i is null,"Default off uses original protocol only with no pending state");return Task.FromResult(Json(new{deleted=true}));});
            File.WriteAllText(Path.Combine(temp,"cloud-delete-pending.v1"),"corrupt");actions.Clear();
            await Fails(()=>CloudBackup.DeleteSelectedCore(credentials,recovered,false,(_,a,i)=>{actions.Add(a);return Task.FromResult(Json(new{deleted=true}));}));
            Check(actions.Count==0&&recovered.HasPending(),"Invalid durable state never falls back or allocates another UUID");
            Console.WriteLine("PASS: native backup deletion durable intent / exact generation / no downgrade");
        } finally {Directory.Delete(temp,true);}
    }
}
