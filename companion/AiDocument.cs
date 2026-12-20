using System.IO.Compression;
using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace YtmCompanion;

// Extraction only. No native Word automation or preview rendering is invoked here.
internal static class AiDocument
{
    internal const int MaxSourceBytes=16*1024*1024;
    private const int MaxText=250_000;
    private static readonly XNamespace MC="http://schemas.openxmlformats.org/markup-compatibility/2006";
    private static readonly XNamespace W="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    internal sealed record Cell(string text,int col,int span,string merge);
    internal sealed record Row(Cell[] cells);
    internal sealed record Snapshot(string kind,string[] paragraphs,Row[][] tables);

    internal static Snapshot Extract(Stream stream)
    {
        if(stream.Length>MaxSourceBytes||!WordPageRenderer.CanRender(stream))
            throw new IOException("Unsupported or unsafe Word package.");
        using var zip=new ZipArchive(stream,ZipArchiveMode.Read,true);
        var entries=zip.Entries.Where(e=>e.FullName.Equals("word/document.xml",StringComparison.OrdinalIgnoreCase)).Take(2).ToArray();
        if(entries.Length!=1)throw new IOException("Document body is ambiguous.");
        var settings=new XmlReaderSettings {
            DtdProcessing=DtdProcessing.Prohibit, XmlResolver=null, CloseInput=true, MaxCharactersInDocument=8*1024*1024
        };
        using(var check=XmlReader.Create(entries[0].Open(),settings))
        {
            int nodes=0;
            while(check.Read())
                if(check.Depth>64||++nodes>400000)throw new IOException("Document XML complexity limit exceeded.");
        }
        using var input=entries[0].Open();
        using var reader=XmlReader.Create(input,settings);
        var body=XDocument.Load(reader).Root?.Element(W+"body")??throw new IOException("Document body not found.");
        if(body.Descendants(W+"trPr").Any(x=>x.Element(W+"del")!=null))
            throw new IOException("Resolve tracked table row deletions before extraction.");
        // Keep Word's final visible view. Unsupported alternatives are not exported twice.
        foreach(var element in body.Descendants().Where(x=>x.Name==W+"del"||x.Name==W+"moveFrom"
            ||x.Name==MC+"AlternateContent"||(x.Name==W+"r"&&x.Element(W+"rPr") is {} props
            &&(props.Element(W+"vanish")!=null||props.Element(W+"webHidden")!=null))).ToArray())
            element.Remove();
        int chars=0;
        string RunText(XElement paragraph)
        {
            var text=new StringBuilder();
            foreach(var node in paragraph.Descendants())
            {
                if(node.Name==W+"t")text.Append(node.Value);
                else if(node.Name==W+"tab")text.Append('\t');
                else if(node.Name==W+"br"||node.Name==W+"cr")text.Append('\n');
                if(text.Length>MaxText-chars)throw new IOException("Document text limit exceeded.");
            }
            chars+=text.Length;return text.ToString().Trim();
        }
        var paragraphs=body.Descendants(W+"p").Where(p=>!p.Ancestors(W+"tbl").Any()).Take(4001).Select(RunText).ToArray();
        if(paragraphs.Length>4000)throw new IOException("Document paragraph limit exceeded.");
        var tables=new List<Row[]>();
        int cellCount=0;
        foreach(var table in body.Descendants(W+"tbl"))
        {
            if(tables.Count>=64)throw new IOException("Document table limit exceeded.");
            var rows=new List<Row>();
            foreach(var row in table.Elements(W+"tr"))
            {
                if(rows.Count>=1000)throw new IOException("Document row limit exceeded.");
                var cells=new List<Cell>();
                var col=Number(row.Element(W+"trPr")?.Element(W+"gridBefore"),0);
                foreach(var cell in row.Elements(W+"tc"))
                {
                    if(++cellCount>8000)throw new IOException("Document cell limit exceeded.");
                    var props=cell.Element(W+"tcPr");
                    int span=Number(props?.Element(W+"gridSpan"),1);
                    if(span<1||col+span>256)throw new IOException("Document column limit exceeded.");
                    var vm=props?.Element(W+"vMerge");
                    string merge=vm==null?"":((string?)vm.Attribute(W+"val")??"continue");
                    if(merge is not ("" or "restart" or "continue"))throw new IOException("Invalid table merge.");
                    var text=string.Join("\n",cell.Elements(W+"p").Select(RunText));
                    cells.Add(new(text,col,span,merge));col+=span;
                }
                rows.Add(new(cells.ToArray()));
            }
            tables.Add(rows.ToArray());
        }
        return new("ai_document",paragraphs,tables.ToArray());
    }

    private static int Number(XElement? e,int fallback)
    {
        if(e==null)return fallback;
        if(!int.TryParse((string?)e.Attribute(W+"val"),out int number)||number<0||number>256)
            throw new IOException("Invalid table grid.");
        return number;
    }
}
