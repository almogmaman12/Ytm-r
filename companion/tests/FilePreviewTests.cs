using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Runtime.InteropServices;
using YtmCompanion;

internal static class FilePreviewTests
{
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true,ExactSpelling=true)]
    [return:MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateHardLinkW(string link,string existing,IntPtr reserved);
    private static void Check(bool b,string message){if(!b)throw new Exception(message);}
    internal static async Task Run()
    {
        var work=Path.Combine(Path.GetTempPath(),"ytmr-file-tests-"+Guid.NewGuid().ToString("N"));
        var root=Path.Combine(work,"desktop");Directory.CreateDirectory(root);
        try
        {
            var file=Path.Combine(root,"note.txt");File.WriteAllText(file,"שלום original");
            var outside=Path.Combine(work,"private.txt");File.WriteAllText(outside,"private");
            var link=Path.Combine(root,"linked.txt");Check(CreateHardLinkW(link,outside,IntPtr.Zero),"Cannot create hardlink test fixture.");
            var hidden=Path.Combine(root,"hidden.txt");File.WriteAllText(hidden,"hidden");File.SetAttributes(hidden,FileAttributes.Hidden);
            var word=Path.Combine(root,"document.docx");
            using(var zip=ZipFile.Open(word,ZipArchiveMode.Create))
            using(var writer=new StreamWriter(zip.CreateEntry("word/document.xml").Open()))
                writer.Write("""<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>שלום</w:t></w:r></w:p></w:body></w:document>""");
            using(var safe=File.OpenRead(word))Check(WordPageRenderer.CanRender(safe),"Safe Word fixture rejected.");
            using(var unsafeDoc=new MemoryStream()){
                using(var zip=new ZipArchive(unsafeDoc,ZipArchiveMode.Create,true)){
                    using(var w=new StreamWriter(zip.CreateEntry("word/document.xml").Open()))w.Write("<document/>");
                    using(var w=new StreamWriter(zip.CreateEntry("word/_rels/document.xml.rels").Open()))w.Write("<Relationships><Relationship TargetMode=\"External\" Target=\"https://example.invalid/\"/></Relationships>");
                }
                unsafeDoc.Position=0;Check(!WordPageRenderer.CanRender(unsafeDoc),"External relationship was accepted for native rendering.");
            }
            static MemoryStream FieldFixture(string instruction)
            {
                var ms=new MemoryStream();
                using(var zip=new ZipArchive(ms,ZipArchiveMode.Create,true))
                using(var w=new StreamWriter(zip.CreateEntry("word/document.xml").Open()))
                    w.Write("""<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>"""+System.Security.SecurityElement.Escape(instruction)+"""</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:body></w:document>""");
                ms.Position=0;return ms;
            }
            using(var safe=FieldFixture(@" PAGE \* MERGEFORMAT "))Check(WordPageRenderer.CanRender(safe),"Safe page counter rejected.");
            using(var unsafeField=FieldFixture("INCLUDETEXT private.txt"))Check(!WordPageRenderer.CanRender(unsafeField),"External field accepted.");
            var physical=WordPageRenderer.PhysicalPath(word);
            Check(File.Exists(physical)&&File.ReadAllBytes(physical).SequenceEqual(File.ReadAllBytes(word)),"Physical preview path failed.");
            var edits=WordEdit.Decode(Encoding.UTF8.GetBytes("""[{"kind":"replace","find":"שלום","text":"hello"},{"kind":"append","text":"new paragraph"},{"kind":"table","rows":2,"columns":3}]"""));
            Check(edits.Length==3&&edits[0].Find=="שלום"&&edits[2].Columns==3,"Word edit operation decoding failed.");
            foreach(var invalid in new[]{"[]","[{\"kind\":\"shell\"}]","[{\"kind\":\"replace\",\"find\":\"^p\"}]","[{\"kind\":\"table\",\"rows\":100,\"columns\":2}]"}){bool editRejected=false;try{WordEdit.Decode(Encoding.UTF8.GetBytes(invalid));}catch{editRejected=true;}Check(editRejected,"Unsafe edit accepted.");}
            var secret=RandomNumberGenerator.GetBytes(32);var nonce=RandomNumberGenerator.GetBytes(12);var editPlain=Encoding.UTF8.GetBytes("[{}]");var sealedEdit=new byte[editPlain.Length+16];
            using(var editAes=new AesGcm(secret,16))editAes.Encrypt(nonce,editPlain,sealedEdit.AsSpan(0,editPlain.Length),sealedEdit.AsSpan(editPlain.Length),Encoding.UTF8.GetBytes("request:entry:revision"));
            Check(WordEdit.Decrypt(Convert.ToBase64String(secret),Convert.ToBase64String(nonce),Convert.ToBase64String(sealedEdit),"request:entry:revision").SequenceEqual(editPlain),"Encrypted editing request failed.");
            bool tamper=false;try{WordEdit.Decrypt(Convert.ToBase64String(secret),Convert.ToBase64String(nonce),Convert.ToBase64String(sealedEdit),"wrong");}catch{tamper=true;}Check(tamper,"Edit accepted under incorrect request binding.");
            var original=SHA256.HashData(File.ReadAllBytes(word));
            var favoritePath=Path.Combine(work,"favorites.bin");
            var browser=new FilePreview(_=>new Dictionary<string,string>{{"desktop",root}},nativeWord:false,favorites:new FileFavorites(favoritePath));
            var on=new FileAccessPolicy(true,false,false);var off=new FileAccessPolicy(false,false,false);
            async Task<JsonElement> Request(string action,string entry="",int page=0,FileAccessPolicy? policy=null)
            {
                var result=await browser.Read(JsonSerializer.SerializeToElement(new{action,entry,page}),policy??on,CancellationToken.None);
                return JsonSerializer.SerializeToElement(result);
            }
            var beforeFiles=Directory.GetFiles(work,"*",SearchOption.AllDirectories).OrderBy(x=>x).ToArray();
            var extracted=await browser.ExtractAi(root,word,false,on,CancellationToken.None);
            Check(extracted.paragraphs.SequenceEqual(new[]{"שלום"}),"Memory-only extraction did not preserve Hebrew.");
            Check(beforeFiles.SequenceEqual(Directory.GetFiles(work,"*",SearchOption.AllDirectories).OrderBy(x=>x)),"AI extraction wrote a document-processing file.");
            using(var rtl=new MemoryStream())
            {
                using(var zip=new ZipArchive(rtl,ZipArchiveMode.Create,true))
                using(var xml=new StreamWriter(zip.CreateEntry("word/document.xml").Open()))
                    xml.Write("""<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tblPr><w:bidiVisual/></w:tblPr><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>מחלקה</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:vMerge/></w:tcPr><w:p/></w:tc><w:tc><w:p><w:r><w:t>נועה</w:t><w:br/><w:t>דנה</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>""");
                rtl.Position=0;var rows=AiDocument.Extract(rtl).tables.Single();
                Check(rows[0].cells[0]==new AiDocument.Cell("מחלקה",0,2,"restart")&&
                    rows[1].cells[0].merge=="continue"&&rows[1].cells[1].text=="נועה\nדנה"&&rows[1].cells[1].col==2,
                    "RTL extraction lost merged cells, names, or grid order.");
            }
            var shifts=AiWorkSchedule.Parse(new("ai_document",[],[[new([
                new("2026-12-22",0,1,""),new("17:00–01:00",1,1,""),new("קבלה",2,1,""),new("נועה, דנה",3,1,"")
            ])]]),"נועה","{}");
            Check(shifts.schedule.shifts.SequenceEqual(new[]{new AiWorkSchedule.Shift("2026-12-22","17:00","01:00","קבלה")})
                && !JsonSerializer.Serialize(shifts.schedule).Contains("דנה"),"Schedule was not projected to one employee.");
            var ambiguous=AiWorkSchedule.Parse(new("ai_document",[],[[new([new("נועה",0,1,"")])]]),"נועה","{}");
            Check(ambiguous.schedule.shifts.Length==0&&ambiguous.warnings.Contains("ambiguous_shift"),"Ambiguous shift was guessed.");
            var shortDate=AiWorkSchedule.Parse(new("ai_document",["20.12.2026 – 26.12.2026"],[[new([
                new("22.12",0,1,""),new("10:00–18:00",1,1,""),new("טכנאים",2,1,""),new("נועה דנה",3,1,"")
            ])]]),"נועה","{}");
            Check(shortDate.schedule.shifts.Single().date=="2026-12-22"&&shortDate.schedule.shifts.Single().role=="טכנאי",
                "Explicit week range did not resolve abbreviated date.");
            var coworker=AiWorkSchedule.Parse(new("ai_document",[],[[new([
                new("2026-12-22",0,1,""),new("דנה 17:00–01:00",1,1,""),new("קבלה",2,1,""),new("נועה",3,1,"")
            ])]]),"נועה","{}");
            Check(coworker.schedule.shifts.Length==0&&coworker.warnings.Contains("ambiguous_shift"),
                "Another employee's adjacent shift was attributed to the configured employee.");

            static AiDocument.Row GridRow(params string[] cells)
                =>new(cells.Select((text,col)=>new AiDocument.Cell(text,col,1,"")).ToArray());
            var receptionGrid=new AiDocument.Row[]{
                new([new("קבלה: שבוע 07/02-13/02",0,8,"")]),
                GridRow("","ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"),
                GridRow("בוקר\nמ-09:30\nעד-17:00","","רוני","גל, דנה","","","גל","גליה"),
                GridRow("אמצע\nמ-16:00\nעד-0:00","","","","","","","")
            };
            var technicianGrid=new AiDocument.Row[]{
                new([new("טכנאים: סידור שבועי",0,8,"")]),
                GridRow("שבת","שישי","חמישי","רביעי","שלישי","שני","ראשון",""),
                GridRow("","","גל","","","","","ערב\n17:00-מ\n01:00-עד")
            };
            var cleanupGrid=new AiDocument.Row[]{
                new([new("ניקיון: סידור שבועי",0,8,"")]),receptionGrid[1],
                GridRow("ערב\n16:00","","","גל","","","","")
            };
            var gridDoc=new AiDocument.Snapshot("ai_document",[],[receptionGrid,technicianGrid,cleanupGrid]);
            using var gridPackage=new MemoryStream();
            using(var zip=new ZipArchive(gridPackage,ZipArchiveMode.Create,true))
            using(var xml=new StreamWriter(zip.CreateEntry("word/document.xml").Open()))
            {
                System.Xml.Linq.XNamespace w="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
                System.Xml.Linq.XElement Node(string tag,params object[] nodes)=>new(w+tag,nodes);
                var body=Node("body");
                foreach(var table in gridDoc.tables)
                {
                    var tbl=Node("tbl",Node("tblPr",Node("bidiVisual")));
                    body.Add(tbl);
                    foreach(var row in table)
                    {
                        var tr=Node("tr");tbl.Add(tr);
                        foreach(var cell in row.cells)
                        {
                            var tc=Node("tc");tr.Add(tc);
                            if(cell.span>1)tc.Add(Node("tcPr",Node("gridSpan",new System.Xml.Linq.XAttribute(w+"val",cell.span))));
                            foreach(var line in cell.text.Split('\n'))tc.Add(Node("p",Node("r",Node("t",line))));
                        }
                    }
                }
                xml.Write(Node("document",body));
            }
            gridPackage.Position=0;
            var grid=AiWorkSchedule.Parse(AiDocument.Extract(gridPackage),"גל","{}",new DateOnly(2026,2,2));
            Check(grid.warnings.SequenceEqual(new[]{"assumed_current_week"})&&grid.schedule.shifts.SequenceEqual(new[]{
                new AiWorkSchedule.Shift("2026-02-03","09:30","17:00","קבלה"),
                new AiWorkSchedule.Shift("2026-02-05","17:00","01:00","טכנאי"),
                new AiWorkSchedule.Shift("2026-02-06","09:30","17:00","קבלה")
            }),"Weekly grid did not map Hebrew day names, hours and the selected employee.");
            Check(!JsonSerializer.Serialize(grid.schedule).Contains("דנה")&&!JsonSerializer.Serialize(grid.schedule).Contains("רוני"),
                "Unexpected coworker in projected grid.");
            var duplicate=AiWorkSchedule.Parse(new("ai_document",[],[receptionGrid,receptionGrid]),"גל","{}",new DateOnly(2026,2,2));
            Check(duplicate.warnings.Contains("ambiguous_shift"),"Duplicate role/week grids were silently combined.");
            var bad=AiWorkSchedule.Parse(new("ai_document",[],[[..receptionGrid.Take(2),
                GridRow("דנה 09:30–17:00","","","גל","","","","")]]),"גל","{}",new DateOnly(2026,2,2));
            Check(bad.schedule.shifts.Length==0&&bad.warnings.Contains("ambiguous_shift"),"A coworker's time was inferred from a grid label.");
            var onlyDated=AiWorkSchedule.Parse(gridDoc,"גל","{}",new DateOnly(2026,2,2),allowCurrentWeek:false);
            Check(!onlyDated.warnings.Contains("assumed_current_week"),"Folder-mode matching assumed a week.");
            var weeklyDir=Path.Combine(root,"weekly");Directory.CreateDirectory(weeklyDir);
            string WeeklyFile(string name,string range,string day)
            {
                var path=Path.Combine(weeklyDir,name);
                using var zip=ZipFile.Open(path,ZipArchiveMode.Create);
                using var xml=new StreamWriter(zip.CreateEntry("word/document.xml").Open());
                xml.Write($"""<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>{range}</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>{day}</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>09:00–13:00</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>קבלה</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>נועה</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>""");
                return path;
            }
            var priorWeekly=WeeklyFile("Roster-prior.docx","13.12.2026 – 19.12.2026","15.12");
            _=WeeklyFile("Roster-current.docx","20.12.2026 – 26.12.2026","22.12");
            _=WeeklyFile("Roster-upcoming.docx","27.12.2026 – 02.01.2027","31.12");
            File.WriteAllText(Path.Combine(weeklyDir,"Other.docx"),"unrelated");
            var weeklySource=new FileFavorites.Bookmark(root,priorWeekly);
            var weeklyGrant=new FileFavorites.AiGrant("source","schedule",false,"נועה","{}","Roster-");
            File.Delete(priorWeekly);
            var weekly=await browser.ExtractWeeklyAi(weeklySource,weeklyGrant,on,CancellationToken.None,new DateOnly(2026,12,20));
            Check(weekly.schedule.shifts.Single().date=="2026-12-22","Did not choose unique applicable replacement for removed original.");
            _=WeeklyFile("Roster-duplicate.docx","20.12.2026 – 26.12.2026","22.12");
            bool tie=false;
            try{_=await browser.ExtractWeeklyAi(weeklySource,weeklyGrant,on,CancellationToken.None,new DateOnly(2026,12,20));}
            catch(IOException){tie=true;}
            Check(tie,"Ambiguous weekly candidates were not rejected.");
            var list=await Request("list","desktop");
            Check(list.TryGetProperty("items",out var items),"Directory listing failed.");
            string Id(string name)=>items.EnumerateArray().Single(x=>x.GetProperty("name").GetString()==name).GetProperty("id").GetString()!;
            Check(!items.EnumerateArray().Any(x=>x.GetProperty("name").GetString()=="hidden.txt"),"Hidden file exposed.");
            Check((await Request("preview",Id("note.txt"))).GetProperty("text").GetString()=="שלום original","Text preview failed.");
            var saved=await Request("favorite_add",Id("note.txt"));
            Check(saved.GetProperty("items").GetArrayLength()==1,"Favorite add failed.");
            Check((await Request("favorite_add",Id("note.txt"))).GetProperty("items").GetArrayLength()==1,"Duplicate favorite.");
            Check((await Request("list","desktop")).GetProperty("items").EnumerateArray().Single(x=>x.GetProperty("name").GetString()=="note.txt").GetProperty("favorite").GetBoolean(),"Favorite listing flag missing.");
            var restarted=new FilePreview(_=>new Dictionary<string,string>{{"desktop",root}},nativeWord:false,favorites:new FileFavorites(favoritePath));
            async Task<JsonElement> Reload(string action,string entry="",FileAccessPolicy? policy=null)=>JsonSerializer.SerializeToElement(await restarted.Read(JsonSerializer.SerializeToElement(new{action,entry,page=0}),policy??on,CancellationToken.None));
            var favorites=await Reload("favorites");
            Check(favorites.GetProperty("items").GetArrayLength()==1,"Favorite lost after reconnect.");
            var newId=favorites.GetProperty("items")[0].GetProperty("id").GetString()!;
            Check(newId!=Id("note.txt")&&(await Reload("preview",newId)).GetProperty("text").GetString()=="שלום original","Favorite did not receive a fresh usable ID.");
            Check((await Reload("favorites",policy:off)).TryGetProperty("error",out _),"Disabled access exposed favorites.");
            Check((await Reload("favorites")).GetProperty("items").GetArrayLength()==1,"Disabling access erased favorites.");
            var hiddenRoots=new FilePreview(_=>new Dictionary<string,string>(),favorites:new FileFavorites(favoritePath));
            var filtered=JsonSerializer.SerializeToElement(await hiddenRoots.Read(JsonSerializer.SerializeToElement(new{action="favorites",entry="",page=0}),on,CancellationToken.None));
            Check(filtered.GetProperty("items").GetArrayLength()==0,"Disabled root exposed saved favorite.");
            var refreshed=await Reload("favorites");newId=refreshed.GetProperty("items")[0].GetProperty("id").GetString()!;
            Check((await Reload("favorite_remove",newId)).GetProperty("items").GetArrayLength()==0,"Favorite remove failed.");
            Check(new FileFavorites(favoritePath).Read().Length==0,"Favorite removal not persisted.");
            Check(File.ReadAllText(file)=="שלום original","Favorite modified original document.");
            Check(new Settings().NativeFilesUnsavedWord,"Unsaved Word previews must default to enabled.");
            var watchStore=new FileFavorites(Path.Combine(work,"watches.bin"));
            var watcher=new FileWatch(watchStore);var bookmark=new FileFavorites.Bookmark(root,file);
            var allowedRoots=new Dictionary<string,string>{{"desktop",root}};
            watcher.Set(bookmark,true);Check(watcher.Poll(on,allowedRoots)==0,"Initial watch emitted a change.");
            File.AppendAllText(file," change");Check(watcher.Poll(on,allowedRoots)==1,"Saved change not detected.");
            Check(watcher.Poll(on,allowedRoots)==0&&watcher.LastChanged(bookmark)>0,"Duplicate change or missing time.");
            Check(new FileWatch(watchStore).Read().Length==1,"Watch not persisted.");
            File.WriteAllText(file,"שלום original");Check(watcher.Poll(off,allowedRoots)==0,"Disabled file access emitted notification.");
            Check(watcher.Poll(on,allowedRoots)==0,"Re-enabled access emitted stale change.");
            watcher.Set(bookmark,false);Check(watchStore.Read().Length==0,"Watch removal not persisted.");
            var liveId=Id("note.txt");
            async Task<JsonElement> LiveText(string revision="")=>JsonSerializer.SerializeToElement(await browser.Read(JsonSerializer.SerializeToElement(new{action="live",entry=liveId,page=0,revision}),on,CancellationToken.None));
            var live=await LiveText();var rev=live.GetProperty("revision").GetString()!;
            Check(live.GetProperty("preview").GetProperty("text").GetString()=="שלום original","Initial live preview failed.");
            Check((await LiveText(rev)).GetProperty("preview").ValueKind==JsonValueKind.Null,"Unchanged file retransmitted.");
            File.WriteAllText(file,"updated test fixture");
            var changed=await LiveText(rev);Check(changed.GetProperty("revision").GetString()!=rev&&changed.GetProperty("preview").GetProperty("text").GetString()=="updated test fixture","Saved change not detected.");
            File.WriteAllText(file,"שלום original");
            string flat="""<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage"><pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml"><pkg:xmlData><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships></pkg:xmlData></pkg:part><pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"><pkg:xmlData><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Unsaved snapshot</w:t></w:r></w:p></w:body></w:document></pkg:xmlData></pkg:part></pkg:package>""";
            byte[] snapshot=WordLiveProbe.Pack(flat);using(var packed=new MemoryStream(snapshot))Check(WordPageRenderer.CanRender(packed),"Flat OPC conversion failed.");
            bool blocked=false;try{WordLiveProbe.Pack(flat.Replace("word/document.xml","../private.xml"));}catch{blocked=true;}
            Check(blocked,"Unsafe flat OPC path accepted.");
            bool captured=false;
            var liveWord=new FilePreview(_=>new Dictionary<string,string>{{"desktop",root}},wordRender:(_,_)=>Task.FromResult(new WordPageRenderer.Result(null,"test live export")),liveProbe:(_,capture,_)=>{captured=capture;return Task.FromResult(new WordLiveProbe.Result("open",true,true,capture?snapshot:null));});
            var liveList=JsonSerializer.SerializeToElement(await liveWord.Read(JsonSerializer.SerializeToElement(new{action="list",entry="desktop",page=0}),on,CancellationToken.None));
            var wordId=liveList.GetProperty("items").EnumerateArray().Single(x=>x.GetProperty("name").GetString()=="document.docx").GetProperty("id").GetString();
            async Task<JsonElement> WordLive(FileAccessPolicy policy)=>JsonSerializer.SerializeToElement(await liveWord.Read(JsonSerializer.SerializeToElement(new{action="live",entry=wordId,page=0,revision=""}),policy,CancellationToken.None));
            var savedLive=await WordLive(on);Check(!captured&&savedLive.GetProperty("source").GetString()=="saved"&&savedLive.GetProperty("foreground").GetBoolean(),"Unsaved opt-in or presence failed.");
            var unsavedLive=await WordLive(on with{UnsavedWord=true});Check(captured&&unsavedLive.GetProperty("source").GetString()=="unsaved","Unsaved snapshot not requested after opt-in.");
            Check(SHA256.HashData(File.ReadAllBytes(word)).SequenceEqual(original),"Live preview changed original.");
            var shareFavorites=new FileFavorites(Path.Combine(work,"share-favorites.bin"));
            shareFavorites.Set(new(root,word),true);
            var aiWord=new FilePreview(_=>new Dictionary<string,string>{{"desktop",root}},favorites:shareFavorites,
                liveProbe:(_,capture,_)=>Task.FromResult(new WordLiveProbe.Result("open",true,true,capture?snapshot:null)));
            var aiFiles=JsonSerializer.SerializeToElement(await aiWord.Read(JsonSerializer.SerializeToElement(new{action="favorites",entry="",page=0}),on,CancellationToken.None));
            var aiId=aiFiles.GetProperty("items")[0].GetProperty("id").GetString();
            var aiRequest=JsonSerializer.SerializeToElement(new{action="ai_authorize",entry=aiId,page=0,mode="schedule",unsaved=true,consent=true,employee="נועה",weeklyPrefix=""});
            var denied=JsonSerializer.SerializeToElement(await aiWord.Read(aiRequest,on,CancellationToken.None));
            Check(denied.GetProperty("error").GetString()=="Windows does not allow reading unsaved Word changes.","Missing precise permission error.");
            Check(shareFavorites.Read()[0].AiGrants==null,"A denied request granted sharing access.");
            var permitted=JsonSerializer.SerializeToElement(await aiWord.Read(aiRequest,on with{UnsavedWord=true},CancellationToken.None));
            Check(permitted.GetProperty("kind").GetString()=="ai_authorized"&&shareFavorites.Read()[0].AiGrants is [{Unsaved:true,WeeklyPrefix:null}],
                "Existing Windows permission did not authorize unsaved AI sharing for a named employee.");
            var doc=await Request("preview",Id("document.docx"));
            Check(doc.GetProperty("kind").GetString()=="word"&&doc.GetProperty("blocks")[0].GetProperty("rtl").GetBoolean(),"Word RTL preview failed.");
            Check(doc.GetProperty("blocks")[0].GetProperty("runs")[0].GetProperty("bold").GetBoolean(),"Word formatting failed.");
            Check(SHA256.HashData(File.ReadAllBytes(word)).SequenceEqual(original),"Original Word file changed.");
            // Inject a failed native renderer and ensure the exact-preview path
            // never silently substitutes the inaccurate HTML/OOXML layout.
            var exact=new FilePreview(_=>new Dictionary<string,string>{{"desktop",root}},wordRender:(_,_)=>Task.FromResult(new WordPageRenderer.Result(null,"test native error")));
            var exactList=JsonSerializer.SerializeToElement(await exact.Read(JsonSerializer.SerializeToElement(new{action="list",entry="desktop",page=0}),on,CancellationToken.None));
            var exactId=exactList.GetProperty("items").EnumerateArray().Single(x=>x.GetProperty("name").GetString()=="document.docx").GetProperty("id").GetString();
            var exactError=JsonSerializer.SerializeToElement(await exact.Read(JsonSerializer.SerializeToElement(new{action="preview",entry=exactId,page=0}),on,CancellationToken.None));
            Check(exactError.GetProperty("exactWord").GetBoolean()&&exactError.GetProperty("error").GetString()=="test native error"&&!exactError.TryGetProperty("blocks",out _),"Exact Word failure silently fell back.");
            Check(SHA256.HashData(File.ReadAllBytes(word)).SequenceEqual(original),"Exact preview modified original file.");
            Check((await Request("preview",Id("linked.txt"))).TryGetProperty("error",out _),"Hardlinked file exposed.");
            foreach(var action in new[]{"delete","write","rename","move","upload"})
                Check((await Request(action,Id("note.txt"))).TryGetProperty("error",out _),"Mutation accepted.");
            Check((await Request("preview","../private.txt")).TryGetProperty("error",out _),"Traversal accepted.");
            Check((await Request("preview",Id("note.txt"),policy:off)).TryGetProperty("error",out _),"Disabled read accepted.");
            Check((await Request("preview",Id("note.txt"))).TryGetProperty("error",out _),"Revoked ID survived.");
            Check(File.ReadAllText(file)=="שלום original"&&File.ReadAllText(outside)=="private","Original text changed.");
            using var phone=ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
            var key=Convert.ToBase64String(phone.ExportSubjectPublicKeyInfo());
            var result=FilePreview.Seal("testrequest",new string('a',32),key,new{kind="text",text="private Hebrew שלום"});
            var frame=JsonSerializer.SerializeToElement(result[0]);
            using var peer=ECDiffieHellman.Create();
            peer.ImportSubjectPublicKeyInfo(Convert.FromBase64String(frame.GetProperty("key").GetString()!),out _);
            var shared=SHA256.HashData(phone.DeriveRawSecretAgreement(peer.PublicKey));
            var cipher=Convert.FromBase64String(frame.GetProperty("data").GetString()!);
            var iv=Convert.FromBase64String(frame.GetProperty("iv").GetString()!);
            var clear=new byte[cipher.Length-16];
            using var aes=new AesGcm(shared,16);
            aes.Decrypt(iv,cipher.AsSpan(0,clear.Length),cipher.AsSpan(clear.Length),clear,Encoding.UTF8.GetBytes("testrequest"));
            Check(JsonDocument.Parse(clear).RootElement.GetProperty("text").GetString()=="private Hebrew שלום","Encrypted round trip failed.");
            bool rejected=false;
            try{aes.Decrypt(iv,cipher.AsSpan(0,clear.Length),cipher.AsSpan(clear.Length),clear,Encoding.UTF8.GetBytes("wrongrequest"));}catch(CryptographicException){rejected=true;}
            Check(rejected,"Wrong request authentication accepted.");
            Console.WriteLine("PASS: file previews, read-only integrity, hardlink and traversal rejection, revocation, encrypted round trip");
        }
        finally{Directory.Delete(work,true);}
    }
}
