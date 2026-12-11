using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace YtmCompanion;

// Only bounded, typed edits to a validated temporary DOCX. No shell, paths, or macros.
internal static class WordEdit
{
    internal sealed record Operation(string Kind,string Find,string Text,string Format,int Size,int Rows,int Columns);
    internal static Operation[] Decode(byte[] bytes)
    {
        if(bytes.Length>10000)throw new InvalidDataException();
        using var json=JsonDocument.Parse(bytes);
        if(json.RootElement.ValueKind!=JsonValueKind.Array||json.RootElement.GetArrayLength() is <1 or >12)throw new InvalidDataException();
        var result=new List<Operation>();
        foreach(var e in json.RootElement.EnumerateArray()){
            string S(string k)=>e.TryGetProperty(k,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
            int N(string k)=>e.TryGetProperty(k,out var v)&&v.TryGetInt32(out int n)?n:0;
            var kind=S("kind");var find=S("find");var text=S("text");var format=S("format");int size=N("size"),rows=N("rows"),cols=N("columns");
            if(find.Length>200||text.Length>3000||find.Any(char.IsControl)||find.Contains('^')||text.Any(c=>char.IsControl(c)&&c!='\n'&&c!='\r'&&c!='\t'))throw new InvalidDataException();
            if(kind is not ("replace" or "append" or "format" or "table"))throw new InvalidDataException();
            if((kind is "replace" or "format")&&find.Length==0)throw new InvalidDataException();
            if(kind=="append"&&text.Length==0)throw new InvalidDataException();
            if(format is not ("" or "bold" or "italic" or "underline" or "normal" or "size")||(format=="size"&&(size<8||size>72))||(kind=="format"&&format==""))throw new InvalidDataException();
            if(kind=="table"&&(rows<1||rows>10||cols<1||cols>6))throw new InvalidDataException();
            result.Add(new(kind,find,text,format,size,rows,cols));
        }
        return result.ToArray();
    }
    internal static void Apply(dynamic doc,Operation[] operations)
    {
        if(Convert.ToBoolean(doc.ReadOnly)||Convert.ToInt32(doc.ProtectionType)!=-1||Convert.ToBoolean(doc.TrackRevisions))throw new InvalidDataException();
        foreach(var op in operations){
            dynamic range;
            if(op.Kind is "replace" or "format"){
                range=doc.Content;dynamic find=range.Find;
                find.ClearFormatting();
                if(!Convert.ToBoolean(find.Execute(FindText:op.Find,MatchCase:true,MatchWholeWord:false,MatchWildcards:false,MatchSoundsLike:false,MatchAllWordForms:false,Forward:true,Wrap:0,Format:false)))throw new InvalidDataException();
                if(!string.Equals(Convert.ToString(range.Text),op.Find,StringComparison.Ordinal)||Convert.ToInt32(range.Fields.Count)!=0)throw new InvalidDataException();
                if(op.Kind=="replace"){int start=Convert.ToInt32(range.Start);string value=op.Text.Replace("\r\n","\n").Replace('\n','\r');range.Text=value;range=doc.Range(start,start+value.Length);}
            }else{
                int end=Convert.ToInt32(doc.Content.End)-1;
                range=doc.Range(end,end);
                if(op.Kind=="table"){range.InsertBefore("\r");end=Convert.ToInt32(doc.Content.End)-1;range=doc.Range(end,end);doc.Tables.Add(range,op.Rows,op.Columns);continue;}
                string value="\r"+op.Text.Replace("\r\n","\n").Replace('\n','\r');
                range.Text=value;range=doc.Range(end,end+value.Length);
            }
            switch(op.Format){case "bold":range.Font.Bold=-1;break;case "italic":range.Font.Italic=-1;break;case "underline":range.Font.Underline=1;break;case "normal":range.Font.Bold=0;range.Font.Italic=0;range.Font.Underline=0;break;case "size":range.Font.Size=op.Size;break;}
        }
    }
    internal static byte[] Decrypt(string key,string nonce,string data,string aad)
    {
        byte[] k=Convert.FromBase64String(key),iv=Convert.FromBase64String(nonce),cipher=Convert.FromBase64String(data);
        if(k.Length!=32||iv.Length!=12||cipher.Length<17||cipher.Length>10016)throw new CryptographicException();
        byte[] plain=new byte[cipher.Length-16];
        try{using var aes=new AesGcm(k,16);aes.Decrypt(iv,cipher.AsSpan(0,plain.Length),cipher.AsSpan(plain.Length),plain,Encoding.UTF8.GetBytes(aad));return plain;}
        finally{CryptographicOperations.ZeroMemory(k);}
    }
}
