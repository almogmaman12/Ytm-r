using System.Diagnostics;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;
using Microsoft.Win32.SafeHandles;

namespace YtmCompanion;

// Word's own PDF export, from an isolated read-only copy. No original pathname
// is passed to Office. The worker is bounded and never kills an Office process.
internal static class WordPageRenderer
{
    private const int Limit=32*1024*1024;
    internal sealed record Result(byte[]? Pdf,string? Error);
    private static string Work(string id)=>Path.Combine(Store.Folder,"preview-work-"+id);
    private static bool Id(string id)=>Regex.IsMatch(id,@"\A[0-9a-f]{32}\z");
    internal static string Explain(int code)=>code switch{
        2=>"Microsoft Word is not available on this PC.",
        3=>"Exact preview blocked: this document contains active content, linked content, unsupported fields, or invalid XML.",
        4=>"Word could not start an isolated preview instance. Close Word if convenient and retry.",
        5=>"Word could not open the temporary document copy.",
        6=>"Word could not export the document to PDF.",
        7=>"The temporary preview file could not be accessed.",
        8=>"Word preview timed out. Retry after Word is ready.",
        _=>"Word could not create an exact preview."
    };
    private static HashSet<int> WordProcesses()
    {
        using var current=Process.GetCurrentProcess();
        var processes=Process.GetProcessesByName("WINWORD");
        try{return processes.Where(p=>p.SessionId==current.SessionId).Select(p=>p.Id).ToHashSet();}
        finally{foreach(var p in processes)p.Dispose();}
    }
    private static bool SafeField(string? instruction)=>instruction!=null&&Regex.IsMatch(instruction,
        @"\A\s*(?:PAGE|NUMPAGES|SECTION|SECTIONPAGES)(?:\s+\\\*\s+(?:MERGEFORMAT|CHARFORMAT|ARABIC|ROMAN|ALPHABETIC))*\s*\z",
        RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
    private static string? Attribute(XElement e,string name)=>e.Attributes().FirstOrDefault(a=>a.Name.LocalName==name)?.Value;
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
                using var reader=XmlReader.Create(input,new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=8*1024*1024});
                var xml=XDocument.Load(reader);
                // Validate the entire complex field, not each split run. Only page/section
                // counters are allowed. Reject nested or unbalanced complex fields.
                StringBuilder? field=null;bool separated=false;
                foreach(var e in xml.Descendants())
                {
                    var local=e.Name.LocalName;
                    if(local=="Relationship"&&(string.Equals(Attribute(e,"TargetMode"),"External",StringComparison.OrdinalIgnoreCase)||
                       (Attribute(e,"Target")??"").Contains(':')||(Attribute(e,"Type")??"").EndsWith("/attachedTemplate",StringComparison.OrdinalIgnoreCase)))return false;
                    if(local is "altChunk" or "object" or "control" or "attachedTemplate" or "mailMerge" or "subDoc")return false;
                    if(local=="Override"&&(Attribute(e,"ContentType")??"").Contains("macroEnabled",StringComparison.OrdinalIgnoreCase))return false;
                    if(local=="fldSimple"&&!SafeField(Attribute(e,"instr")))return false;
                    if(local=="fldChar")
                    {
                        switch(Attribute(e,"fldCharType"))
                        {
                            case "begin":if(field!=null)return false;field=new StringBuilder();separated=false;break;
                            case "separate":if(field==null||separated||!SafeField(field.ToString()))return false;separated=true;break;
                            case "end":if(field==null||!SafeField(field.ToString()))return false;field=null;separated=false;break;
                            default:return false;
                        }
                    }
                    if(local=="instrText")
                    {
                        if(field==null||separated||field.Length+e.Value.Length>256)return false;
                        field.Append(e.Value);
                    }
                    if(local=="delInstrText")return false;
                }
                if(field!=null)return false;
            }
            return true;
        }
        catch{return false;}
        finally{stream.Position=0;}
    }
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
    private static extern uint GetFinalPathNameByHandle(SafeFileHandle handle,StringBuilder path,uint length,uint flags);

    // MSIX may virtualize AppData. Word runs outside the package and cannot
    // see the logical path. Resolve the actual on-disk path of the new copy.
    internal static string PhysicalPath(string path)
    {
        using var file=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite);
        var name=new StringBuilder(32768);
        uint n=GetFinalPathNameByHandle(file.SafeFileHandle,name,(uint)name.Capacity,0);
        if(n==0||n>=name.Capacity)throw new IOException();
        string result=name.ToString();
        if(!result.StartsWith(@"\\?\",StringComparison.Ordinal)||result.StartsWith(@"\\?\UNC\",StringComparison.OrdinalIgnoreCase))throw new IOException();
        result=result[4..];
        if(result.Length<3||result[1]!=':'||result[2]!='\\'||result[3..].Contains(':'))throw new IOException();
        return result;
    }
    internal static async Task<Result> Render(byte[] bytes,CancellationToken ct)
    {
        if(bytes.Length>Limit||!OperatingSystem.IsWindows())return new(null,Explain(7));
        try
        {
            if(Type.GetTypeFromProgID("Word.Application")==null)return new(null,Explain(2));
            using var source=new MemoryStream(bytes,false);
            if(!CanRender(source))return new(null,Explain(3));
        }catch{return new(null,Explain(3));}
        string id=Guid.NewGuid().ToString("N"),dir=Work(id);
        string? physicalDir=null;
        Process? worker=null;
        try
        {
            Directory.CreateDirectory(dir);
            string input=Path.Combine(dir,"source.docx");
            await File.WriteAllBytesAsync(input,bytes,ct);
            string physical=PhysicalPath(input);
            physicalDir=Path.GetDirectoryName(physical);
            if(physicalDir==null||Path.GetFileName(physicalDir)!="preview-work-"+id||Path.GetFileName(physical)!="source.docx")return new(null,Explain(7));
            var start=new ProcessStartInfo(Environment.ProcessPath??throw new IOException()){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden};
            start.ArgumentList.Add("--word-preview-worker");start.ArgumentList.Add(id);
            worker=Process.Start(start);if(worker==null)return new(null,Explain(4));
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);timeout.CancelAfter(TimeSpan.FromSeconds(19));
            await worker.WaitForExitAsync(timeout.Token);
            if(worker.ExitCode!=0)return new(null,Explain(worker.ExitCode));
            var output=Path.Combine(physicalDir,"preview.pdf");
            if(!File.Exists(output)||new FileInfo(output).Length>Limit)return new(null,Explain(7));
            var pdf=await File.ReadAllBytesAsync(output,ct);
            return pdf.Length>=5&&pdf.AsSpan(0,5).SequenceEqual("%PDF-"u8)?new(pdf,null):new(null,Explain(6));
        }
        catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
        catch(OperationCanceledException){return new(null,Explain(8));}
        catch{return new(null,Explain(7));}
        finally
        {
            if(worker!=null){try{if(!worker.HasExited){worker.Kill();worker.WaitForExit(1000);}}catch{}worker.Dispose();}
            // Only remove our GUID-named work directory, never the user's source.
            try{if(physicalDir!=null&&Path.GetFileName(physicalDir)=="preview-work-"+id&&Directory.Exists(physicalDir))Directory.Delete(physicalDir,true);}catch{}
            try{if(Directory.Exists(dir))Directory.Delete(dir,true);}catch{}
        }
    }
    internal static async Task<byte[]?> Edit(byte[] bytes,byte[] operations,CancellationToken ct)
    {
        if(bytes.Length>Limit||!OperatingSystem.IsWindows())return null;
        using(var source=new MemoryStream(bytes,false)){if(!CanRender(source))return null;}
        _=WordEdit.Decode(operations);
        string id=Guid.NewGuid().ToString("N"),dir=Work(id);string? physicalDir=null;Process? worker=null;
        try{
            Directory.CreateDirectory(dir);string input=Path.Combine(dir,"source.docx");
            await File.WriteAllBytesAsync(input,bytes,ct);
            await File.WriteAllBytesAsync(Path.Combine(dir,"edit.json"),operations,ct);
            physicalDir=Path.GetDirectoryName(PhysicalPath(input));
            if(physicalDir==null||Path.GetFileName(physicalDir)!="preview-work-"+id)return null;
            var start=new ProcessStartInfo(Environment.ProcessPath??throw new IOException()){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden};
            start.ArgumentList.Add("--word-preview-worker");start.ArgumentList.Add(id);
            worker=Process.Start(start);if(worker==null)return null;
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);timeout.CancelAfter(TimeSpan.FromSeconds(22));
            await worker.WaitForExitAsync(timeout.Token);
            string output=Path.Combine(physicalDir,"edited.docx");
            if(worker.ExitCode!=0||!File.Exists(output)||new FileInfo(output).Length>Limit)return null;
            var edited=await File.ReadAllBytesAsync(output,ct);
            using var check=new MemoryStream(edited,false);return CanRender(check)?edited:null;
        }catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}catch{return null;}
        finally{
            if(worker!=null){try{if(!worker.HasExited){worker.Kill();worker.WaitForExit(1000);}}catch{}worker.Dispose();}
            try{if(physicalDir!=null&&Path.GetFileName(physicalDir)=="preview-work-"+id&&Directory.Exists(physicalDir))Directory.Delete(physicalDir,true);}catch{}
            try{if(Directory.Exists(dir))Directory.Delete(dir,true);}catch{}
        }
    }
    internal static int RunWorker(string id)
    {
        if(!Id(id))return 7;
        string input=Path.Combine(Work(id),"source.docx");
        object? appObject=null,docsObject=null,docObject=null;
        bool own=false;int stage=7,oldSecurity=0,oldAlerts=0;bool restore=false;
        try
        {
            if(!File.Exists(input))return 7;
            using(var stream=File.OpenRead(input)){if(stream.Length>Limit||!CanRender(stream))return 3;}
            // Resolve the physical copy again in the worker. No paths supplied by the phone.
            input=PhysicalPath(input);string? dir=Path.GetDirectoryName(input);
            if(dir==null||Path.GetFileName(dir)!="preview-work-"+id||Path.GetFileName(input)!="source.docx")return 7;
            string editPath=Path.Combine(dir,"edit.json");bool editing=File.Exists(editPath);
            var operations=editing?WordEdit.Decode(File.ReadAllBytes(editPath)):null;
            string output=Path.Combine(dir,editing?"edited.docx":"preview.pdf");if(File.Exists(output))return 7;
            stage=2;var type=Type.GetTypeFromProgID("Word.Application");if(type==null)return 2;
            stage=4;var before=WordProcesses();
            appObject=Activator.CreateInstance(type);if(appObject==null)return 4;
            dynamic app=appObject;
            // Word normally creates a separate automation instance even when
            // a user has Word open. Refuse to attach to a visible/nonempty instance.
            if(Convert.ToBoolean(app.Visible))return 4;
            docsObject=app.Documents;dynamic docs=docsObject;
            if(Convert.ToInt32(docs.Count)!=0||Convert.ToInt32(app.Windows.Count)!=0)return 4;
            var created=WordProcesses();created.ExceptWith(before);
            if(created.Count!=1)return 4;
            own=true;
            oldSecurity=Convert.ToInt32(app.AutomationSecurity);oldAlerts=Convert.ToInt32(app.DisplayAlerts);
            restore=true;app.AutomationSecurity=3;app.DisplayAlerts=0;
            stage=5;
            docObject=docs.Open(FileName:input,ConfirmConversions:false,ReadOnly:!editing,AddToRecentFiles:false,Visible:false,OpenAndRepair:false,NoEncodingDialog:true);
            if(docObject==null)return 5;
            dynamic doc=docObject;
            if(Convert.ToBoolean(doc.ReadOnly)==editing)return 5;
            stage=6;
            if(editing){WordEdit.Apply(doc,operations!);doc.SaveAs2(FileName:output,FileFormat:16,AddToRecentFiles:false);return File.Exists(output)?0:7;}
            doc.ExportAsFixedFormat(OutputFileName:output,ExportFormat:17,OpenAfterExport:false,OptimizeFor:0,Range:0,Item:0,IncludeDocProps:false,DocStructureTags:false,BitmapMissingFonts:true);
            return File.Exists(output)?0:7;
        }
        catch{return stage;}
        finally
        {
            if(docObject!=null){try{((dynamic)docObject).Close(0);}catch{}try{Marshal.FinalReleaseComObject(docObject);}catch{}}
            if(own&&appObject!=null&&docsObject!=null)
            {
                try{if(restore){((dynamic)appObject).AutomationSecurity=oldSecurity;((dynamic)appObject).DisplayAlerts=oldAlerts;}}catch{}
                try{if(!Convert.ToBoolean(((dynamic)appObject).Visible)&&Convert.ToInt32(((dynamic)docsObject).Count)==0)((dynamic)appObject).Quit(0);}catch{}
            }
            if(docsObject!=null)try{Marshal.FinalReleaseComObject(docsObject);}catch{}
            if(appObject!=null)try{Marshal.FinalReleaseComObject(appObject);}catch{}
        }
    }
}
