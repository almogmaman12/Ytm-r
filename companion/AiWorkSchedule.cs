using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace YtmCompanion;

internal static partial class AiWorkSchedule
{
    internal sealed record Shift(string date,string start,string end,string role);
    internal sealed record Schedule(string name,string timezone,Shift[] shifts);
    private static readonly string[] Formats=["yyyy-M-d","d.M.yyyy","d/M/yyyy","d-M-yyyy"];
    [GeneratedRegex(@"(?<!\d)(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})(?!\d)")]
    private static partial Regex DatePattern();
    [GeneratedRegex(@"(?<!\d)([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:[-–—−]|עד|to)\s*([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d)",RegexOptions.IgnoreCase)]
    private static partial Regex TimePattern();
    [GeneratedRegex(@"(?<![\d./:-])(\d{1,2})[./](\d{1,2})(?![\d./:-])")]
    private static partial Regex ShortDatePattern();
    [GeneratedRegex(@"[^\p{L}\p{N}]+")]
    private static partial Regex NonWords();
    [GeneratedRegex(@"[\u0591-\u05C7\u200E\u200F\u202A-\u202E\u2066-\u2069]")]
    private static partial Regex Marks();
    private static string Words(string text)=>" "+NonWords().Replace(Marks().Replace(text.Normalize(NormalizationForm.FormKC),"")," ").Trim().ToLowerInvariant()+" ";
    private static bool HasName(string text,string name)=>Words(name).Trim().Length>0&&Words(text).Contains(Words(name),StringComparison.Ordinal);
    private static string[] Dates(string s)=>DatePattern().Matches(s).Cast<Match>().Select(m=>
        DateOnly.TryParseExact(m.Value,Formats,CultureInfo.InvariantCulture,DateTimeStyles.None,out var day)
        ?day.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture):"").Where(x=>x.Length!=0).Distinct().ToArray();
    private static string[] Times(string s)=>TimePattern().Matches(s).Cast<Match>().Select(m=>
        m.Groups[1].Value.PadLeft(2,'0')+":"+m.Groups[2].Value+"/"+m.Groups[3].Value.PadLeft(2,'0')+":"+m.Groups[4].Value).Distinct().ToArray();
    private static bool PureTime(string text)
    {
        var t=Marks().Replace(text.Normalize(NormalizationForm.FormKC),"").Trim();
        var match=TimePattern().Match(t);
        return match.Success&&match.Index==0&&match.Length==t.Length;
    }
    private static bool PureDate(string text)
    {
        var t=Marks().Replace(text.Normalize(NormalizationForm.FormKC),"").Trim();
        var rest=ShortDatePattern().Replace(DatePattern().Replace(t,""),"");
        return Words(rest).Trim() is "" or "יום ראשון" or "יום שני" or "יום שלישי" or "יום רביעי" or "יום חמישי"
            or "יום שישי" or "יום שבת" or "ראשון" or "שני" or "שלישי" or "רביעי" or "חמישי" or "שישי" or "שבת"
            or "sunday" or "monday" or "tuesday" or "wednesday" or "thursday" or "friday" or "saturday";
    }
    internal static string AliasKey(JsonElement aliases)
    {
        if(aliases.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null)return "{}";
        if(aliases.ValueKind!=JsonValueKind.Object||aliases.GetRawText().Length>6000)throw new IOException();
        var normalized=new SortedDictionary<string,string[]>(StringComparer.Ordinal);
        foreach(var prop in aliases.EnumerateObject())
        {
            if(prop.Name.Length is <1 or >64||prop.Value.ValueKind!=JsonValueKind.Array||prop.Value.GetArrayLength()>20||normalized.Count>=20)throw new IOException();
            var words=prop.Value.EnumerateArray().Select(x=>x.ValueKind==JsonValueKind.String&&x.GetString()!.Length<=40?x.GetString()!.Trim():throw new IOException())
                .Where(x=>x.Length!=0).Distinct().OrderBy(x=>x,StringComparer.Ordinal).ToArray();
            if(prop.Name is not ("קבלה" or "טכנאי")||words.Length>10)throw new IOException();
            if(words.Length!=0)normalized.Add(prop.Name,words);
        }
        return JsonSerializer.Serialize(normalized);
    }
    private static DateOnly ParseDate(string text)=>DateOnly.ParseExact(text,"yyyy-MM-dd",CultureInfo.InvariantCulture);
    internal static DateOnly[] WeekAnchors(AiDocument.Snapshot doc)=>doc.paragraphs
        .Concat(doc.tables.SelectMany(t=>t.SelectMany(r=>r.cells.Select(c=>c.text))))
        .Select(Dates).Where(d=>d.Length==2&&ParseDate(d[0]).DayOfWeek==DayOfWeek.Sunday&&
            ParseDate(d[1]).DayNumber-ParseDate(d[0]).DayNumber==6)
        .Select(d=>ParseDate(d[0])).Distinct().Take(2).ToArray();

    internal static T SelectWeekly<T>(IEnumerable<(DateOnly week,T item)> candidates,DateOnly today)
    {
        var dayOffset=(int)today.DayOfWeek; // Sunday-based schedule week.
        var current=today.AddDays(-dayOffset);
        var eligible=candidates.Where(c=>c.week>=current).OrderBy(c=>c.week).ToArray();
        if(eligible.Length==0||eligible.Length>1&&eligible[0].week==eligible[1].week)
            throw new IOException("No unique applicable weekly schedule.");
        return eligible[0].item;
    }
    [GeneratedRegex(@"^(?:(?:משמרת\s+)?(?:בוקר|אמצע|צהריים|ערב|לילה)\s*)?([\s\S]+)$")]
    private static partial Regex ShiftLabel();
    [GeneratedRegex(@"^(?:מ\s*[-–—−:]?\s*([0-2]?\d:[0-5]\d)|([0-2]?\d:[0-5]\d)\s*[-–—−]?\s*מ)\s*(?:עד\s*[-–—−:]?\s*([0-2]?\d:[0-5]\d)|([0-2]?\d:[0-5]\d)\s*[-–—−]?\s*עד)$")]
    private static partial Regex HebrewHours();
    private static string[] GridTimes(string text)
    {
        var label=ShiftLabel().Match(Marks().Replace(text.Normalize(NormalizationForm.FormKC),"").Trim());
        if(!label.Success)return [];
        var hours=label.Groups[1].Value.Trim();
        if(PureTime(hours))return Times(hours);
        var m=HebrewHours().Match(hours);
        if(!m.Success)return [];
        string Value(int a,int b)=>m.Groups[a].Success?m.Groups[a].Value:m.Groups[b].Value;
        var pair=Value(1,2)+"-"+Value(3,4);
        return PureTime(pair)?Times(pair):[];
    }
    private static int Weekday(string text)=>Words(text).Trim() switch
    {
        "ראשון" or "יום ראשון" or "sunday"=>0, "שני" or "יום שני" or "monday"=>1,
        "שלישי" or "יום שלישי" or "tuesday"=>2, "רביעי" or "יום רביעי" or "wednesday"=>3,
        "חמישי" or "יום חמישי" or "thursday"=>4, "שישי" or "יום שישי" or "friday"=>5,
        "שבת" or "יום שבת" or "saturday"=>6, _=>-1
    };
    private static DateOnly JerusalemToday()=>DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(
        DateTimeOffset.UtcNow,"Israel Standard Time").DateTime);
    internal static (Schedule schedule,string[] warnings) Parse(AiDocument.Snapshot doc,string name,string aliases,
        DateOnly? referenceDate=null,bool allowCurrentWeek=true)
    {
        var roles=JsonSerializer.Deserialize<Dictionary<string,string[]>>(aliases)??new();
        void Add(string role,params string[] a)=>roles[role]=(roles.GetValueOrDefault(role)??[]).Concat(a).ToArray();
        Add("קבלה","reception");Add("טכנאי","טכנאים","technician","technicians");
        string[] Roles(string s)=>roles.Where(r=>Words(s)==Words(r.Key)||r.Value.Any(a=>Words(s)==Words(a))).Select(r=>r.Key).ToArray();
        var found=new HashSet<Shift>();var warnings=new SortedSet<string>();
        if(doc.tables.Length==0)warnings.Add("no_tables");
        var ranges=doc.paragraphs.Concat(doc.tables.SelectMany(t=>t.SelectMany(r=>r.cells.Select(c=>c.text)))).Select(Dates).Where(d=>d.Length==2&&
            ParseDate(d[1]).DayNumber-ParseDate(d[0]).DayNumber==6).Select(d=>d[0]).Distinct().Take(2).ToArray();
        var anchors=ranges.Length==1?Enumerable.Range(0,7).Select(i=>ParseDate(ranges[0]).AddDays(i)).ToArray():Array.Empty<DateOnly>();
        string[] Labels(string text)
        {
            var explicitDates=Dates(text);
            if(explicitDates.Length>0||anchors.Length==0)return explicitDates;
            // A time like 10.00 must not be reinterpreted as an abbreviated date.
            if(Times(text).Length>0)return [];
            var matches=ShortDatePattern().Matches(text).Cast<Match>().ToArray();
            return matches.SelectMany(m=>anchors.Where(d=>d.Day==int.Parse(m.Groups[1].Value,CultureInfo.InvariantCulture)
                    &&d.Month==int.Parse(m.Groups[2].Value,CultureInfo.InvariantCulture)))
                .Select(d=>d.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture)).Distinct().ToArray();
        }
        var gridRoles=new HashSet<string>();
        foreach(var table in doc.tables)
        {
            // The weekday headers name the columns; never infer them from left-to-right position.
            var gridHeaders=table.Select((row,index)=>(index,cols:row.cells
                .Where(c=>c.span==1&&c.merge!="continue"&&Weekday(c.text)>=0)
                .Select(c=>(c.col,day:Weekday(c.text))).ToArray()))
                .Where(h=>h.cols.Length==7&&h.cols.Select(c=>c.day).Distinct().Count()==7
                    &&h.cols.Select(c=>c.col).Distinct().Count()==7).Take(2).ToArray();
            if(allowCurrentWeek&&gridHeaders.Length>0)
            {
                bool mentions=table.SelectMany(row=>row.cells).Any(c=>HasName(c.text,name));
                if(gridHeaders.Length!=1){if(mentions)warnings.Add("ambiguous_shift");continue;}
                var header=gridHeaders[0];
                var labels=table.Take(header.index).SelectMany(row=>row.cells)
                    .Select(c=>c.text.Split([':', '：'],2)[0]).ToArray();
                var departments=labels.SelectMany(Roles).Distinct().ToArray();
                if(departments.Length!=1)
                {
                    if(mentions&&!labels.Any(s=>Words(s).Trim() is "ניקיון" or "נקיון" or "cleaning"))warnings.Add("ambiguous_shift");
                    continue;
                }
                var role=departments[0];
                if(!gridRoles.Add(role)){warnings.Add("ambiguous_shift");continue;}
                var today=referenceDate??JerusalemToday();
                var week=today.AddDays(-(int)today.DayOfWeek);
                warnings.Add("assumed_current_week");
                foreach(var row in table.Skip(header.index+1))
                {
                    foreach(var person in row.cells.Where(c=>HasName(c.text,name)))
                    {
                        var columns=header.cols.Where(c=>c.col>=person.col&&c.col<person.col+person.span).ToArray();
                        var hours=row.cells.Where(c=>!header.cols.Any(h=>h.col>=c.col&&h.col<c.col+c.span))
                            .SelectMany(c=>GridTimes(c.text)).Distinct().Take(2).ToArray();
                        if(person.merge=="continue"||columns.Length!=1||hours.Length!=1)
                        {warnings.Add("ambiguous_shift");continue;}
                        var p=hours[0].Split('/');
                        if(p[0]==p[1]){warnings.Add("ambiguous_shift");continue;}
                        found.Add(new(week.AddDays(columns[0].day).ToString("yyyy-MM-dd",CultureInfo.InvariantCulture),p[0],p[1],role));
                    }
                }
                continue;
            }
            var prior=new Dictionary<int,AiDocument.Cell>();
            var lastRole=Array.Empty<string>();
            foreach(var row in table)
            {
                var effective=row.cells.Select(c=>c.merge=="continue"&&prior.TryGetValue(c.col,out var prev)&&prev.merge=="restart"?prev:c).Distinct().ToArray();
                var newRoles=effective.SelectMany(c=>Roles(c.text)).Distinct().ToArray();
                foreach(var cell in row.cells.Where(c=>c.merge!="continue"&&HasName(c.text,name)))
                {
                    var peers=effective.Where(c=>c!=cell).Select(c=>c.text).ToArray();
                    var headers=prior.Where(p=>p.Key>=cell.col&&p.Key<cell.col+cell.span).Select(p=>p.Value.text).Distinct().ToArray();
                    static string[] Unique(IEnumerable<string> items)=>items.Distinct().Take(2).ToArray();
                    var dates=Unique(Labels(cell.text).Concat(peers.Where(PureDate).SelectMany(Labels)));
                    if(dates.Length==0)dates=Unique(headers.Where(PureDate).SelectMany(Labels));
                    var role=Unique(Roles(cell.text).Concat(newRoles));
                    if(role.Length==0)role=Unique(headers.SelectMany(Roles).Concat(lastRole));
                    var nameLines=cell.text.Split('\n').Where(x=>HasName(x,name)).ToArray();
                    var times=Unique(nameLines.SelectMany(Times));
                    // Never attach a different person's inline range to the configured employee.
                    if(times.Length==0&&Times(cell.text).Length==0)times=Unique(peers.Where(PureTime).SelectMany(Times).Concat(headers.Where(PureTime).SelectMany(Times)));
                    if(dates.Length!=1||times.Length!=1||role.Length!=1||!TimePattern().IsMatch(times[0].Replace('/','-')))
                    {warnings.Add("ambiguous_shift");continue;}
                    var parts=times[0].Split('/');
                    if(parts[0]==parts[1]){warnings.Add("ambiguous_shift");continue;}
                    found.Add(new(dates[0],parts[0],parts[1],role[0]));
                }
                if(newRoles.Length==1&&row.cells.All(c=>Times(c.text).Length==0&&!HasName(c.text,name)))lastRole=newRoles;
                foreach(var c in row.cells.Where(c=>c.merge!="continue"&&((PureDate(c.text)&&Labels(c.text).Length!=0)||PureTime(c.text)||Roles(c.text).Length!=0)))
                    for(int col=c.col;col<c.col+c.span;col++)prior[col]=c;
            }
        }
        if(found.Count==0)warnings.Add("no_verified_shifts");
        return (new(name,"Asia/Jerusalem",found.OrderBy(s=>s.date).ThenBy(s=>s.start).ThenBy(s=>s.role).ToArray()),warnings.ToArray());
    }
}
