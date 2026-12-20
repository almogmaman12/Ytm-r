'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {parseWorkSchedule,diffWorkSchedules,formatScheduleText,formatScheduleIcs}=require('./work-schedule');
const opts={employeeName:'אופיר',referenceDate:'2026-12-22'};
const cell=(text,col,span=1,merge='')=>({text,col,span,merge});
const row=(...cells)=>({cells});
const sample={tables:[[
  row(cell('22/12/2026',2,2)),
  row(cell('קבלה',0,1,'restart'),cell('10:00–18:00',1),cell('נטע, אופיר',2),cell('אופירה',3)),
  row(cell('',0,1,'continue'),cell('20:00-01:00',1),cell('אופיר דנה',2),cell('שחר',3)),
],[
  row(cell('23.12.2026',2)),
  row(cell('טכנאים',0),cell('09:30 עד 12:00',1),cell('אופיר\nנועם',2))
]]};
test('extracts exact employee, multiple tables, merged cells and overnight time',()=>{
  const s=parseWorkSchedule(sample,opts);
  assert.deepEqual(s.warnings,[]);
  assert.equal(s.week,'2026-12-20/2026-12-26');
  assert.deepEqual(s.shifts.map(x=>[x.date,x.start,x.end,x.endDate,x.role,x.durationMinutes]),[
    ['2026-12-22','10:00','18:00','2026-12-22','קבלה',480],
    ['2026-12-22','20:00','01:00','2026-12-23','קבלה',300],
    ['2026-12-23','09:30','12:00','2026-12-23','טכנאי',150]
  ]);
  assert.equal(s.totalHours,15.5);
  assert.equal(s.months[0].totalHours,15.5);
  assert.doesNotMatch(JSON.stringify(s),/נטע|אופירה|דנה|נועם|שחר/);
  assert.match(formatScheduleText(s),/אופיר \| 22\/12\/2026 \| 10:00–18:00 \| קבלה/u);
  assert.match(formatScheduleIcs(s),/DTEND;TZID=Asia\/Jerusalem:20261223T010000/);
});
test('fails closed for mixed names and times, uncertain role/date and absent employee',()=>{
  const table=(...rows)=>({tables:[{rows}]});
  const s=parseWorkSchedule(table(['22.12.2026','קבלה','אופיר 10:00–12:00; דנה 14:00–16:00']),opts);
  assert.deepEqual(s.shifts,[]);
  assert.ok(s.warnings.includes('ambiguous_employee_time_assignment'));
  const uncertain=parseWorkSchedule(table(['קבלה טכנאי','אופיר','09:00–11:00']),opts);
  assert.deepEqual(uncertain.shifts,[]);
  assert.ok(uncertain.warnings.includes('ambiguous_or_missing_date'));
  assert.ok(uncertain.warnings.includes('ambiguous_or_missing_role'));
  assert.deepEqual(parseWorkSchedule(table(['22.12.2026','קבלה','אופירה','09:00–11:00']),opts).shifts,[]);
});
test('handles week replacements and distinguishes edits and removals',()=>{
  const prev=parseWorkSchedule(sample,opts);
  const next=parseWorkSchedule({tables:[{rows:[['22.12.2026','קבלה','אופיר','10:00-17:00'],['30.12.2026','טכנאי','אופיר','10:00-16:00']]}]},opts);
  const change=diffWorkSchedules(prev,next);
  assert.equal(change.changed.length,1);
  assert.equal(change.removed.length,2);
  assert.equal(change.added.length,1);
  assert.equal(next.weeks.length,2);
  assert.equal(next.shifts.length,1);
});
test('uses an unambiguous explicit week range for abbreviated headings',()=>{
  const s=parseWorkSchedule({paragraphs:['סידור שבועי 20/12/2026 – 26/12/2026'],tables:[
    [row(cell('יום שלישי 22/12',2)), row(cell('קבלה',0),cell('10:00–18:00',1),cell('אופיר, נוי',2))]
  ]},opts);
  assert.equal(s.shifts[0].date,'2026-12-22');
  assert.equal(s.totalHours,8);
});
