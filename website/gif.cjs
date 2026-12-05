'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
function quantize(rgba){
  const bins=new Map(),keys=new Uint16Array(rgba.length/4);
  for(let i=0,j=0;i<rgba.length;i+=4,j++){
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2],k=(r>>3)*1024+(g>>3)*32+(b>>3);keys[j]=k;
    const v=bins.get(k)||{key:k,count:0,sum:[0,0,0],rgb:[r>>3,g>>3,b>>3]};v.count++;v.sum[0]+=r;v.sum[1]+=g;v.sum[2]+=b;bins.set(k,v);
  }
  const box=values=>{let min=[31,31,31],max=[0,0,0],count=0;for(const v of values){count+=v.count;for(let c=0;c<3;c++){min[c]=Math.min(min[c],v.rgb[c]);max[c]=Math.max(max[c],v.rgb[c]);}}const ranges=max.map((v,c)=>v-min[c]),axis=ranges.indexOf(Math.max(...ranges));return {values,count,axis,score:values.length>1?ranges[axis]*Math.sqrt(count):0};};
  const boxes=[box([...bins.values()])];
  while(boxes.length<256){let n=0;for(let i=1;i<boxes.length;i++)if(boxes[i].score>boxes[n].score)n=i;const selected=boxes[n];if(!selected.score)break;
    const vals=selected.values.sort((a,b)=>a.rgb[selected.axis]-b.rgb[selected.axis]);let sum=0,cut=0;while(cut<vals.length-1&&sum<selected.count/2){sum+=vals[cut++].count;}cut=Math.max(1,Math.min(vals.length-1,cut));boxes.splice(n,1,box(vals.slice(0,cut)),box(vals.slice(cut)));
  }
  const palette=Buffer.alloc(768),lookup=new Uint8Array(32768);
  boxes.forEach((b,i)=>{const sums=[0,0,0];for(const v of b.values){lookup[v.key]=i;for(let c=0;c<3;c++)sums[c]+=v.sum[c];}for(let c=0;c<3;c++)palette[i*3+c]=Math.round(sums[c]/b.count);});
  const pixels=Buffer.alloc(keys.length);for(let i=0;i<keys.length;i++)pixels[i]=lookup[keys[i]];return {palette,pixels};
}
function compress(pixels){
  // GIF LZW with an early reset before the nine-bit dictionary fills.
  // This avoids changing code widths and keeps a predictable, bounded encoder.
  let bits=0,acc=0;const out=[];const emit=c=>{acc|=c<<bits;bits+=9;while(bits>=8){out.push(acc&255);acc>>>=8;bits-=8;}};
  let table=new Map(),next=258,prefix=pixels[0];emit(256);
  for(let i=1;i<pixels.length;i++){const s=pixels[i],key=prefix*256+s,found=table.get(key);if(found!==undefined){prefix=found;continue;}emit(prefix);if(next<510)table.set(key,next++);else{emit(256);table=new Map();next=258;}prefix=s;}
  emit(prefix);emit(257);if(bits)out.push(acc&255);
  const data=Buffer.from(out),blocks=[];for(let i=0;i<data.length;i+=255){const part=data.subarray(i,i+255);blocks.push(Buffer.from([part.length]),part);}blocks.push(Buffer.from([0]));return Buffer.concat(blocks);
}
const le=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b;};
function writeGif(file,width,height,frames,delay=200){
  assert(Number.isInteger(width)&&width>0&&width<=1024&&Number.isInteger(height)&&height>0&&height<=2048&&frames.length>0&&frames.length<=60);
  const chunks=[Buffer.from('GIF89a'),le(width),le(height),Buffer.from([0xf0,0,0,0,0,0,255,255,255]),Buffer.from([0x21,0xff,11]),Buffer.from('NETSCAPE2.0'),Buffer.from([3,1,0,0,0])];
  for(const rgba of frames){assert.equal(rgba.length,width*height*4);const {palette,pixels}=quantize(rgba);chunks.push(Buffer.from([0x21,0xf9,4,4]),le(delay),Buffer.from([0,0,0x2c]),le(0),le(0),le(width),le(height),Buffer.from([0x87]),palette,Buffer.from([8]),compress(pixels));}
  chunks.push(Buffer.from([0x3b]));fs.writeFileSync(file,Buffer.concat(chunks));
}
module.exports={writeGif};
