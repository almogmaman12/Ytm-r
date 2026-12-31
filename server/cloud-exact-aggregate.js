'use strict';
// Local SQL helper for explicit, trusted column/alias names. SQLite integer
// SUM is bounded to int64, unlike PostgreSQL numeric SUM(bigint). Split sums
// into exact integer components and reconstruct with BigInt. No floating
// point arithmetic or extra query is used.
const base=1000000000,decimal=v=>typeof v==='string'&&/^(?:0|-?[1-9]\d{0,18})$/.test(v)&&
  BigInt(v)>=-9223372036854775808n&&BigInt(v)<=9223372036854775807n;
const identifier=v=>{if(typeof v!=='string'||!/^[a-z][a-z_]*$/.test(v))throw Error('Invalid aggregate identifier');return v;};
function parts(column,alias,{empty=false}={}){
  const c=identifier(column),a=identifier(alias);
  const sum=x=>empty?'coalesce(sum('+x+'),0)':'sum('+x+')';
  return sum(c+'/'+base)+' AS '+a+'_hi,'+sum(c+'%'+base)+' AS '+a+'_lo';
}
function projection(alias,source=alias){
  const a=identifier(alias),s=identifier(source);
  return 'CAST('+s+'_hi AS TEXT) AS '+a+'_hi,CAST('+s+'_lo AS TEXT) AS '+a+'_lo';
}
function decode(row,aliases){
  const result={...row};
  for(const name of aliases){
    const a=identifier(name),hi=row[a+'_hi'],lo=row[a+'_lo'];
    if(!decimal(hi)||!decimal(lo))throw Error('Portable aggregate unconfirmed');
    result[a]=(BigInt(hi)*BigInt(base)+BigInt(lo)).toString();
    delete result[a+'_hi'];delete result[a+'_lo'];
  }
  return result;
}
function descending(alias){
  const a=identifier(alias),hi=a+'_hi',lo=a+'_lo',remainder='('+lo+'%'+base+')';
  // Euclidean normalization permits exact signed ordering (including
  // negative and positive remainder mixtures). SQLite promotes arithmetic
  // overflow to REAL: deliberately fail rather than sort rounded values.
  const quotient='('+hi+'+('+lo+'/'+base+')-CASE WHEN '+remainder+'<0 THEN 1 ELSE 0 END)';
  const exact='CASE WHEN typeof('+quotient+")='integer' THEN "+quotient+' ELSE abs(-9223372036854775808) END';
  return exact+' DESC, (('+remainder+'+'+base+')%'+base+') DESC';
}
module.exports={parts,projection,decode,descending};
