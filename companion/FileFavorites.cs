using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace YtmCompanion;

// Only bookmark metadata, never document bytes. DPAPI binds it to this Windows user.
// Each trusted relay/room has its own store. Document read policy is checked separately.
internal sealed class FileFavorites
{
    internal sealed record Bookmark(string Root,string Path);
    private const int Max=100,MaxBytes=1024*1024;
    private static readonly object Gate=new();
    private readonly string path;
    internal FileFavorites(string path){this.path=path;}
    internal static FileFavorites ForRoom(NativeCredentials config, bool watched=false)
    {
        string scope=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(NativeCredentials.NormalizeRelay(config.RelayUrl)+"\n"+config.Token))).ToLowerInvariant();
        return new FileFavorites(Path.Combine(Store.Folder,(watched?"file-watches-":"file-favorites-")+scope+".bin"));
    }
    internal static bool Same(Bookmark a,Bookmark b)=>StringComparer.OrdinalIgnoreCase.Equals(a.Root,b.Root)&&StringComparer.OrdinalIgnoreCase.Equals(a.Path,b.Path);
    private Bookmark[] Load()
    {
        if(!File.Exists(path))return Array.Empty<Bookmark>();
        if(new FileInfo(path).Length>MaxBytes)throw new IOException("Favorite metadata exceeds limit.");
        var plain=ProtectedData.Unprotect(File.ReadAllBytes(path),null,DataProtectionScope.CurrentUser);
        try{
            var rows=JsonSerializer.Deserialize<Bookmark[]>(plain)??throw new InvalidDataException();
            if(rows.Length>Max||rows.Any(x=>x==null||string.IsNullOrEmpty(x.Root)||string.IsNullOrEmpty(x.Path)||x.Root.Length>32767||x.Path.Length>32767))throw new InvalidDataException();
            return rows;
        }finally{CryptographicOperations.ZeroMemory(plain);}
    }
    internal Bookmark[] Read(){lock(Gate)return Load();}
    internal Bookmark[] Set(Bookmark bookmark,bool enabled)
    {
        lock(Gate)
        {
            var rows=Load().ToList();
            bool exists=rows.Any(x=>Same(x,bookmark));
            if(exists==enabled)return rows.ToArray();
            if(enabled){if(rows.Count>=Max)throw new InvalidOperationException("Favorites limit reached.");rows.Add(bookmark);}
            else rows.RemoveAll(x=>Same(x,bookmark));
            var plain=JsonSerializer.SerializeToUtf8Bytes(rows);
            byte[] bytes;
            try{bytes=ProtectedData.Protect(plain,null,DataProtectionScope.CurrentUser);}
            finally{CryptographicOperations.ZeroMemory(plain);}
            if(bytes.Length>MaxBytes)throw new IOException();
            Directory.CreateDirectory(Path.GetDirectoryName(path)??throw new IOException());
            string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
            try{
                using(var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){output.Write(bytes);output.Flush(true);}
                File.Move(temp,path,true);
            }finally{try{if(File.Exists(temp))File.Delete(temp);}catch{}}
            return rows.ToArray();
        }
    }
}

 // Explicit saved-file subscriptions, separate from favorites. The protected
 // store contains only paths; stamps and last-observed changes stay in memory.
internal sealed class FileWatch(FileFavorites store)
{
    private readonly object gate=new();
    private readonly Dictionary<FileFavorites.Bookmark,(long size,long written,long changed)> stamps=new();
    internal FileFavorites.Bookmark[] Read(){lock(gate)return store.Read();}
    internal void Set(FileFavorites.Bookmark bookmark,bool enabled)
    {
        lock(gate)
        {
            var rows=store.Read();
            var existing=rows.FirstOrDefault(x=>FileFavorites.Same(x,bookmark));
            if(enabled)
            {
                if(existing!=null)return;
                if(rows.Length>=25)throw new InvalidOperationException("Watch limit reached (25 files).");
                var stamp=FilePreview.WatchStamp(bookmark.Root,bookmark.Path)??throw new IOException();
                store.Set(bookmark,true);stamps[bookmark]=(stamp.size,stamp.written,0);
            }
            else if(existing!=null){store.Set(existing,false);stamps.Remove(existing);}
        }
    }
    internal void Clear(){lock(gate){foreach(var b in store.Read())store.Set(b,false);stamps.Clear();}}
    internal long LastChanged(FileFavorites.Bookmark bookmark){lock(gate)return stamps.TryGetValue(bookmark,out var s)?s.changed:0;}
    internal int Poll(FileAccessPolicy policy,Dictionary<string,string>? roots=null)
    {
        lock(gate)
        {
            if(!policy.Enabled){stamps.Clear();return 0;}
            roots??=FilePreview.Roots(policy);
            var rows=store.Read();int changed=0;
            foreach(var old in stamps.Keys.ToArray())
                if(!rows.Any(b=>FileFavorites.Same(b,old))||!roots.Values.Contains(old.Root,StringComparer.OrdinalIgnoreCase))stamps.Remove(old);
            foreach(var b in rows)
            {
                if(!roots.Values.Contains(b.Root,StringComparer.OrdinalIgnoreCase))continue;
                var stamp=FilePreview.WatchStamp(b.Root,b.Path);
                if(stamp==null)continue;
                if(!stamps.TryGetValue(b,out var old)){stamps[b]=(stamp.Value.size,stamp.Value.written,0);continue;}
                if(old.size==stamp.Value.size&&old.written==stamp.Value.written)continue;
                stamps[b]=(stamp.Value.size,stamp.Value.written,DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());changed++;
            }
            return changed;
        }
    }
}
