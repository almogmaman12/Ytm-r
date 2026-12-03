using System.Diagnostics;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;

namespace YtmCompanion;

internal sealed record PermissionReview(string InstalledVersion, string ReleaseVersion, string ArchiveSha256, string Details, string InstalledManifestSha256);

internal sealed class ExtensionUpdater
{
    public const string Waiting = "Waiting for Chrome to close fully";
    public const string NoRelease = "No accessible signed extension release yet";
    private const string Release = "https://github.com/almogmaman12/Ytm-r/releases/latest/download/";
    private static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(60) };

    internal static bool ChromeOpen()
    {
        var processes = Process.GetProcessesByName("chrome");
        try { return processes.Length > 0; }
        finally { foreach (var p in processes) p.Dispose(); }
    }

    private static void RejectLinks(string path)
    {
        for (DirectoryInfo? p = new DirectoryInfo(path); p != null; p = p.Parent)
            if (p.Exists && (p.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("Linked or redirected directories are not supported.");
    }

    public static string ValidateFolder(string folder)
    {
        if (!Path.IsPathFullyQualified(folder)) throw new ArgumentException("Select an absolute extension folder.");
        var full = Path.TrimEndingDirectorySeparator(Path.GetFullPath(folder));
        RejectLinks(full);
        if (!Directory.Exists(full) || Path.GetDirectoryName(full) == null) throw new InvalidDataException("Extension folder not found.");
        var manifest = Path.Combine(full, "manifest.json");
        if (!File.Exists(manifest) || (File.GetAttributes(manifest) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("Extension manifest not found.");
        using var doc = JsonDocument.Parse(File.ReadAllBytes(manifest));
        if (doc.RootElement.GetProperty("name").GetString() != "Tab Helper" || doc.RootElement.GetProperty("manifest_version").GetInt32() != 3)
            throw new InvalidDataException("Choose the existing YTM Remote Tab Helper extension folder.");
        return full;
    }

    private static bool AllowedDownload(Uri u) => u.Scheme == "https" && u.IsDefaultPort && string.IsNullOrEmpty(u.UserInfo) &&
        (u.Host.Equals("github.com", StringComparison.OrdinalIgnoreCase) &&
         u.AbsolutePath.StartsWith("/almogmaman12/Ytm-r/releases/", StringComparison.OrdinalIgnoreCase) ||
         u.Host.Equals("release-assets.githubusercontent.com", StringComparison.OrdinalIgnoreCase) ||
         u.Host.Equals("objects.githubusercontent.com", StringComparison.OrdinalIgnoreCase));

    private static Task<byte[]> Download(string file,int limit)=>DownloadAt(Release,file,limit);
    private static async Task<byte[]> DownloadAt(string release,string file, int limit)
    {
        var uri = new Uri(release + file);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        for (int i = 0; i < 5; i++)
        {
            if (!AllowedDownload(uri)) throw new InvalidDataException("Untrusted release URL.");
            using var res = await Http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if ((int)res.StatusCode is >= 300 and < 400)
            {
                var location = res.Headers.Location ?? throw new InvalidDataException("Missing redirect.");
                uri = location.IsAbsoluteUri ? location : new Uri(uri, location);
                continue;
            }
            res.EnsureSuccessStatusCode();
            if (res.Content.Headers.ContentLength > limit) throw new InvalidDataException("Release file too large.");
            using var input = await res.Content.ReadAsStreamAsync(timeout.Token);
            using var output = new MemoryStream();
            var buffer = new byte[16384];
            int read;
            while ((read = await input.ReadAsync(buffer.AsMemory(), timeout.Token)) > 0)
            {
                if (output.Length + read > limit) throw new InvalidDataException("Release file too large.");
                output.Write(buffer, 0, read);
            }
            return output.ToArray();
        }
        throw new InvalidDataException("Too many redirects.");
    }

    private static JsonElement Manifest(string folder)
    {
        using var document = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(folder, "manifest.json")));
        return document.RootElement.Clone();
    }

    // Compare JSON values rather than serialization order. Only known cosmetic
    // fields and ordering of permission sets may differ without review.
    private static readonly HashSet<string> Cosmetic = new(StringComparer.Ordinal)
    { "version", "version_name", "description", "short_name", "icons" };
    private static readonly HashSet<string> PermissionSets = new(StringComparer.Ordinal)
    { "permissions", "optional_permissions", "host_permissions", "optional_host_permissions" };
    private static Dictionary<string,JsonElement> Properties(JsonElement value) =>
        value.EnumerateObject().ToDictionary(p => p.Name, p => p.Value, StringComparer.Ordinal);
    private static bool EqualJson(JsonElement a, JsonElement b)
    {
        if (a.ValueKind != b.ValueKind) return false;
        switch (a.ValueKind)
        {
            case JsonValueKind.Object:
                var x = Properties(a); var y = Properties(b);
                return x.Count == y.Count && x.All(p => y.TryGetValue(p.Key, out var v) && EqualJson(p.Value,v));
            case JsonValueKind.Array:
                return a.GetArrayLength() == b.GetArrayLength() &&
                    a.EnumerateArray().Zip(b.EnumerateArray()).All(p => EqualJson(p.First,p.Second));
            case JsonValueKind.String: return a.GetString() == b.GetString();
            case JsonValueKind.Number: return a.GetRawText() == b.GetRawText();
            default: return a.GetRawText() == b.GetRawText();
        }
    }
    private static HashSet<string> ReadPermissionSet(Dictionary<string,JsonElement> fields,string name)
    {
        if (!fields.TryGetValue(name,out var value)) return new(StringComparer.Ordinal);
        if (value.ValueKind != JsonValueKind.Array) throw new InvalidDataException("Invalid permission declaration.");
        var result = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in value.EnumerateArray())
            if (item.ValueKind != JsonValueKind.String || !result.Add(item.GetString()!))
                throw new InvalidDataException("Invalid or duplicate permission declaration.");
        return result;
    }
    private static bool EqualAction(JsonElement a, JsonElement b)
    {
        if (a.ValueKind != JsonValueKind.Object || b.ValueKind != JsonValueKind.Object) return EqualJson(a,b);
        var x=Properties(a); var y=Properties(b);
        foreach(var cosmetic in new[]{"default_title","default_icon"}) { x.Remove(cosmetic);y.Remove(cosmetic); }
        return x.Count==y.Count && x.All(p=>y.TryGetValue(p.Key,out var v)&&EqualJson(p.Value,v));
    }
    internal static string[] ManifestChanges(JsonElement old, JsonElement candidate)
    {
        var a=Properties(old); var b=Properties(candidate);
        var changed=new List<string>();
        foreach(var field in a.Keys.Union(b.Keys,StringComparer.Ordinal).OrderBy(x=>x,StringComparer.Ordinal))
        {
            if(Cosmetic.Contains(field))continue;
            bool equal;
            if(PermissionSets.Contains(field))
                equal=ReadPermissionSet(a,field).SetEquals(ReadPermissionSet(b,field));
            else
                equal=a.TryGetValue(field,out var x)&&b.TryGetValue(field,out var y)&&
                    (field=="action"?EqualAction(x,y):EqualJson(x,y));
            if(!equal)changed.Add(field);
        }
        return changed.ToArray();
    }

    private static PermissionReview BuildPermissionReview(JsonElement old, JsonElement candidate,
        string[] changes, Version installed, Version next, byte[] hash)
    {
        var a = Properties(old); var b = Properties(candidate);
        var lines = new List<string>();
        foreach (var field in changes)
        {
            var before = ReadPermissionSet(a,field); var after = ReadPermissionSet(b,field);
            lines.Add(field + ":");
            foreach (var value in after.Except(before,StringComparer.Ordinal).OrderBy(x=>x,StringComparer.Ordinal))
                lines.Add("  ADD " + JsonSerializer.Serialize(value));
            foreach (var value in before.Except(after,StringComparer.Ordinal).OrderBy(x=>x,StringComparer.Ordinal))
                lines.Add("  REMOVE " + JsonSerializer.Serialize(value));
            lines.Add("");
        }
        var details = string.Join(Environment.NewLine,lines);
        if (details.Length > 12000) throw new InvalidDataException("Permission changes too large to review here.");
        return new(installed.ToString(),next.ToString(),Convert.ToHexString(hash),details,Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(old.GetRawText()))));
    }

    private static void Extract(byte[] data, string destination)
    {
        using var zip = new ZipArchive(new MemoryStream(data, false), ZipArchiveMode.Read);
        if (zip.Entries.Count > 500) throw new InvalidDataException("Too many release entries.");
        long total = 0;
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var e in zip.Entries)
        {
            var name = e.FullName.Replace('\\', '/');
            if (name.EndsWith('/')) continue;
            if (name.Length > 200 || name.Split('/').Any(p => p.Length == 0 || p is "." or ".." ||
                p.EndsWith('.') || p.EndsWith(' ') || p.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                System.Text.RegularExpressions.Regex.IsMatch(p, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) ||
                !names.Add(name) || ((e.ExternalAttributes >> 16) & 0xF000) == 0xA000)
                throw new InvalidDataException("Invalid archive entry.");
            var target = Path.GetFullPath(Path.Combine(destination, name));
            if (!target.StartsWith(destination + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Archive entry escapes destination.");
            total += e.Length;
            if (total > 16 * 1024 * 1024 || e.Length > 8 * 1024 * 1024)
                throw new InvalidDataException("Unpacked release too large.");
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            using var input = e.Open();
            using var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None);
            var buf = new byte[16384]; long written = 0; int n;
            while ((n = input.Read(buf, 0, buf.Length)) > 0)
            {
                written += n;
                if (written > e.Length) throw new InvalidDataException("Unexpected archive length.");
                output.Write(buf, 0, n);
            }
            if (written != e.Length) throw new InvalidDataException("Incomplete archive entry.");
        }
    }

    // Hash the entire bounded tree, including unexpected files. Never follow links.
    internal static Dictionary<string,string> FingerprintTree(string root)
    {
        RejectLinks(root);
        var result=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        long total=0;int count=0;
        void Walk(string dir,int depth)
        {
            if(depth>24)throw new InvalidDataException("Directory nesting too deep.");
            foreach(var path in Directory.EnumerateFileSystemEntries(dir))
            {
                if(++count>1000)throw new InvalidDataException("Too many extension entries.");
                var attrs=File.GetAttributes(path);
                if((attrs&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException("Linked extension entry.");
                if((attrs&FileAttributes.Directory)!=0){Walk(path,depth+1);continue;}
                using var input=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read);
                total+=input.Length;if(total>32*1024*1024||input.Length>8*1024*1024)throw new InvalidDataException("Extension tree too large.");
                result.Add(Path.GetRelativePath(root,path),Convert.ToHexString(SHA256.HashData(input)));
            }
        }
        Walk(root,0);return result;
    }
    internal static bool SameTree(Dictionary<string,string> expected,Dictionary<string,string> actual)
        =>expected.Count==actual.Count&&expected.All(x=>actual.TryGetValue(x.Key,out var hash)&&hash==x.Value);

    internal async Task<string> VerifyInstalledAsync(Settings settings)
    {
        var folder=ValidateFolder(settings.ExtensionFolder);
        var version=InstalledVersion(folder)??throw new InvalidDataException("Installed version unavailable.");
        if(!System.Text.RegularExpressions.Regex.IsMatch(version,@"\A\d{1,5}(\.\d{1,5}){1,3}\z"))throw new InvalidDataException("Invalid version.");
        var url="https://github.com/almogmaman12/Ytm-r/releases/download/extension-v"+version+"/";
        return await VerifyInstalledCoreAsync(folder,settings.EffectivePublicKey,version,(file,limit)=>DownloadAt(url,file,limit));
    }
    internal static async Task<string> VerifyInstalledCoreAsync(string folder,string publicKey,string version,Func<string,int,Task<byte[]>> download)
    {
        folder=ValidateFolder(folder);
        using var key=ECDsa.Create();key.ImportFromPem(publicKey);
        if(key.ExportParameters(false).Curve.Oid.Value!="1.2.840.10045.3.1.7")throw new InvalidDataException("Invalid publisher key.");
        byte[] meta,sig;
        try{meta=await download("extension-release.json",8192);sig=await download("extension-release.sig",128);}
        catch(HttpRequestException e) when(e.StatusCode==System.Net.HttpStatusCode.NotFound){return "No signed reference for installed version.";}
        if(!key.VerifyData(meta,sig,HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation))throw new InvalidDataException("Invalid signature.");
        using var doc=JsonDocument.Parse(meta);var m=doc.RootElement;
        if(m.GetProperty("format").GetInt32()!=1||m.GetProperty("product").GetString()!="YTM Remote extension"||m.GetProperty("version").GetString()!=version)throw new InvalidDataException("Wrong signed reference.");
        var zip=await download("extension.zip",8*1024*1024);
        if(!CryptographicOperations.FixedTimeEquals(SHA256.HashData(zip),Convert.FromHexString(m.GetProperty("sha256").GetString()!)))throw new InvalidDataException("Invalid archive hash.");
        var stage=Path.Combine(Path.GetDirectoryName(folder)!,".ytmr-verify-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(stage);
        try
        {
            Extract(zip,stage);
            return SameTree(FingerprintTree(stage),FingerprintTree(folder))?"Verified: all installed files match signed "+version+".":"Mismatch: installed files differ from signed "+version+". No files changed.";
        }
        finally{if(Directory.Exists(stage))Directory.Delete(stage,true);}
    }

    // Only backups explicitly marked by this updater are eligible. Preserve three newest
    // managed copies and every copy newer than seven days; legacy/unmarked copies stay untouched.
    internal static int CleanupBackups(string extensionFolder,DateTime utcNow)
    {
        var folder=ValidateFolder(extensionFolder);var parent=Path.GetDirectoryName(folder)!;
        var prefix=Path.GetFileName(folder)+".ytmr-backup-";
        var managed=new List<(string dir,string marker,DateTime created)>();
        foreach(var dir in Directory.EnumerateDirectories(parent))
        {
            string name=Path.GetFileName(dir);
            if(!name.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))continue;
            var suffix=name[prefix.Length..];
            if(!System.Text.RegularExpressions.Regex.IsMatch(suffix,@"\A\d{14}-[0-9a-f]{8}\z"))continue;
            if(!DateTime.TryParseExact(suffix[..14],"yyyyMMddHHmmss",System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.AssumeUniversal|System.Globalization.DateTimeStyles.AdjustToUniversal,out var created))continue;
            string marker=dir+".ytmr-managed";
            try
            {
                if(!File.Exists(marker)||(File.GetAttributes(marker)&FileAttributes.ReparsePoint)!=0||new FileInfo(marker).Length>100||File.ReadAllText(marker)!="YTM Remote managed extension backup v1")continue;
                _=FingerprintTree(ValidateFolder(dir));
                managed.Add((dir,marker,created));
            }catch{}
        }
        int removed=0;
        foreach(var item in managed.OrderByDescending(x=>x.created).Skip(3))
        {
            if(utcNow-item.created<TimeSpan.FromDays(7))continue;
            try{_=FingerprintTree(ValidateFolder(item.dir));Directory.Delete(item.dir,true);File.Delete(item.marker);removed++;}catch{}
        }
        return removed;
    }

    internal const string RestoredAfterFailure="Installation failed validation; previous extension restored.";
    internal static void ReplaceVerified(string folder,string stage,string backup,Dictionary<string,string> expected,Action<string>? afterMove=null)
    {
        var previous=FingerprintTree(folder);
        Directory.Move(folder,backup);
        try
        {
            Directory.Move(stage,folder);
            afterMove?.Invoke(folder); // isolated fault-injection test seam
            if(!SameTree(expected,FingerprintTree(folder)))throw new InvalidDataException("Post-install integrity check failed.");
        }
        catch
        {
            // Retain the failed candidate for inspection, and recover the exact previous tree.
            // Never overwrite an unexpected directory or remove the last recovery copy.
            if(!SameTree(previous,FingerprintTree(backup)))throw new InvalidDataException("Previous backup changed; manual recovery required.");
            if(Directory.Exists(folder))
            {
                RejectLinks(folder);
                Directory.Move(folder,folder+".ytmr-failed-"+Guid.NewGuid().ToString("N"));
            }
            Directory.Move(backup,folder);
            if(!SameTree(previous,FingerprintTree(folder)))throw new InvalidDataException("Recovery validation failed.");
            throw new InvalidDataException(RestoredAfterFailure);
        }
        try{File.WriteAllText(backup+".ytmr-managed","YTM Remote managed extension backup v1");}catch{}
    }

    public static string? InstalledVersion(string folder)
    {
        try { return Version.Parse(Manifest(ValidateFolder(folder)).GetProperty("version").GetString()!).ToString(); }
        catch { return null; }
    }

    public Task<string> CheckAsync(Settings settings, Func<PermissionReview,bool>? review = null,
        Action<PermissionReview>? preview = null, Action<string>? latest = null,
        PermissionReview? expectedReview = null, Func<Task<bool>>? beforeInstall = null) =>
        CheckCoreAsync(settings.ExtensionFolder, settings.EffectivePublicKey, Download, ChromeOpen, review, preview, latest, expectedReview, beforeInstall);

    // Internal test seam: production uses only the built-in release origin and real Chrome process check.
    internal Task<string> RollbackAsync(Settings settings,string version,Action<PermissionReview>? preview=null,PermissionReview? expectedReview=null,Func<Task<bool>>? beforeInstall=null)
    {
        if(!System.Text.RegularExpressions.Regex.IsMatch(version,@"\A\d{1,5}(\.\d{1,5}){1,3}\z")||!Version.TryParse(version,out var target)||target.ToString()!=version)
            throw new ArgumentException("Invalid rollback version.");
        var url="https://github.com/almogmaman12/Ytm-r/releases/download/extension-v"+version+"/";
        return CheckCoreAsync(settings.ExtensionFolder,settings.EffectivePublicKey,(file,limit)=>DownloadAt(url,file,limit),
            ChromeOpen,expectedReview==null?null:_=>true,preview,null,expectedReview,beforeInstall,target);
    }

    internal static async Task<string> CheckCoreAsync(string extensionFolder, string publicKey,
        Func<string,int,Task<byte[]>> download, Func<bool> chromeOpen, Func<PermissionReview,bool>? review = null,
        Action<PermissionReview>? preview = null, Action<string>? latest = null,
        PermissionReview? expectedReview = null, Func<Task<bool>>? beforeInstall = null, Version? rollbackTarget = null)
    {
        var folder = ValidateFolder(extensionFolder);
        if (preview == null && beforeInstall == null && chromeOpen()) return Waiting;
        using var key = ECDsa.Create();
        key.ImportFromPem(publicKey);
        if (key.ExportParameters(false).Curve.Oid.Value != "1.2.840.10045.3.1.7") throw new InvalidDataException("Invalid publisher key.");
        byte[] manifestBytes;
        try { manifestBytes = await download("extension-release.json", 8192); }
        catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound)
        { return NoRelease; }
        var signature = await download("extension-release.sig", 128);
        if (!key.VerifyData(manifestBytes, signature, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation))
            throw new InvalidDataException("Release signature invalid.");
        using var release = JsonDocument.Parse(manifestBytes);
        var meta = release.RootElement;
        if (meta.GetProperty("format").GetInt32() != 1 || meta.GetProperty("product").GetString() != "YTM Remote extension")
            throw new InvalidDataException("Wrong release type.");
        var old = Manifest(folder);
        var installed = Version.Parse(old.GetProperty("version").GetString()!);
        var next = Version.Parse(meta.GetProperty("version").GetString()!);
        latest?.Invoke(next.ToString());
        if(rollbackTarget!=null)
        {
            if(next!=rollbackTarget||next>=installed)throw new InvalidDataException("Rollback requires the exact older signed release.");
        }
        else if (next <= installed) return "Extension up to date (" + installed + ")";
        var zip = await download("extension.zip", 8 * 1024 * 1024);
        var expected = Convert.FromHexString(meta.GetProperty("sha256").GetString()!);
        if (!CryptographicOperations.FixedTimeEquals(SHA256.HashData(zip), expected))
            throw new InvalidDataException("Release archive hash mismatch.");

        var parent = Path.GetDirectoryName(folder)!;
        var stage = Path.Combine(parent, ".ytmr-stage-" + Guid.NewGuid().ToString("N"));
        var backup = Path.Combine(parent, Path.GetFileName(folder) + ".ytmr-backup-" + DateTime.UtcNow.ToString("yyyyMMddHHmmss") + "-" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(stage);
        try
        {
            Extract(zip, stage);
            var candidate = Manifest(stage);
            if (Version.Parse(candidate.GetProperty("version").GetString()!) != next)
                throw new InvalidDataException("Archive manifest version does not match signed release.");
            var changes = ManifestChanges(old,candidate);
            if (changes.All(PermissionSets.Contains))
            {
                var verified = BuildPermissionReview(old,candidate,changes,installed,next,expected);
                if (preview != null)
                {
                    preview(verified);
                    return "Signed extension " + next + " available; review before installing.";
                }
                if (expectedReview != null && verified != expectedReview)
                    return "Release or installed manifest changed; check and review again.";
            }
            else if (expectedReview != null)
                return "Manifest capabilities changed. Review in Chrome required.";
            if (changes.Length > 0)
            {
                // Display only known field names, never manifest contents or arbitrary text.
                var known = new HashSet<string>(StringComparer.Ordinal)
                { "permissions","optional_permissions","host_permissions","optional_host_permissions",
                  "key","name","manifest_version","background","content_scripts","action","options_ui",
                  "minimum_chrome_version","content_security_policy","externally_connectable",
                  "web_accessible_resources","update_url","incognito" };
                var labels = changes.Select(x=>known.Contains(x)?x:"other manifest field").Distinct().Take(4);
                if (!changes.All(PermissionSets.Contains))
                    return "Manifest capabilities changed: "+string.Join(", ",labels)+". Review in Chrome required.";
                if (review == null)
                    return "Manifest capabilities changed: "+string.Join(", ",labels)+". Choose Review signed update.";
                if (!review(BuildPermissionReview(old,candidate,changes,installed,next,expected)))
                    return "Update declined. Existing extension retained.";
                // Approval is only for this verified archive, never a persistent permission override.
                if (beforeInstall == null && chromeOpen()) return Waiting;
                if (ValidateFolder(folder) != folder || Manifest(folder).GetRawText() != old.GetRawText())
                    return "Extension changed during review; retry later.";
                Directory.Delete(stage,true);
                Directory.CreateDirectory(stage);
                Extract(zip,stage);
            }
            if (beforeInstall != null && !await beforeInstall()) return Waiting;
            if (chromeOpen()) return Waiting;
            if (ValidateFolder(folder) != folder || Manifest(folder).GetRawText() != old.GetRawText())
                return "Extension changed during check; retry later.";
            // Hash a freshly extracted signed archive, then verify the installed tree after the swap.
            Directory.Delete(stage,true);Directory.CreateDirectory(stage);Extract(zip,stage);
            var expectedTree=FingerprintTree(stage);
            if(chromeOpen())return Waiting;
            try{ReplaceVerified(folder,stage,backup,expectedTree);}
            catch(InvalidDataException e) when(e.Message==RestoredAfterFailure){return RestoredAfterFailure;}
            try{CleanupBackups(folder,DateTime.UtcNow);}catch{}
            return "Extension " + next + " installed; backup retained.";
        }
        finally
        {
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
        }
    }
}
