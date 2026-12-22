using YtmCompanion;

if (args.Length == 1 && args[0] == "updater") { await UpdaterTests.Run(); return; }
if (args.Length == 1 && args[0] == "native")
{
    if(!NativeMonitor.CanAccelerateRetry(0)||NativeMonitor.CanAccelerateRetry(4003)||NativeMonitor.CanAccelerateRetry(4008))throw new Exception("Resume must preserve authentication and suspension cooldowns.");
    if(NativeMonitor.RetrySeconds(1)!=3||NativeMonitor.RetrySeconds(2)!=6||NativeMonitor.RetrySeconds(6)!=120||NativeMonitor.RetrySeconds(1,4003)!=900)throw new Exception("Reconnect backoff or auth cooldown incorrect.");
    await FilePreviewTests.Run();
    if(!new Settings().NativeFiles||new Settings().NativeFilesDocuments||new Settings().NativeFilesDownloads)throw new Exception("File permission defaults incorrect.");
    var folder=Path.Combine(Path.GetTempPath(),"ytmr-files-"+Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(folder);
    try{
        var inside=Path.Combine(folder,"note.txt");File.WriteAllText(inside,"original");
        if(!FilePreview.SafePath(folder,inside)||FilePreview.SafePath(folder,Path.Combine(folder,"..","outside.txt")))throw new Exception("File scope failure.");
        if(File.ReadAllText(inside)!="original")throw new Exception("Original modified.");
    }finally{Directory.Delete(folder,true);}
    var credentials = new NativeCredentials("abcdefghijklmnopqrstuvwx_1234", "test-only-pc-code", "https://relay.example.com:8443");
    var encrypted = credentials.Protect();
    if (encrypted.Contains(credentials.Token) || NativeCredentials.Unprotect(encrypted) != credentials)
        throw new Exception("Native credential round trip failed.");
    var nonce = "0123456789abcdef0123456789abcdef";
    var expected = Convert.ToHexString(System.Security.Cryptography.HMACSHA256.HashData(
        System.Text.Encoding.UTF8.GetBytes(credentials.PcCode),
        System.Text.Encoding.UTF8.GetBytes(credentials.Token + "|native|" + nonce))).ToLowerInvariant();
    if (credentials.Proof(nonce) != expected) throw new Exception("Native challenge proof mismatch.");
    bool rejected = false;
    try { new NativeCredentials("short","weak","https://relay.example.com").Protect(); } catch (ArgumentException) { rejected = true; }
    if (!rejected) throw new Exception("Invalid native credentials accepted.");
    if (credentials.SocketUri().AbsoluteUri != "wss://relay.example.com:8443/ws?role=native&token="+credentials.Token)
        throw new Exception("Configurable relay URI mismatch.");
    foreach (var invalid in new[]{"http://relay.example.com","https://user:pass@relay.example.com","https://relay.example.com/path","https://relay.example.com/?q=1","https://relay.example.com/#fragment","wss://relay.example.com",""})
    {
        bool blocked=false;
        try { NativeCredentials.NormalizeRelay(invalid); } catch(ArgumentException) { blocked=true; }
        if(!blocked)throw new Exception("Unsafe relay accepted.");
    }
    if(NativeCredentials.NormalizeRelay(" https://relay.example.com/ ")!="https://relay.example.com")throw new Exception("Relay normalization failed.");
    bool Valid(string action,string json) { using var doc=System.Text.Json.JsonDocument.Parse(json); return WindowsControls.Valid(action,doc.RootElement); }
    if (!Valid("volume","0") || !Valid("volume","100") || Valid("volume","101") || Valid("volume","50.5") ||
        !Valid("mute","true") || Valid("mute","1") || !Valid("output","\""+new string('a',32)+"\"") ||
        Valid("output","\"arbitrary-path\"") || !Valid("media_next","null") || !Valid("chrome_open","null") ||
        !Valid("chrome_close","null") || Valid("chrome_open","\"https://example.com\"") ||
        Valid("powershell","null") || Valid("shutdown","null"))
        throw new Exception("Windows action allowlist failed.");
    if(!Valid("chrome_profile_open","{\"profile\":\"Profile 2\",\"site\":\"calendar\"}") ||
        !Valid("chrome_profile_open","{\"profile\":\"Default\",\"site\":\"ytm\"}") ||
        Valid("chrome_profile_open","{\"profile\":\"../Default\",\"site\":\"chrome\"}") ||
        Valid("chrome_profile_open","{\"profile\":\"Guest Profile\",\"site\":\"chrome\"}") ||
        Valid("chrome_profile_open","{\"profile\":\"Default\",\"site\":\"https://example.com\"}"))
        throw new Exception("Chrome profile launch allowlist failed.");
    if(!Valid("chrome_open_minimized","null") || !Valid("chrome_open_minimized","\"Profile 2\"") ||
        !Valid("chrome_open_minimized","\"Default\"") || Valid("chrome_open_minimized","\"../Default\"") ||
        Valid("chrome_open_minimized","true") || Valid("chrome_open_minimized","{}") ||
        Valid("chrome_open_minimized","\"--incognito\""))
        throw new Exception("Minimized Chrome action allowlist failed.");
    var fixture=Path.Combine(Path.GetTempPath(),"ytmr-profile-test-"+Guid.NewGuid().ToString("N"));
    try
    {
        Directory.CreateDirectory(Path.Combine(fixture,"Default"));
        Directory.CreateDirectory(Path.Combine(fixture,"Profile 2"));
        Directory.CreateDirectory(Path.Combine(fixture,"Profile 3"));
        File.WriteAllText(Path.Combine(fixture,"Local State"),"""{"profile":{"info_cache":{"Default":{"name":"Personal","user_name":"private@example.com"},"Profile 2":{"name":"Music"},"Profile 3":{"name":"Hidden","is_omitted":true},"Profile 4":{"name":"Missing"},"Guest Profile":{"name":"Guest"},"../Other":{"name":"Unsafe"}}}}""");
        var profiles=WindowsControls.ReadChromeProfiles(fixture);
        if(profiles.Length!=2||profiles[0].id!="Default"||profiles[0].name!="Personal"||profiles[1].id!="Profile 2"||profiles[1].name!="Music")throw new Exception("Chrome profile discovery failed.");
        if(WindowsControls.ProfileSite("calendar")!="https://calendar.google.com/calendar/u/0/r/schedule")throw new Exception("Unexpected Calendar target.");
    }
    finally { if(Directory.Exists(fixture))Directory.Delete(fixture,true); }
    var feed=CompanionUpdater.Feed;
    var descriptor=$"""<AppInstaller xmlns="http://schemas.microsoft.com/appx/appinstaller/2018" Version="0.1.0.8" Uri="{feed}"><MainPackage Name="YtmRemote.Companion" Publisher="CN=YTM Remote Companion" Version="0.1.0.8" ProcessorArchitecture="x64" Uri="{CompanionUpdater.BaseUrl}YtmCompanion-0.1.0.8.msix"/><UpdateSettings/></AppInstaller>""";
    if(CompanionUpdater.ParseFeed(descriptor)!=new Version(0,1,0,8))throw new Exception("Companion feed version mismatch");
    foreach(var invalid in new[]{descriptor.Replace("CN=YTM Remote Companion","CN=Other"),descriptor.Replace("YtmCompanion-0.1.0.8.msix","other.msix"),descriptor.Replace("0.1.0.8","0.1.0.65536"),descriptor.Replace("<UpdateSettings/>","<OptionalPackages/>")})
    {
        bool blocked=false;
        try { CompanionUpdater.ParseFeed(invalid); } catch(InvalidDataException) { blocked=true; }
        if(!blocked)throw new Exception("Invalid companion feed accepted");
    }
    Console.WriteLine("PASS: native DPAPI credentials, authentication proof, Windows action allowlist and companion feed validation");
    return;
}
if (args.Length != 2) throw new ArgumentException("Expected mode and isolated settings path.");
var path = Path.GetFullPath(args[1]);
if (string.Equals(path, Path.Combine(Store.Folder,"settings.json"), StringComparison.OrdinalIgnoreCase))
    throw new ArgumentException("Do not use production settings for tests.");
const string password = "test-only-password";
void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
if (args[0] == "write")
{
    Check(!File.Exists(path), "Expected new temporary settings file");
    var s = new Settings { ExtensionFolder = @"C:\Example\Extension", PublicKey = PublisherTrust.PublicKey ?? "",
        AutomaticUpdates = true, StartWithWindows = true };
    Store.SetPassword(s,password);
    Store.SaveTo(s,path);
    Console.WriteLine("PASS: settings saved");
}
else if (args[0] == "read")
{
    var s = Store.LoadFrom(path);
    Check(s.ExtensionFolder == @"C:\Example\Extension","Folder did not persist");
    Check(s.AutomaticUpdates && s.StartWithWindows,"Options did not persist");
    Check(Store.Verify(s,password) && !Store.Verify(s,"incorrect"),"Password verification failed");
    int prompts=0;
    Check(!Store.AuthorizeTrayExit(s,false,()=>{prompts++;return false;}),"Cancelled tray exit was allowed");
    Check(!Store.AuthorizeTrayExit(s,false,()=>{prompts++;return Store.Verify(s,"incorrect");}),"Wrong password allowed tray exit");
    Check(Store.AuthorizeTrayExit(s,false,()=>{prompts++;return Store.Verify(s,password);}),"Correct password did not authorize tray exit");
    Check(prompts==3,"Tray exit did not require fresh authentication");
    Check(!Store.AuthorizeTrayExit(s,true,()=>throw new Exception("Unreadable settings must not authenticate")),"Unreadable settings allowed tray exit");
    Check(Store.AuthorizeTrayExit(new Settings(),false,()=>throw new Exception("Unconfigured app has no password")),"Unconfigured setup cannot exit");
    Console.WriteLine("PASS: tray exit password policy (cancel, incorrect, correct, unreadable settings and unconfigured setup)");
    var oldHash=s.PasswordHash;
    s.AutomaticUpdates=false;
    Store.SaveTo(s,path);
    var updated=Store.LoadFrom(path);
    Check(!updated.AutomaticUpdates && updated.StartWithWindows,"Atomic replacement failed");
    Check(updated.PasswordHash==oldHash && Store.Verify(updated,password),"Password changed unexpectedly");
    Check(updated.SchemaVersion==Store.CurrentSchema,"Schema missing");
    var mirror=Store.MirrorPath(path);
    Check(File.ReadAllBytes(path).SequenceEqual(File.ReadAllBytes(mirror)),"Mirror is not current");
    Store.BackupBeforeUpdate(path);
    Check(File.ReadAllBytes(path).SequenceEqual(File.ReadAllBytes(Store.UpdateBackupPath(path))),"Pre-update snapshot mismatch");
    var config=new NativeCredentials("abcdefghijklmnopqrstuvwx_1234","test-only-pc-code","https://relay.example.com").Protect();
    updated.NativeConfig=config;
    updated.NativeControls=true;updated.NativeRemoteUpdates=true;updated.NativeCompanionUpdates=true;
    Store.SaveTo(updated,path);
    updated.NativeControls=false;updated.NativeRemoteUpdates=false;updated.NativeCompanionUpdates=false;
    Store.SaveTo(updated,path);
    File.WriteAllText(path,"{invalid");
    var recovered=Store.LoadFrom(path,out bool restored);
    Check(restored&&recovered.NativeConfig==config&&!recovered.NativeControls&&!recovered.NativeRemoteUpdates&&!recovered.NativeCompanionUpdates,"Recovery resurrected disabled permissions or lost credentials");
    Check(recovered.PasswordHash==oldHash&&Store.Verify(recovered,password),"Recovery changed password");
    Check(Directory.GetFiles(Path.GetDirectoryName(path)!,"settings.json.corrupt-*").Any(f=>File.ReadAllText(f)=="{invalid"),"Damaged file was not retained");
    File.Delete(path);
    Check(Store.LoadFrom(path,out restored).NativeConfig==config&&restored,"Missing primary recovery failed");
    var legacy=System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    legacy.Remove("SchemaVersion");
    legacy.Remove("NativeFilesLiveDefaultApplied");
    legacy["NativeFilesUnsavedWord"]=false;
    File.WriteAllText(path,legacy.ToJsonString());
    Check(Store.LoadFrom(path).SchemaVersion==Store.CurrentSchema,"Legacy schema migration failed");
    Check(File.ReadAllText(path).Contains("\"SchemaVersion\":1"),"Migration was not persisted");
    var liveMigrated=Store.LoadFrom(path);
    Check(liveMigrated.NativeFilesUnsavedWord&&liveMigrated.NativeFilesLiveDefaultApplied,"Legacy disabled live Word did not migrate");
    Check(liveMigrated.NativeConfig==config&&!liveMigrated.NativeControls,"Migration altered other permissions");
    liveMigrated.NativeFilesUnsavedWord=false;
    Store.SaveTo(liveMigrated,path);
    Check(!Store.LoadFrom(path).NativeFilesUnsavedWord,"A later user opt-out was overwritten");
    File.WriteAllText(path,"{invalid");
    Check(!Store.LoadFrom(path,out restored).NativeFilesUnsavedWord&&restored,"Backup recovery resurrected an opted-out permission");
    var previousRelease=System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    previousRelease.Remove("NativeFilesLiveDefaultApplied");
    previousRelease["NativeFilesUnsavedWord"]=false;
    previousRelease["NativeFiles"]=false;
    File.WriteAllText(path,previousRelease.ToJsonString());
    var migratedOff=Store.LoadFrom(path);
    Check(migratedOff.NativeFilesUnsavedWord&&migratedOff.NativeFilesLiveDefaultApplied&&!migratedOff.NativeFiles,"One-time migration changed master file permission");
    legacy["SchemaVersion"]=Store.CurrentSchema+1;
    var future=legacy.ToJsonString();
    File.WriteAllText(path,future);
    bool rejected=false;
    try { Store.LoadFrom(path); } catch(NotSupportedException) { rejected=true; }
    Check(rejected&&File.ReadAllText(path)==future,"Future schema was silently overwritten");
    File.WriteAllText(path,"{invalid");
    File.WriteAllText(mirror,"{invalid mirror");
    rejected=false;
    try { Store.LoadFrom(path); } catch { rejected=true; }
    Check(rejected&&File.ReadAllText(path)=="{invalid"&&File.ReadAllText(mirror)=="{invalid mirror","Both damaged files must be preserved; stale backup cannot be auto-restored");
    var recoveryDir=Path.Combine(Path.GetDirectoryName(path)!,"password-recovery-"+Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(recoveryDir);
    try
    {
        var recoverPath=Path.Combine(recoveryDir,"settings.json");
        const string newPassword="synthetic-new-password";
        var current=new Settings{ExtensionFolder=@"C:\Example\Extension",PublicKey=PublisherTrust.PublicKey??"",AutomaticUpdates=true,StartWithWindows=true,AutomaticCrashRecovery=true,NativeConfig=config,CloudAutoConfig="synthetic-opaque-protected-value",NativeCompanionUpdates=true,NativeRemoteUpdates=false,NativeFiles=true,NativeFilesDocuments=true,NativeFilesDownloads=false,NativeFilesUnsavedWord=false,NativeFilesLiveDefaultApplied=true,NativeControls=false};
        Store.SetPassword(current,password);
        Store.SaveTo(current,recoverPath);
        Store.BackupBeforeUpdate(recoverPath);
        current.NativeFilesDocuments=false;current.NativeCompanionUpdates=false;
        Store.SaveTo(current,recoverPath);
        var copies=new[]{recoverPath,Store.MirrorPath(recoverPath),Store.UpdateBackupPath(recoverPath)};
        var original=copies.Select(File.ReadAllBytes).ToArray();
        void Unchanged(){Check(copies.Zip(original).All(pair=>File.ReadAllBytes(pair.First).SequenceEqual(pair.Second)),"Failed or cancelled recovery changed settings or backups");Check(Store.Verify(current,password),"Failed recovery mutated loaded settings");}
        Check(await Store.RecoverPasswordTo(current,newPassword,newPassword,()=>Task.FromResult(false),recoverPath)==null,"Denied Windows authentication allowed recovery");Unchanged();
        Check(await Store.RecoverPasswordTo(current,newPassword,newPassword,()=>Task.FromCanceled<bool>(new CancellationToken(true)),recoverPath)==null,"Cancelled Windows authentication allowed recovery");Unchanged();
        foreach(var attempt in new[]{(newPassword,"mismatch"),("short","short")})
        {
            bool invalid=false;
            try{await Store.RecoverPasswordTo(current,attempt.Item1,attempt.Item2,()=>Task.FromResult(true),recoverPath);}catch(ArgumentException){invalid=true;}
            Check(invalid,"Invalid password confirmation or length allowed recovery");Unchanged();
        }
        var expectedSid=new System.Security.Principal.SecurityIdentifier("S-1-5-21-1-2-3-1000");
        var sameSid=new System.Security.Principal.SecurityIdentifier("S-1-5-21-1-2-3-1000");
        var otherSid=new System.Security.Principal.SecurityIdentifier("S-1-5-21-1-2-3-1001");
        Check(WindowsReauthentication.IsSameAccount(expectedSid,sameSid)&&!WindowsReauthentication.IsSameAccount(expectedSid,otherSid)&&!WindowsReauthentication.IsSameAccount(expectedSid,null),"Windows account binding failed");
        static System.Text.Json.Nodes.JsonObject WithoutPassword(byte[] b){var obj=System.Text.Json.Nodes.JsonNode.Parse(b)!.AsObject();obj.Remove("Salt");obj.Remove("PasswordHash");return obj;}
        using(var locked=new FileStream(recoverPath,FileMode.Open,FileAccess.Read,FileShare.Read))
        {
            bool saveRejected=false;
            try{await Store.RecoverPasswordTo(current,newPassword,newPassword,()=>Task.FromResult(true),recoverPath);}
            catch(IOException){saveRejected=true;}catch(UnauthorizedAccessException){saveRejected=true;}
            Check(saveRejected,"Recovery reported success while primary file could not be replaced");
        }
        Unchanged();
        int reauth=0;
        var reset=await Store.RecoverPasswordTo(current,newPassword,newPassword,()=>{reauth++;return Task.FromResult(true);},recoverPath);
        Check(reset!=null&&reauth==1,"Verified owner recovery did not succeed with fresh authentication");
        Check(Store.Verify(current,password)&&!Store.Verify(current,newPassword),"Recovery mutated the original settings object");
        for(int i=0;i<copies.Length;i++)
        {
            var bytes=File.ReadAllBytes(copies[i]);var persisted=System.Text.Json.JsonSerializer.Deserialize<Settings>(bytes)!;
            Check(Store.Verify(persisted,newPassword)&&!Store.Verify(persisted,password),"Recovered credential missing or old credential remains in active backup");
            Check(persisted.Salt!=current.Salt&&persisted.PasswordHash!=current.PasswordHash,"Recovered password retained old salt or hash");
            Check(System.Text.Json.Nodes.JsonNode.DeepEquals(WithoutPassword(original[i]),WithoutPassword(bytes)),"Recovery changed unrelated settings or backup permissions");
        }
        Check(File.ReadAllBytes(recoverPath).SequenceEqual(File.ReadAllBytes(Store.MirrorPath(recoverPath))),"Primary/mirror differ after recovery");
        File.WriteAllText(recoverPath,"{invalid");
        var repaired=Store.LoadFrom(recoverPath,out var repairedFromMirror);
        Check(repairedFromMirror&&Store.Verify(repaired,newPassword)&&!Store.Verify(repaired,password),"Mirror repair resurrected old password");
        Console.WriteLine("PASS: password recovery auth success, denial/cancel, validation, salt rotation, full settings and backup preservation, mirror reload");
    }
    finally { Directory.Delete(recoveryDir,true); }
    Console.WriteLine("PASS: settings persistence, schema migration, current mirror, pre-update backup, corruption recovery and fail-closed handling");
}
else throw new ArgumentException("Unknown test mode.");
