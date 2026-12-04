using System.Diagnostics;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Xml;

namespace YtmCompanion;

// Best-effort local Word print-layout rendering. No original file path is passed to Office.
// The worker is a separate process so a stalled Office call cannot hang the companion.
internal static class WordPageRenderer
{
    private const int Limit=32*1024*1024;
    private static string Work(string id)=>Path.Combine(Store.Folder,"preview-work-"+id);
    private static bool Id(string id)=>Regex.IsMatch(id,@"\A[0-9a-f]{32}\z");
    private static bool WordRunning()
    {
        using var current=Process.GetCurrentProcess();
        var processes=Process.GetProcessesByName("WINWORD");
        try{return processes.Any(p=>p.SessionId==current.SessionId);}
        finally{foreach(var p in processes)p.Dispose();}
    }
    // Do not open a package with active objects, external relationships, or arbitrary field commands.
    // Ordinary hyperlinks and complex/unknown fields deliberately use the inert fallback viewer.
    internal static bool CanRender(Stream stream)
    {
        try
        {
            using var zip=new ZipArchive(stream,ZipArchiveMode.Read,true);
            if(zip.Entries.Count>3000||zip.GetEntry("word/document.xml")==null)return false;
            long expanded=0;
            foreach(var entry in zip.Entries)
            {
                var name=entry.FullName;
                if(name.StartsWith('/')||name.Contains('\\')||name.Split('/').Contains("..")||
                   Regex.IsMatch(name,@"(?:vbaProject|vbaData|activeX|embeddings/|customUI/|attachedTemplate)",RegexOptions.IgnoreCase))return false;
                expanded+=entry.Length;if(expanded>96L*1024*1024)return false;
                if(!name.EndsWith(".xml",StringComparison.OrdinalIgnoreCase)&&!name.EndsWith(".rels",StringComparison.OrdinalIgnoreCase))continue;
                if(entry.Length>8*1024*1024)return false;
                using var input=entry.Open();
                using var r=XmlReader.Create(input,new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=8*1024*1024});
                while(r.Read())
                {
                    if(r.NodeType!=XmlNodeType.Element)continue;
                    if(r.LocalName=="Relationship"&&(string.Equals(r.GetAttribute("TargetMode"),"External",StringComparison.OrdinalIgnoreCase)||
                       (r.GetAttribute("Target")??"").Contains(':')|| (r.GetAttribute("Type")??"").EndsWith("/attachedTemplate",StringComparison.OrdinalIgnoreCase)))return false;
                    if(r.LocalName is "altChunk" or "object" or "control" or "instrText" or "fldSimple" or "fldChar" or "attachedTemplate" or "mailMerge" or "subDoc")return false;
                    if(r.LocalName=="Override"&&(r.GetAttribute("ContentType")??"").Contains("macroEnabled",StringComparison.OrdinalIgnoreCase))return false;
                }
            }
            return true;
        }
        catch{return false;}
        finally{stream.Position=0;}
    }
    internal static async Task<byte[]?> Render(byte[] bytes,CancellationToken ct)
    {
        if(bytes.Length>Limit||!OperatingSystem.IsWindows())return null;
        try
        {
            if(WordRunning()||Type.GetTypeFromProgID("Word.Application")==null)return null;
            using var source=new MemoryStream(bytes,false);
            if(!CanRender(source))return null;
        }catch{return null;}
        string id=Guid.NewGuid().ToString("N"),dir=Work(id);
        Process? worker=null;
        try
        {
            Directory.CreateDirectory(dir);
            await File.WriteAllBytesAsync(Path.Combine(dir,"source.docx"),bytes,ct);
            var start=new ProcessStartInfo(Environment.ProcessPath??throw new IOException()){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden};
            start.ArgumentList.Add("--word-preview-worker");start.ArgumentList.Add(id);
            worker=Process.Start(start);if(worker==null)return null;
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);timeout.CancelAfter(TimeSpan.FromSeconds(15));
            await worker.WaitForExitAsync(timeout.Token);
            var output=Path.Combine(dir,"preview.pdf");
            if(worker.ExitCode!=0||!File.Exists(output)||new FileInfo(output).Length>Limit)return null;
            return await File.ReadAllBytesAsync(output,ct);
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
        catch{return null;}
        finally
        {
            if(worker!=null){try{if(!worker.HasExited){worker.Kill();worker.WaitForExit(1000);}}catch{}worker.Dispose();}
            // Only our random, dedicated work directory; never a source directory.
            try{if(Directory.Exists(dir))Directory.Delete(dir,true);}catch{}
        }
    }
    private static bool NewlyStartedWord(DateTime start)
    {
        using var current=Process.GetCurrentProcess();
        var processes=Process.GetProcessesByName("WINWORD");
        try
        {
            var inSession=processes.Where(p=>p.SessionId==current.SessionId).ToArray();
            return inSession.Length==1&&inSession[0].StartTime.ToUniversalTime()>=start.AddSeconds(-1);
        }
        finally{foreach(var p in processes)p.Dispose();}
    }
    internal static int RunWorker(string id)
    {
        if(!Id(id))return 1;
        string dir=Work(id),input=Path.Combine(dir,"source.docx"),output=Path.Combine(dir,"preview.pdf");
        object? appObject=null,docsObject=null,docObject=null;bool own=false;
        try
        {
            if(!File.Exists(input)||File.Exists(output)||WordRunning())return 1;
            using(var stream=File.OpenRead(input)){if(stream.Length>Limit||!CanRender(stream))return 1;}
            var type=Type.GetTypeFromProgID("Word.Application");if(type==null)return 1;
            var start=DateTime.UtcNow;
            appObject=Activator.CreateInstance(type);if(appObject==null)return 1;
            dynamic app=appObject;
            // Never hide, close or alter an existing interactive Word instance.
            if(Convert.ToBoolean(app.Visible)||!NewlyStartedWord(start))return 1;
            docsObject=app.Documents;dynamic docs=docsObject;
            if(Convert.ToInt32(docs.Count)!=0)return 1;
            own=true;
            app.AutomationSecurity=3; // msoAutomationSecurityForceDisable
            app.DisplayAlerts=0;
            app.Visible=false;
            docObject=docs.Open(FileName:input,ConfirmConversions:false,ReadOnly:true,AddToRecentFiles:false,Visible:false,OpenAndRepair:false,NoEncodingDialog:true);
            dynamic doc=docObject;
            doc.ExportAsFixedFormat(OutputFileName:output,ExportFormat:17,OpenAfterExport:false,IncludeDocProps:false,DocStructureTags:false);
            return File.Exists(output)?0:1;
        }
        catch{return 1;}
        finally
        {
            if(docObject!=null){try{((dynamic)docObject).Close(0);}catch{}try{Marshal.FinalReleaseComObject(docObject);}catch{}}
            if(own&&appObject!=null&&docsObject!=null){try{if(!Convert.ToBoolean(((dynamic)appObject).Visible)&&Convert.ToInt32(((dynamic)docsObject).Count)==0)((dynamic)appObject).Quit(0);}catch{}}
            if(docsObject!=null)try{Marshal.FinalReleaseComObject(docsObject);}catch{}
            if(appObject!=null)try{Marshal.FinalReleaseComObject(appObject);}catch{}
        }
    }
}
