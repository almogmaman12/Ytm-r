using System.Diagnostics;
using System.IO.Compression;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace YtmCompanion;

// Read only properties of an already running Word instance, and only export the
// specifically requested document's in-memory XML when explicitly permitted.
// No Save, SaveAs, activation, selection, keyboard hooks, or Close/Quit calls.
internal static class WordLiveProbe
{
    internal sealed record Result(string State,bool Foreground=false,bool? Dirty=null,byte[]? Snapshot=null,bool SnapshotFailed=false);
    private sealed record Request(string Path,bool Capture);
    private const int MaxXml=48*1024*1024,MaxPackage=32*1024*1024,MaxReply=48*1024*1024;
    private static readonly XNamespace P="http://schemas.microsoft.com/office/2006/xmlPackage";
    private static readonly XNamespace CT="http://schemas.openxmlformats.org/package/2006/content-types";
    private static string PipeName(string id)=>"ytmr-word-live-"+id;
    private static bool ValidId(string id)=>Regex.IsMatch(id,@"\A[0-9a-f]{32}\z");
    [DllImport("oleaut32.dll")]
    private static extern int GetActiveObject(ref Guid clsid,IntPtr reserved,[MarshalAs(UnmanagedType.IUnknown)] out object app);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
    private static int WordCount()
    {
        using var current=Process.GetCurrentProcess();
        var all=Process.GetProcessesByName("WINWORD");
        try{return all.Count(p=>p.SessionId==current.SessionId);}
        finally{foreach(var p in all)p.Dispose();}
    }
    private static bool Match(string actual,string expected)
    {
        try{return Path.IsPathFullyQualified(actual)&&!actual.StartsWith(@"\\")&&
            Path.GetFullPath(actual).Equals(expected,StringComparison.OrdinalIgnoreCase);}
        catch{return false;}
    }
    private static void Release(object? o){if(o!=null)try{if(Marshal.IsComObject(o))Marshal.ReleaseComObject(o);}catch{}}
    internal static byte[] Pack(string flat)
    {
        if(flat.Length>MaxXml)throw new IOException();
        using var reader=XmlReader.Create(new StringReader(flat),new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=MaxXml});
        var package=XDocument.Load(reader,LoadOptions.PreserveWhitespace).Root;
        if(package?.Name!=P+"package")throw new IOException();
        using var output=new MemoryStream();
        var types=new XElement(CT+"Types",new XElement(CT+"Default",new XAttribute("Extension","rels"),new XAttribute("ContentType","application/vnd.openxmlformats-package.relationships+xml")));
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);long total=0;
        using(var zip=new ZipArchive(output,ZipArchiveMode.Create,true))
        {
            foreach(var part in package.Elements())
            {
                if(part.Name!=P+"part"||seen.Count>=3000)throw new IOException();
                var name=(string?)part.Attribute(P+"name");var type=(string?)part.Attribute(P+"contentType");
                if(string.IsNullOrWhiteSpace(name)||!name.StartsWith('/')||name.Length>1024||name.Contains('\\')||name.Contains(':')||
                   string.IsNullOrWhiteSpace(type)||type.Length>256||name[1..].Split('/').Any(s=>s.Length==0||s=="."||s=="..")||
                   name.Contains('%')||name.Equals("/[Content_Types].xml",StringComparison.OrdinalIgnoreCase)||!seen.Add(name))throw new IOException();
                var data=part.Elements().Single();
                byte[] bytes;
                if(data.Name==P+"xmlData")
                {
                    using var memory=new MemoryStream();
                    using(var writer=XmlWriter.Create(memory,new XmlWriterSettings{Encoding=new System.Text.UTF8Encoding(false),Indent=false,CloseOutput=false}))
                        data.Elements().Single().WriteTo(writer);
                    bytes=memory.ToArray();
                }
                else if(data.Name==P+"binaryData")bytes=Convert.FromBase64String(data.Value);
                else throw new IOException();
                total+=bytes.Length;if(total>96L*1024*1024)throw new IOException();
                var entry=zip.CreateEntry(name[1..],CompressionLevel.Fastest);
                entry.LastWriteTime=new DateTimeOffset(2000,1,1,0,0,0,TimeSpan.Zero);
                using(var stream=entry.Open())stream.Write(bytes);
                if(!name.EndsWith(".rels",StringComparison.OrdinalIgnoreCase))types.Add(new XElement(CT+"Override",new XAttribute("PartName",name),new XAttribute("ContentType",type)));
                else if(type!="application/vnd.openxmlformats-package.relationships+xml")throw new IOException();
            }
            if(!seen.Contains("/word/document.xml")||!seen.Contains("/_rels/.rels"))throw new IOException();
            var content=zip.CreateEntry("[Content_Types].xml");content.LastWriteTime=new DateTimeOffset(2000,1,1,0,0,0,TimeSpan.Zero);
            using var contentStream=content.Open();types.Save(contentStream,SaveOptions.DisableFormatting);
        }
        if(output.Length>MaxPackage)throw new IOException();
        output.Position=0;if(!WordPageRenderer.CanRender(output))throw new IOException();
        return output.ToArray();
    }
    private static Result Inspect(Request req)
    {
        object? appObject=null,docsObject=null;
        try
        {
            int count=WordCount();if(count==0)return new("closed");
            var type=Type.GetTypeFromProgID("Word.Application");if(type==null)return new("unknown");
            var clsid=type.GUID;
            if(GetActiveObject(ref clsid,IntPtr.Zero,out var app)<0)return new("unknown");
            appObject=app;dynamic word=app;
            docsObject=word.Documents;dynamic docs=docsObject;
            int n=Convert.ToInt32(docs.Count);if(n>200)return new("unknown");
            for(int i=1;i<=n;i++)
            {
                object? docObject=null,windowsObject=null;
                try
                {
                    docObject=docs[i];dynamic doc=docObject;
                    if(!Match(Convert.ToString(doc.FullName)??"",req.Path))continue;
                    bool dirty=!Convert.ToBoolean(doc.Saved),foreground=false;
                    try
                    {
                        var front=GetForegroundWindow();windowsObject=doc.Windows;dynamic windows=windowsObject;
                        for(int j=1;j<=Math.Min(20,Convert.ToInt32(windows.Count));j++)
                        {
                            object? window=null;try{window=windows[j];var hwnd=new IntPtr(Convert.ToInt64(((dynamic)window).Hwnd));
                                if(front!=IntPtr.Zero&&(hwnd==front||GetAncestor(hwnd,2)==front))foreground=true;}
                            finally{Release(window);}
                        }
                    }catch{}
                    if(!req.Capture||!dirty)return new("open",foreground,dirty);
                    try
                    {
                        string flat=Convert.ToString(doc.WordOpenXML)??"";
                        return new("open",foreground,dirty,Pack(flat));
                    }catch{return new("open",foreground,dirty,null,true);}
                }
                finally{Release(windowsObject);Release(docObject);}
            }
            // ROT can expose only one instance; never claim closed if another
            // instance or protected/online document may not be visible.
            return new("unknown");
        }
        catch{return new("unknown");}
        finally{Release(docsObject);Release(appObject);}
    }
    internal static async Task<Result> Read(string path,bool capture,CancellationToken ct)
    {
        try{if(WordCount()==0)return new("closed");}catch{return new("unknown");}
        string id=Guid.NewGuid().ToString("N");
        using var pipe=new NamedPipeServerStream(PipeName(id),PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous|PipeOptions.CurrentUserOnly);
        Process? worker=null;
        try
        {
            var start=new ProcessStartInfo(Environment.ProcessPath??throw new IOException()){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden};
            start.ArgumentList.Add("--word-live-probe");start.ArgumentList.Add(id);
            worker=Process.Start(start);if(worker==null)return new("unknown");
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);timeout.CancelAfter(TimeSpan.FromSeconds(5));
            await pipe.WaitForConnectionAsync(timeout.Token);
            byte[] request=JsonSerializer.SerializeToUtf8Bytes(new Request(path,capture));
            if(request.Length>131072)throw new IOException();
            await pipe.WriteAsync(BitConverter.GetBytes(request.Length),timeout.Token);
            await pipe.WriteAsync(request,timeout.Token);await pipe.FlushAsync(timeout.Token);
            byte[] header=new byte[4];await pipe.ReadExactlyAsync(header,timeout.Token);
            int length=BitConverter.ToInt32(header);if(length<1||length>MaxReply)throw new IOException();
            byte[] response=new byte[length];await pipe.ReadExactlyAsync(response,timeout.Token);
            return JsonSerializer.Deserialize<Result>(response)??new("unknown");
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
        catch{return new("unknown");}
        finally{if(worker!=null){try{if(!worker.HasExited){worker.Kill();worker.WaitForExit(500);}}catch{}worker.Dispose();}}
    }
    internal static int Run(string id)
    {
        if(!ValidId(id))return 1;
        try
        {
            using var pipe=new NamedPipeClientStream(".",PipeName(id),PipeDirection.InOut,PipeOptions.None);
            pipe.Connect(3000);byte[] header=new byte[4];pipe.ReadExactly(header);
            int length=BitConverter.ToInt32(header);if(length<1||length>131072)return 1;
            byte[] request=new byte[length];pipe.ReadExactly(request);
            var req=JsonSerializer.Deserialize<Request>(request);
            if(req==null||!Path.IsPathFullyQualified(req.Path)||!Path.GetExtension(req.Path).Equals(".docx",StringComparison.OrdinalIgnoreCase))return 1;
            var response=JsonSerializer.SerializeToUtf8Bytes(Inspect(req));if(response.Length>MaxReply)return 1;
            pipe.Write(BitConverter.GetBytes(response.Length));pipe.Write(response);pipe.Flush();return 0;
        }
        catch{return 1;}
    }
}
