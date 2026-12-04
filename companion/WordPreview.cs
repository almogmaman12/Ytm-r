using System.IO.Compression;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace YtmCompanion;

// Parse OOXML only; never start Word, execute macros, follow external links or render active HTML.
internal static class WordPreview
{
    private static readonly XNamespace W="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    private static readonly XNamespace R="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private static readonly XNamespace A="http://schemas.openxmlformats.org/drawingml/2006/main";
    private sealed record Run(string text,bool bold=false,bool italic=false,bool underline=false,int? size=null,string? color=null,string? image=null,string? mime=null);
    private sealed record Block(string kind,Run[]? runs=null,bool rtl=false,string? align=null,bool heading=false,Block[][][]? rows=null,int[]? columns=null,bool pageBreak=false);
    private static XDocument Load(ZipArchiveEntry e)
    {
        if(e.Length>8*1024*1024)throw new IOException();
        using var stream=e.Open();
        using var reader=XmlReader.Create(stream,new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=8*1024*1024});
        return XDocument.Load(reader);
    }
    private static bool On(XElement? e)=>e!=null&&(string?)e.Attribute(W+"val") is not ("0" or "false" or "off");
    internal static object Read(Stream f,CancellationToken ct=default)
    {
        using var zip=new ZipArchive(f,ZipArchiveMode.Read,true);
        if(zip.Entries.Count>3000)throw new IOException();
        var main=zip.GetEntry("word/document.xml")??throw new IOException();
        var doc=Load(main);var body=doc.Root?.Element(W+"body")??throw new IOException();
        var rel=new Dictionary<string,string>(StringComparer.Ordinal);
        var relationships=zip.GetEntry("word/_rels/document.xml.rels");
        if(relationships!=null)
        {
            foreach(var e in Load(relationships).Root?.Elements()??Enumerable.Empty<XElement>())
            {
                var id=(string?)e.Attribute("Id");var target=(string?)e.Attribute("Target");var type=(string?)e.Attribute("Type");
                if(id!=null&&target!=null&&type?.EndsWith("/image",StringComparison.Ordinal)==true&&(string?)e.Attribute("TargetMode")!="External"&&Regex.IsMatch(target,@"\Amedia/[A-Za-z0-9_.-]+\z"))rel[id]="word/"+target;
            }
        }
        int budget=140000,imageBudget=600000,blocks=0,runs=0;
        Block? Parse(XElement e,int depth)
        {
            ct.ThrowIfCancellationRequested();
            if(depth>4||blocks++>=500||budget<=0||runs>=3000)return null;
            if(e.Name==W+"tbl")
            {
                var rows=e.Elements(W+"tr").Take(50).Select(row=>row.Elements(W+"tc").Take(20).Select(cell=>cell.Elements().Where(x=>x.Name==W+"p"||x.Name==W+"tbl").Select(x=>Parse(x,depth+1)).OfType<Block>().ToArray()).ToArray()).ToArray();
                var columns=e.Element(W+"tblGrid")?.Elements(W+"gridCol").Take(40).Select(c=>int.TryParse((string?)c.Attribute(W+"w"),out var v)?Math.Clamp(v,1,30000):1).ToArray();
                return new Block("table",rtl:On(e.Element(W+"tblPr")?.Element(W+"bidiVisual")),rows:rows,columns:columns);
            }
            if(e.Name!=W+"p")return null;
            var props=e.Element(W+"pPr");
            var rtl=On(props?.Element(W+"bidi"));
            string? align=(string?)props?.Element(W+"jc")?.Attribute(W+"val");
            if(align=="both")align="justify";
            if(align is not ("left" or "right" or "center" or "justify"))align=null;
            var style=(string?)props?.Element(W+"pStyle")?.Attribute(W+"val");
            var rr=new List<Run>();
            foreach(var r in e.Descendants(W+"r"))
            {
                ct.ThrowIfCancellationRequested();if(runs++>=3000||budget<=0)break;
                var rp=r.Element(W+"rPr");bool bold=On(rp?.Element(W+"b"))||On(rp?.Element(W+"bCs"));
                bool italic=On(rp?.Element(W+"i"))||On(rp?.Element(W+"iCs"));
                bool underline=rp?.Element(W+"u") is XElement u&&(string?)u.Attribute(W+"val")!="none";
                int? size=int.TryParse((string?)rp?.Element(W+"sz")?.Attribute(W+"val"),out int sz)?Math.Clamp(sz/2,10,32):null;
                var color=(string?)rp?.Element(W+"color")?.Attribute(W+"val");
                if(color==null||!Regex.IsMatch(color,@"\A[0-9a-fA-F]{6}\z"))color=null;
                foreach(var child in r.Elements())
                {
                    string? value=child.Name==W+"t"?child.Value:child.Name==W+"tab"?"\t":child.Name==W+"br"||child.Name==W+"cr"?"\n":null;
                    if(value!=null&&budget>0){if(value.Length>budget)value=value[..budget];budget-=value.Length;rr.Add(new Run(value,bold,italic,underline,size,color));}
                    if(child.Name!=W+"drawing"||imageBudget<=0)continue;
                    foreach(var blip in child.Descendants(A+"blip").Take(2))
                    {
                        var id=(string?)blip.Attribute(R+"embed");if(id==null||!rel.TryGetValue(id,out var name))continue;
                        var entry=zip.GetEntry(name);if(entry==null||entry.Length<=0||entry.Length>Math.Min(200000,imageBudget))continue;
                        var mime=Path.GetExtension(name).ToLowerInvariant() switch{".png"=>"image/png",".jpg" or ".jpeg"=>"image/jpeg",".gif"=>"image/gif",".webp"=>"image/webp",_=>null};
                        if(mime==null)continue;
                        using var input=entry.Open();var bytes=new byte[(int)entry.Length];input.ReadExactly(bytes);
                        imageBudget-=bytes.Length;rr.Add(new Run("",image:Convert.ToBase64String(bytes),mime:mime));
                    }
                }
            }
            return new Block("paragraph",rr.ToArray(),rtl,align,style?.StartsWith("Heading",StringComparison.OrdinalIgnoreCase)==true,pageBreak:On(props?.Element(W+"pageBreakBefore")));
        }
        var section=body.Element(W+"sectPr");var size=section?.Element(W+"pgSz");var margins=section?.Element(W+"pgMar");
        int Twips(XElement? e,string name,int fallback,int min,int max)=>int.TryParse((string?)e?.Attribute(W+name),out var v)?Math.Clamp(v,min,max):fallback;
        var paper=new {width=Twips(size,"w",11906,7200,25000)/15.0,height=Twips(size,"h",16838,7200,35000)/15.0,
            top=Twips(margins,"top",1440,0,3600)/15.0,bottom=Twips(margins,"bottom",1440,0,3600)/15.0,
            left=Twips(margins,"left",1440,0,3600)/15.0,right=Twips(margins,"right",1440,0,3600)/15.0};
        return new {kind="word",paper,blocks=body.Elements().Where(x=>x.Name==W+"p"||x.Name==W+"tbl").Select(e=>Parse(e,0)).OfType<Block>().ToArray(),approximate=true};
    }
}
