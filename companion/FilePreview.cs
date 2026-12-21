using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;
using Microsoft.Win32.SafeHandles;

namespace YtmCompanion;

// Read-only, bounded, session-local file access. No arbitrary paths are accepted from the phone.
internal sealed record FileAccessPolicy(bool Enabled, bool Documents, bool Downloads, bool UnsavedWord=false);
internal sealed class FilePreview
{
    private const int MaxImage = 1500000, MaxText = 180000, MaxEntries = 1500;
    private const long MaxFile = 32L * 1024 * 1024;
    private readonly Dictionary<string,(string Root,string Path)> entries = new();
    private readonly Dictionary<(string Root,string Path),string> entryIds = new();
    private readonly Func<FileAccessPolicy,Dictionary<string,string>> rootProvider;
    private readonly bool nativeWord;
    private readonly Func<byte[],CancellationToken,Task<WordPageRenderer.Result>> wordRender;
    private readonly FileFavorites? favorites;
    private readonly FileWatch? watch;
    private byte[]? wordHash,wordPdf;
    private string livePath="",liveFingerprint="",liveRevision="";
    private long liveChangedAt;
    private (string Entry,string Revision,string Key,byte[] Hash,DateTime Until)? edit;
    private readonly Func<string,bool,CancellationToken,Task<WordLiveProbe.Result>> liveProbe;
    internal FilePreview(Func<FileAccessPolicy,Dictionary<string,string>>? roots=null,bool nativeWord=true,Func<byte[],CancellationToken,Task<WordPageRenderer.Result>>? wordRender=null,FileFavorites? favorites=null,Func<string,bool,CancellationToken,Task<WordLiveProbe.Result>>? liveProbe=null,FileWatch? watch=null) { rootProvider=roots??Roots;this.nativeWord=nativeWord;this.wordRender=wordRender??WordPageRenderer.Render;this.favorites=favorites;this.liveProbe=liveProbe??WordLiveProbe.Read;this.watch=watch; }
    private void ClearEntries(){entries.Clear();entryIds.Clear();ClearLive();edit=null;}
    internal void ClearLive(){wordHash=null;wordPdf=null;livePath="";liveFingerprint="";liveRevision="";liveChangedAt=0;}
    private static readonly HashSet<string> Extensions = new(StringComparer.OrdinalIgnoreCase)
        {".docx",".xlsx",".pptx",".txt",".pdf",".png",".jpg",".jpeg",".gif",".webp"};
    private static string Field(JsonElement m,string key) => m.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
    private static int Number(JsonElement m,string key) => m.TryGetProperty(key,out var v)&&v.TryGetInt32(out var i)?i:0;
    internal static Dictionary<string,string> Roots(FileAccessPolicy p)
    {
        var roots=new Dictionary<string,string>{{"desktop",Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)}};
        if(p.Documents)roots["documents"]=Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        if(p.Downloads)roots["downloads"]=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Downloads");
        return roots.Where(x=>!string.IsNullOrWhiteSpace(x.Value)&&Directory.Exists(x.Value)).ToDictionary(x=>x.Key,x=>Path.GetFullPath(x.Value));
    }
    internal static bool SafePath(string root,string path)
    {
        try
        {
            root=Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
            path=Path.GetFullPath(path);
            if(root.StartsWith(@"\\",StringComparison.Ordinal)||path.StartsWith(@"\\",StringComparison.Ordinal)||path.Length<3||path[1]!=':'||path[2]!='\\'||path[3..].Contains(':'))return false;
            if(!path.Equals(root,StringComparison.OrdinalIgnoreCase)&&!path.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))return false;
            // Reject junctions, symlinks, offline and hidden/system entries, including redirected ancestors.
            for(string? part=path;part!=null;part=Path.GetDirectoryName(part))
            {
                var a=File.GetAttributes(part);
                if((a&(FileAttributes.ReparsePoint|FileAttributes.Offline))!=0)return false;
                if(part.Length>=root.Length&&(a&(FileAttributes.Hidden|FileAttributes.System))!=0)return false;
            }
            return true;
        }
        catch{return false;}
    }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    private static extern uint GetFinalPathNameByHandle(SafeFileHandle handle,StringBuilder path,uint length,uint flags);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true,ExactSpelling=true)]
    private static extern SafeFileHandle CreateFileW(string name,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
    [StructLayout(LayoutKind.Sequential)]
    private struct HandleInfo
    {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created,Accessed,Written;
        public uint VolumeSerial,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
    }
    [DllImport("kernel32.dll",SetLastError=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandle(SafeFileHandle handle,out HandleInfo info);
    private static void VerifyHandle(SafeFileHandle handle,string expected,bool directory)
    {
        if(!GetFileInformationByHandle(handle,out var info))throw new IOException();
        var attr=(FileAttributes)info.Attributes;
        if((attr&(FileAttributes.ReparsePoint|FileAttributes.Offline))!=0||attr.HasFlag(FileAttributes.Directory)!=directory||(!directory&&(info.Links!=1||(attr&(FileAttributes.Hidden|FileAttributes.System))!=0)))throw new IOException();
        var name=new StringBuilder(32768);
        uint n=GetFinalPathNameByHandle(handle,name,(uint)name.Capacity,0);
        string final=name.ToString();
        if(!final.StartsWith(@"\\?\",StringComparison.Ordinal)||final.StartsWith(@"\\?\UNC\",StringComparison.OrdinalIgnoreCase))throw new IOException();
        final=Path.TrimEndingDirectorySeparator(final[4..]);
        if(n==0||n>=name.Capacity||!final.Equals(Path.TrimEndingDirectorySeparator(expected),StringComparison.OrdinalIgnoreCase))throw new IOException();
    }
    // Open ancestors from the drive root downward without following a reparse point.
    // Hold handles without FILE_SHARE_DELETE until enumeration/open completes, so a
    // concurrent rename cannot substitute a junction between validation and access.
    private sealed class DirectoryGuard:IDisposable
    {
        private readonly List<SafeFileHandle> handles=new();
        internal DirectoryGuard(string root,string directory)
        {
            if(!SafePath(root,directory))throw new IOException();
            var paths=new Stack<string>();
            for(string? part=directory;part!=null;part=Path.GetDirectoryName(part))paths.Push(part);
            try
            {
                foreach(var path in paths)
                {
                    var handle=CreateFileW(path,0x80,3,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
                    if(handle.IsInvalid){handle.Dispose();throw new IOException();}
                    handles.Add(handle);
                    VerifyHandle(handle,path,true);
                }
                if(!SafePath(root,directory))throw new IOException();
            }
            catch{Dispose();throw;}
        }
        public void Dispose(){for(int i=handles.Count-1;i>=0;i--)handles[i].Dispose();handles.Clear();}
    }
    private static FileStream OpenRead(string root,string path)
    {
        if(!SafePath(root,path)||!Extensions.Contains(Path.GetExtension(path)))throw new IOException();
        using var guard=new DirectoryGuard(root,Path.GetDirectoryName(path)??throw new IOException());
        // Read-only and no delete access. Sharing read/write permits ordinary open documents.
        var f=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite);
        try
        {
            VerifyHandle(f.SafeFileHandle,path,false);
            if(!SafePath(root,path)||f.Length>MaxFile)throw new IOException();
            return f;
        }
        catch{f.Dispose();throw;}
    }
    internal static (long size,long written)? WatchStamp(string root,string path)
    {
        try{using var f=OpenRead(root,path);return (f.Length,File.GetLastWriteTimeUtc(path).Ticks);}catch{return null;}
    }
    private string Remember(string root,string path)
    {
        if(entryIds.TryGetValue((root,path),out var previous))return previous;
        if(entries.Count>=5000)ClearEntries();
        var id=Guid.NewGuid().ToString("N");entries[id]=(root,path);entryIds[(root,path)]=id;return id;
    }
    private object List(string root,string path,int page,FileFavorites.Bookmark[] bookmarks,FileFavorites.Bookmark[] watched)
    {
        if(!SafePath(root,path)||!Directory.Exists(path)||page<0||page>30)throw new IOException();
        using var guard=new DirectoryGuard(root,path);
        var items=new List<(string Path,bool Folder,long Size,long Modified)>();
        foreach(var child in Directory.EnumerateFileSystemEntries(path).Take(MaxEntries))
        {
            if(!SafePath(root,child))continue;
            try{
                var attr=File.GetAttributes(child);bool dir=attr.HasFlag(FileAttributes.Directory);
                if(!dir&&(!Extensions.Contains(Path.GetExtension(child))||Path.GetFileName(child).StartsWith("~$",StringComparison.Ordinal)))continue;
                var size=dir?0:new FileInfo(child).Length;
                items.Add((child,dir,size, new DateTimeOffset(File.GetLastWriteTimeUtc(child)).ToUnixTimeMilliseconds()));
            }catch{}
        }
        var ordered=items.OrderByDescending(x=>x.Folder).ThenBy(x=>Path.GetFileName(x.Path),StringComparer.CurrentCultureIgnoreCase).ToList();
        return new {kind="list",page,more=ordered.Count>(page+1)*50,limited=items.Count>=MaxEntries,
            items=ordered.Skip(page*50).Take(50).Select(x=>new {id=Remember(root,x.Path),name=Path.GetFileName(x.Path),folder=x.Folder,size=x.Size,modified=x.Modified,ext=x.Folder?"":Path.GetExtension(x.Path).ToLowerInvariant(),favorite=!x.Folder&&bookmarks.Any(b=>FileFavorites.Same(b,new(root,x.Path))),watched=!x.Folder&&watched.Any(b=>FileFavorites.Same(b,new(root,x.Path)))}).ToArray()};
    }
    private object FavoriteList(Dictionary<string,string> roots,FileFavorites.Bookmark[] bookmarks)
    {
        var rows=new List<object>();
        foreach(var b in bookmarks)
        {
            if(!roots.Values.Contains(b.Root,StringComparer.OrdinalIgnoreCase))continue;
            try
            {
                // Revalidate each bookmark on every listing. Never use a saved path
                // to bypass the same read-only checks as an ordinary preview.
                using var input=OpenRead(b.Root,b.Path);
                rows.Add(new {id=Remember(b.Root,b.Path),name=Path.GetFileName(b.Path),folder=false,size=input.Length,
                    modified=new DateTimeOffset(File.GetLastWriteTimeUtc(b.Path)).ToUnixTimeMilliseconds(),ext=Path.GetExtension(b.Path).ToLowerInvariant(),favorite=true,watched=watch?.Read().Any(w=>FileFavorites.Same(w,b))==true});
            }catch{}
        }
        return new {kind="favorites",items=rows.ToArray()};
    }
    private object WatchList(Dictionary<string,string> roots)
    {
        var rows=new List<object>();
        foreach(var b in watch!.Read())
        {
            if(!roots.Values.Contains(b.Root,StringComparer.OrdinalIgnoreCase))continue;
            var stamp=WatchStamp(b.Root,b.Path);if(stamp==null)continue;
            rows.Add(new{id=Remember(b.Root,b.Path),name=Path.GetFileName(b.Path),folder=false,size=stamp.Value.size,modified=new DateTimeOffset(new DateTime(stamp.Value.written,DateTimeKind.Utc)).ToUnixTimeMilliseconds(),ext=Path.GetExtension(b.Path).ToLowerInvariant(),watched=true,changedAt=watch.LastChanged(b)});
        }
        return new{kind="watches",items=rows.ToArray()};
    }
    private static string OfficeText(Stream stream,string ext)
    {
        using var zip=new ZipArchive(stream,ZipArchiveMode.Read,true);
        if(zip.Entries.Count>3000)throw new IOException();
        var output=new StringBuilder();
        var paths=zip.Entries.Where(e=>ext==".docx"?e.FullName=="word/document.xml":ext==".pptx"?Regex.IsMatch(e.FullName,@"^ppt/slides/slide[0-9]+\.xml$"):Regex.IsMatch(e.FullName,@"^xl/(sharedStrings\.xml|worksheets/sheet[0-9]+\.xml)$")).OrderBy(e=>e.FullName,StringComparer.Ordinal).Take(100);
        foreach(var entry in paths)
        {
            if(entry.Length>8*1024*1024)throw new IOException();
            if(ext!=".docx")output.AppendLine(entry.Name);
            using var input=entry.Open();
            using var reader=XmlReader.Create(input,new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=8*1024*1024});
            while(reader.Read()&&output.Length<MaxText)
            {
                if(reader.NodeType==XmlNodeType.Text||reader.NodeType==XmlNodeType.CDATA)output.Append(reader.Value);
                else if(reader.NodeType==XmlNodeType.EndElement&&reader.LocalName is "p" or "row" or "si")output.AppendLine();
                else if(reader.NodeType==XmlNodeType.EndElement&&reader.LocalName is "c" or "tc")output.Append('\t');
            }
            output.AppendLine();
            if(output.Length>=MaxText)break;
        }
        if(output.Length>MaxText)output.Length=MaxText;
        return output.ToString();
    }
    private async Task<object> Preview(string root,string path,int page,CancellationToken ct)
    {
        using var f=OpenRead(root,path);
        var ext=Path.GetExtension(path).ToLowerInvariant();
        ct.ThrowIfCancellationRequested();
        if(ext==".docx")
        {
            if(nativeWord)
            {
                // Use the already validated read-only handle, not a pathname reopened by Word.
                var bytes=new byte[(int)f.Length];await f.ReadExactlyAsync(bytes,ct);
                var hash=SHA256.HashData(bytes);
                if(wordHash==null||!hash.SequenceEqual(wordHash))
                {
                    wordHash=null;wordPdf=null;
                    var rendered=await wordRender(bytes,ct);
                    if(rendered.Pdf==null)return new{error=rendered.Error??WordPageRenderer.Explain(1),exactWord=true};
                    wordHash=hash;wordPdf=rendered.Pdf;
                }
                if(wordPdf!=null)
                {
                    try{using var pdf=new MemoryStream(wordPdf,false);return await RenderPdf(pdf,page,ct);}
                    catch(OperationCanceledException){throw;}
                    catch{wordHash=null;wordPdf=null;return new{error="Word exported the document, but its PDF page could not be displayed.",exactWord=true};}
                }
                return new{error=WordPageRenderer.Explain(1),exactWord=true};
            }
            return WordPreview.Read(f,ct);
        }
        if(ext is ".xlsx" or ".pptx")
            return new{kind="text",text=OfficeText(f,ext),approximate=true};
        if(ext==".txt")
        {
            using var reader=new StreamReader(f,true);var chars=new char[MaxText];
            var n=await reader.ReadBlockAsync(chars.AsMemory(),ct);
            return new{kind="text",text=new string(chars,0,n),approximate=n==MaxText};
        }
        if(ext==".pdf")return await RenderPdf(f,page,ct);
        if(f.Length>MaxImage)throw new IOException();
        var imageBytes=new byte[(int)f.Length];await f.ReadExactlyAsync(imageBytes,ct);
        var mime=ext switch{".png"=>"image/png",".gif"=>"image/gif",".webp"=>"image/webp",_=>"image/jpeg"};
        return new{kind="image",mime,data=Convert.ToBase64String(imageBytes),page=0,pages=1};
    }
    private static async Task<object> RenderPdf(Stream f,int page,CancellationToken ct,bool clamp=false)
    {
            using var source=new Windows.Storage.Streams.InMemoryRandomAccessStream();
            using(var writer=new Windows.Storage.Streams.DataWriter(source.GetOutputStreamAt(0)))
            {
                var buffer=new byte[65536];int n;
                long read=0;while((n=await f.ReadAsync(buffer.AsMemory(),ct))>0){read+=n;if(read>MaxFile)throw new IOException();writer.WriteBytes(buffer[..n]);await writer.StoreAsync();}
                writer.DetachStream();
            }
            source.Seek(0);
            var doc=await Windows.Data.Pdf.PdfDocument.LoadFromStreamAsync(source).AsTask(ct);
            if(clamp&&doc.PageCount>0)page=Math.Clamp(page,0,(int)doc.PageCount-1);
            if(page<0||page>=doc.PageCount)throw new IOException();
            using var pdfPage=doc.GetPage((uint)page);
            using var image=new Windows.Storage.Streams.InMemoryRandomAccessStream();
            var size=pdfPage.Size;
            if(size.Width<=0||size.Height<=0||!double.IsFinite(size.Width)||!double.IsFinite(size.Height))throw new IOException();
            uint width=(uint)Math.Max(1,Math.Min(1600,2200*size.Width/size.Height));
            await pdfPage.RenderToStreamAsync(image,new Windows.Data.Pdf.PdfPageRenderOptions{DestinationWidth=width,BitmapEncoderId=Windows.Graphics.Imaging.BitmapEncoder.JpegEncoderId}).AsTask(ct);
            if(image.Size>MaxImage)throw new IOException();
            using var reader=new Windows.Storage.Streams.DataReader(image.GetInputStreamAt(0));
            var count=await reader.LoadAsync((uint)image.Size);var bytes=new byte[count];reader.ReadBytes(bytes);
            return new{kind="image",mime="image/jpeg",data=Convert.ToBase64String(bytes),page,pages=doc.PageCount,documentPage=true};
    }
    private async Task<object> Live(string root,string path,int page,string revision,FileAccessPolicy policy,CancellationToken ct)
    {
        using var f=OpenRead(root,path);
        bool word=Path.GetExtension(path).Equals(".docx",StringComparison.OrdinalIgnoreCase);
        var presence=word?await liveProbe(path,policy.UnsavedWord,ct):new WordLiveProbe.Result("not_applicable");
        byte[]? bytes=policy.UnsavedWord&&presence.State=="open"&&presence.Dirty==true?presence.Snapshot:null;
        string source=bytes!=null?"unsaved":"saved";
        string fingerprint=bytes!=null?"u:"+Convert.ToHexString(SHA256.HashData(bytes)):"s:"+f.Length+":"+File.GetLastWriteTimeUtc(path).Ticks;
        bool samePath=StringComparer.OrdinalIgnoreCase.Equals(livePath,path);
        if(!samePath||fingerprint!=liveFingerprint)
        {
            liveChangedAt=samePath?DateTimeOffset.UtcNow.ToUnixTimeMilliseconds():0;
            livePath=path;liveFingerprint=fingerprint;liveRevision=Guid.NewGuid().ToString("N");
        }
        object? preview=null;string? error=null;
        if(revision!=liveRevision)
        {
            try
            {
                if(bytes!=null)
                {
                    var hash=SHA256.HashData(bytes);
                    if(wordHash==null||!hash.SequenceEqual(wordHash)||wordPdf==null)
                    {
                        var rendered=await wordRender(bytes,ct);
                        if(rendered.Pdf==null)error=rendered.Error??"Live Word rendering unavailable.";
                        else{wordHash=hash;wordPdf=rendered.Pdf;}
                    }
                    if(error==null&&wordPdf!=null){using var pdf=new MemoryStream(wordPdf,false);preview=await RenderPdf(pdf,page,ct,true);}
                }
                else
                {
                    // A saved file can shrink in page count. Retry page one on failure.
                    preview=await Preview(root,path,page,ct);
                    if(page>0&&JsonSerializer.SerializeToElement(preview).TryGetProperty("error",out _))preview=await Preview(root,path,0,ct);
                }
            }
            catch(OperationCanceledException){throw;}
            catch{error="Could not refresh the document. Retrying.";}
        }
        // A failed snapshot must not masquerade as a current live page.
        return new{kind="live",revision=liveRevision,source,open=presence.State,foreground=presence.Foreground,dirty=presence.Dirty,
            aiExtractSupported=true,unsavedAllowed=policy.UnsavedWord,snapshotFailed=presence.SnapshotFailed,changedAt=liveChangedAt,preview,error};
    }
    internal static bool ValidRequest(string action,string entry,int page)
    {
        bool id=Regex.IsMatch(entry,@"\A[0-9a-f]{32}\z");
        return action switch {"roots" or "favorites" or "watches" or "watch_clear"=>entry.Length==0&&page==0,"favorite_add" or "favorite_remove" or "watch_add" or "watch_remove" or "edit_prepare" or "edit_copy" or "ai_extract" or "ai_authorize"=>id&&page==0,"list"=>page>=0&&page<=30&&(id||entry is "desktop" or "documents" or "downloads"),"preview" or "live"=>id&&page>=0&&page<=10000,_=>false};
    }
    internal async Task<object> Read(JsonElement request,FileAccessPolicy policy,CancellationToken ct)
    {
        if(!policy.Enabled){ClearEntries();return new{error="File access is disabled on Windows."};}
        try
        {
            var roots=rootProvider(policy);var action=Field(request,"action");var id=Field(request,"entry");var page=Number(request,"page");
            if(!request.TryGetProperty("page",out var pageValue)||pageValue.ValueKind!=JsonValueKind.Number||!pageValue.TryGetInt32(out page)||!ValidRequest(action,id,page))throw new IOException();
            if(action=="roots")return new{kind="roots",roots=roots.Keys.ToArray(),favoritesSupported=favorites!=null,watchesSupported=watch!=null,liveSupported=true,editCopySupported=nativeWord,unsavedAllowed=policy.UnsavedWord};
            if(action is "watches" or "watch_add" or "watch_remove" or "watch_clear")
            {
                if(watch==null)return new{error="Update the companion for document notifications."};
                if(action=="watch_clear"){watch.Clear();return WatchList(roots);}
                if(action!="watches")
                {
                    if(!entries.TryGetValue(id,out var target)||!roots.Values.Contains(target.Root,StringComparer.OrdinalIgnoreCase))throw new IOException();
                    ct.ThrowIfCancellationRequested();watch.Set(new(target.Root,target.Path),action=="watch_add");
                }
                return WatchList(roots);
            }
            if(action=="favorites"||action=="favorite_add"||action=="favorite_remove")
            {
                if(favorites==null)return new{error="Update the Windows companion to save favorites."};
                try
                {
                    if(action=="favorites")return FavoriteList(roots,favorites.Read());
                    if(!entries.TryGetValue(id,out var target)||!roots.Values.Contains(target.Root,StringComparer.OrdinalIgnoreCase))throw new IOException();
                    using var input=OpenRead(target.Root,target.Path);
                    ct.ThrowIfCancellationRequested();
                    return FavoriteList(roots,favorites.Set(new(target.Root,target.Path),action=="favorite_add"));
                }
                catch(OperationCanceledException){throw;}
                catch(InvalidOperationException){return new{error="Favorites limit reached (100 files)."};}
                catch{return new{error="Could not save or load favorites. The original files were not changed."};}
            }
            FileFavorites.Bookmark[] bookmarks=Array.Empty<FileFavorites.Bookmark>();
            if(action=="list"){try{bookmarks=favorites?.Read()??bookmarks;}catch{}}
            FileFavorites.Bookmark[] watched=Array.Empty<FileFavorites.Bookmark>();
            if(action=="list"){try{watched=watch?.Read()??watched;}catch{}}
            if(action=="list"&&roots.TryGetValue(id,out var root))return List(root,root,page,bookmarks,watched);
            if(!entries.TryGetValue(id,out var e)||!roots.Values.Contains(e.Root,StringComparer.OrdinalIgnoreCase))throw new IOException();
            if(action=="list")return List(e.Root,e.Path,page,bookmarks,watched);
            if(action=="edit_prepare"||action=="edit_copy")
            {
                if(!nativeWord||!Path.GetExtension(e.Path).Equals(".docx",StringComparison.OrdinalIgnoreCase))return new{error="Only saved Word DOCX files can be edited."};
                return await EditCopy(request,action,id,e.Root,e.Path,ct);
            }
            if(action is "ai_extract" or "ai_authorize")
            {
                bool unsaved=request.TryGetProperty("unsaved",out var useLive)&&useLive.ValueKind==JsonValueKind.True;
                if(action=="ai_extract")return await ExtractAi(e.Root,e.Path,unsaved,policy,ct);
                string mode=Field(request,"mode");
                if(mode is not ("document" or "schedule")||favorites==null||
                   !request.TryGetProperty("consent",out var v)||v.ValueKind!=JsonValueKind.True)
                    throw new IOException();
                if(unsaved&&!policy.UnsavedWord)return new{error="Windows does not allow reading unsaved Word changes."};
                ct.ThrowIfCancellationRequested();
                string? weeklyPrefix=AiWeeklyPrefix(request);
                if(weeklyPrefix!=null)
                {
                    var directory=Path.GetDirectoryName(e.Path)??throw new IOException();
                    if(mode!="schedule"||unsaved||Path.TrimEndingDirectorySeparator(directory).Equals(Path.TrimEndingDirectorySeparator(e.Root),StringComparison.OrdinalIgnoreCase)
                       ||!Path.GetFileName(e.Path).StartsWith(weeklyPrefix,StringComparison.OrdinalIgnoreCase))
                        throw new IOException("Choose a matching DOCX in a dedicated subfolder.");
                }
                // Validate the explicitly selected source and current Windows policy before minting an authorization.
                try{_=await ExtractAi(e.Root,e.Path,unsaved,policy,ct);}
                catch(IOException ex) when(ex.Message=="Unsaved Word content could not be verified.")
                {return new{error="Could not read unsaved changes from Word. Try again or share saved changes only."};}
                catch(IOException)
                {return new{error="Could not read the selected DOCX. Check that the file is available and inside an allowed folder."};}
                string? employee=null,aliases=null;
                if(mode=="schedule")
                {
                    employee=Field(request,"employee").Trim();
                    if(employee.Length is <1 or >80||!employee.Any(char.IsLetter))throw new IOException();
                    request.TryGetProperty("aliases",out var a);aliases=AiWorkSchedule.AliasKey(a);
                }
                var grant=favorites.AuthorizeAi(new(e.Root,e.Path),mode,unsaved,employee,aliases,weeklyPrefix);
                return new{kind="ai_authorized",source=grant.Source,mode};
            }
            if(action=="preview")return await Preview(e.Root,e.Path,page,ct);
            if(action=="live"){
                var revision=Field(request,"revision");if(revision.Length!=0&&!Regex.IsMatch(revision,@"\A[0-9a-f]{32}\z"))throw new IOException();
                return await Live(e.Root,e.Path,page,revision,policy,ct);
            }
            return new{error="Unsupported file request."};
        }
        catch(OperationCanceledException){throw;}
        catch{return new{error="Preview unavailable. The file may be locked, unsupported, too large or outside the allowed folders."};}
    }
    internal static string? AiWeeklyPrefix(JsonElement request)
    {
        if(!request.TryGetProperty("weeklyPrefix",out var value)||value.ValueKind==JsonValueKind.Null)return null;
        if(value.ValueKind!=JsonValueKind.String)throw new IOException();
        var prefix=value.GetString()!.Trim();
        if(prefix.Length==0)return null;
        if(prefix.Length>64||prefix.IndexOfAny(Path.GetInvalidFileNameChars())>=0||prefix.StartsWith("~$",StringComparison.Ordinal)
            ||!prefix.Any(char.IsLetterOrDigit))throw new IOException("Invalid weekly filename prefix.");
        return prefix;
    }

    internal async Task<(AiWorkSchedule.Schedule schedule,string[] warnings)> ExtractWeeklyAi(
        FileFavorites.Bookmark file,FileFavorites.AiGrant grant,FileAccessPolicy policy,CancellationToken ct,DateOnly? today=null)
    {
        if(grant.Mode!="schedule"||grant.Unsaved||grant.WeeklyPrefix is not {} prefix||!policy.Enabled
            ||!rootProvider(policy).Values.Contains(file.Root,StringComparer.OrdinalIgnoreCase))throw new IOException();
        var folder=Path.GetDirectoryName(file.Path)??throw new IOException();
        if(Path.TrimEndingDirectorySeparator(folder).Equals(Path.TrimEndingDirectorySeparator(file.Root),StringComparison.OrdinalIgnoreCase))
            throw new IOException("Choose a dedicated subfolder.");
        using var guard=new DirectoryGuard(file.Root,folder);
        var paths=Directory.EnumerateFileSystemEntries(folder).Take(501).ToArray();
        if(paths.Length>500)throw new IOException("Weekly schedule folder exceeds scanning limit.");
        var matches=paths.Where(p=>Path.GetFileName(p).StartsWith(prefix,StringComparison.OrdinalIgnoreCase)
            &&Path.GetExtension(p).Equals(".docx",StringComparison.OrdinalIgnoreCase)
            &&!Path.GetFileName(p).StartsWith("~$",StringComparison.Ordinal)).Take(9).ToArray();
        if(matches.Length>8)throw new IOException("Too many matching schedules; narrow the filename prefix.");
        DateOnly date=today??DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow,TimeZoneInfo.FindSystemTimeZoneById("Israel Standard Time")).DateTime);
        var options=new List<(DateOnly week,AiDocument.Snapshot item)>();
        foreach(var path in matches)
        {
            ct.ThrowIfCancellationRequested();
            var doc=await ExtractAi(file.Root,path,false,policy,ct);
            var weeks=AiWorkSchedule.WeekAnchors(doc);
            if(weeks.Length!=1)throw new IOException("A matching document did not have one explicit week range.");
            options.Add((weeks[0],doc));
        }
        var docForWeek=AiWorkSchedule.SelectWeekly(options,date);
        var start=AiWorkSchedule.WeekAnchors(docForWeek).Single();
        var (schedule,warnings)=AiWorkSchedule.Parse(docForWeek,grant.Employee!,grant.Aliases!,allowCurrentWeek:false);
        var from=start.ToString("yyyy-MM-dd",System.Globalization.CultureInfo.InvariantCulture);
        var to=start.AddDays(6).ToString("yyyy-MM-dd",System.Globalization.CultureInfo.InvariantCulture);
        if(schedule.shifts.Any(s=>string.CompareOrdinal(s.date,from)<0||string.CompareOrdinal(s.date,to)>0))
            warnings=warnings.Append("ambiguous_shift").Distinct().ToArray();
        return (schedule,warnings);
    }

    internal async Task<AiDocument.Snapshot> ExtractAi(string root,string path,bool unsaved,FileAccessPolicy policy,CancellationToken ct)
    {
        if(!policy.Enabled||!rootProvider(policy).Values.Contains(root,StringComparer.OrdinalIgnoreCase)
            ||!Path.GetExtension(path).Equals(".docx",StringComparison.OrdinalIgnoreCase)
            ||Path.GetFileName(path).StartsWith("~$",StringComparison.Ordinal)
            ||(unsaved&&!policy.UnsavedWord))throw new IOException("Document extraction is not authorized.");
        using var original=OpenRead(root,path);
        if(original.Length>AiDocument.MaxSourceBytes)throw new IOException("Document exceeds the extraction size limit.");
        if(unsaved)
        {
            var live=await liveProbe(path,true,ct);
            if(live.Snapshot is { } snapshot)
            {
                using var memory=new MemoryStream(snapshot,false);
                return AiDocument.Extract(memory);
            }
            if(live.SnapshotFailed||live.State=="unknown"||live.Dirty==true)throw new IOException("Unsaved Word content could not be verified.");
        }
        int length=checked((int)original.Length);
        var bytes=new byte[length];
        await original.ReadExactlyAsync(bytes,ct);
        if(original.Length!=length)throw new IOException("Document changed while reading.");
        using var saved=new MemoryStream(bytes,false);
        return AiDocument.Extract(saved);
    }
    private async Task<object> EditCopy(JsonElement request,string action,string id,string root,string path,CancellationToken ct)
    {
        byte[] bytes;
        using(var input=OpenRead(root,path)){bytes=new byte[(int)input.Length];await input.ReadExactlyAsync(bytes,ct);}
        byte[] hash=SHA256.HashData(bytes);
        using(var source=new MemoryStream(bytes,false)){if(!WordPageRenderer.CanRender(source))return new{error="This Word document contains unsupported or active content. Editing is blocked."};}
        if(action=="edit_prepare"){
            edit=(id,Guid.NewGuid().ToString("N"),Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)),hash,DateTime.UtcNow.AddMinutes(10));
            using var input=new MemoryStream(bytes,false);
            return new{kind="edit_ready",revision=edit.Value.Revision,editKey=edit.Value.Key,text=OfficeText(input,".docx")};
        }
        var session=edit;edit=null;
        string revision=Field(request,"editRevision"),requestId=Field(request,"request");
        if(session==null||session.Value.Entry!=id||session.Value.Revision!=revision||session.Value.Until<DateTime.UtcNow||!CryptographicOperations.FixedTimeEquals(hash,session.Value.Hash))
            return new{error="The edit session expired or the original changed. Reopen the editor; nothing was written."};
        byte[] plain=WordEdit.Decrypt(session.Value.Key,Field(request,"editIv"),Field(request,"editData"),requestId+":"+id+":"+revision);
        byte[]? output;
        try{_=WordEdit.Decode(plain);output=await WordPageRenderer.Edit(bytes,plain,ct);}
        finally{CryptographicOperations.ZeroMemory(plain);}
        if(output==null)return new{error="Word could not apply the edits. The original was not changed."};
        using var guard=new DirectoryGuard(root,Path.GetDirectoryName(path)??throw new IOException());
        using(var original=OpenRead(root,path)){
            byte[] latest=await SHA256.HashDataAsync(original,ct);
            if(!CryptographicOperations.FixedTimeEquals(hash,latest))return new{error="The original changed during editing. No edited copy was saved."};
        }
        ct.ThrowIfCancellationRequested();
        string stem=Path.GetFileNameWithoutExtension(path);if(stem.Length>80)stem=stem[..80];
        string name=stem+" - phone edit "+DateTime.UtcNow.ToString("yyyyMMdd-HHmmss")+"-"+Guid.NewGuid().ToString("N")[..8]+".docx";
        string destination=Path.Combine(Path.GetDirectoryName(path)!,name);
        // CreateNew is intentional: no existing document can be overwritten. Write
        // a unique temporary file first, then rename it only after successful flush.
        string temp=destination+".tmp";
        try{
            using(var result=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,4096,FileOptions.WriteThrough)){await result.WriteAsync(output,ct);result.Flush(true);}
            ct.ThrowIfCancellationRequested();File.Move(temp,destination,false);
        }finally{try{if(File.Exists(temp))File.Delete(temp);}catch{}}
        return new{kind="edit_saved",name,id=Remember(root,destination),modified=new DateTimeOffset(File.GetLastWriteTimeUtc(destination)).ToUnixTimeMilliseconds()};
    }
    // Encrypt each response for the requesting phone's ephemeral P-256 key.
    // The configured relay is still trusted for endpoint authentication; it cannot passively read payloads.
    internal static object[] Seal(string request,string id,string peerKey,object payload)
    {
        using var peer=ECDiffieHellman.Create();
        var input=Convert.FromBase64String(peerKey);peer.ImportSubjectPublicKeyInfo(input,out var consumed);
        if(consumed!=input.Length||peer.KeySize!=256||peer.ExportParameters(false).Curve.Oid.Value!=ECCurve.NamedCurves.nistP256.Oid.Value)throw new CryptographicException();
        using var sender=ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var secret=sender.DeriveRawSecretAgreement(peer.PublicKey);
        var key=SHA256.HashData(secret);CryptographicOperations.ZeroMemory(secret);
        var nonce=RandomNumberGenerator.GetBytes(12);
        var plain=JsonSerializer.SerializeToUtf8Bytes(payload);
        if(plain.Length>3000000)throw new IOException();
        var encrypted=new byte[plain.Length+16];
        try{using var aes=new AesGcm(key,16);aes.Encrypt(nonce,plain,encrypted.AsSpan(0,plain.Length),encrypted.AsSpan(plain.Length),Encoding.UTF8.GetBytes(request));}
        finally{CryptographicOperations.ZeroMemory(key);CryptographicOperations.ZeroMemory(plain);}
        var pub=Convert.ToBase64String(sender.ExportSubjectPublicKeyInfo());
        var iv=Convert.ToBase64String(nonce);int count=(encrypted.Length+29999)/30000;
        return Enumerable.Range(0,count).Select(i=>(object)new{type="files_result",id,index=i,total=count,key=pub,iv,data=Convert.ToBase64String(encrypted,i*30000,Math.Min(30000,encrypted.Length-i*30000))}).ToArray();
    }
}
