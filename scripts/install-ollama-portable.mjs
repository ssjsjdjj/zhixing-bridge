// Extract the official CPU/Vulkan runtime without fetching unused CUDA bundles.
import { mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
const root = fileURLToPath(new URL('../', import.meta.url));
const target = path.resolve(root, '.runtime/ollama');
const url = 'https://github.com/ollama/ollama/releases/download/v0.40.12/ollama-windows-amd64.zip';
const size = 1601458136;
const crc32 = bytes => { let crc = -1; for (const byte of bytes) { crc ^= byte; for (let i=0;i<8;i++) crc=(crc>>>1)^(0xedb88320 & -(crc & 1)); } return (crc^-1)>>>0; };
async function range(start,end) {
  for (let attempt=0;attempt<3;attempt++) {
    try {
      const r=await fetch(url,{headers:{Range:`bytes=${start}-${end}`},signal:AbortSignal.timeout(90000)});
      if (r.status!==206 || r.headers.get('content-range')!==`bytes ${start}-${end}/${size}`) throw new Error('Official download server did not honor byte range.');
      const b=Buffer.from(await r.arrayBuffer());if(b.length!==end-start+1)throw new Error('Incomplete official download range.');return b;
    } catch(error) { if(attempt===2)throw error; }
  }
}
const central = await range(size-131072,size-1);
const entries=[];
for(let p=0;(p=central.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]),p))>=0;) {
  const n=central.readUInt16LE(p+28);if(p+46+n>central.length)break;
  const name=central.subarray(p+46,p+46+n).toString();
  if(!name.endsWith('/') && !name.includes('/cuda_v')) entries.push({name,method:central.readUInt16LE(p+10),crc:central.readUInt32LE(p+16),compressed:central.readUInt32LE(p+20),size:central.readUInt32LE(p+24),offset:central.readUInt32LE(p+42)});
  p+=46+n+central.readUInt16LE(p+30)+central.readUInt16LE(p+32);
}
if(!entries.some(e=>e.name==='ollama.exe') || !entries.some(e=>e.name.endsWith('/ggml-vulkan.dll')))throw new Error('Official archive lacks expected runtime.');
let cursor=0,completed=0;
const manifest=[];
console.log(`Preparing ${entries.length} official CPU/Vulkan files (${Math.round(entries.reduce((a,e)=>a+e.compressed,0)/1048576)} MB compressed).`);
await Promise.all(Array.from({length:6},async()=>{
  while(cursor<entries.length){
    const entry=entries[cursor++];const destination=path.resolve(target,entry.name);
    if(!destination.startsWith(target+path.sep))throw new Error('Unsafe ZIP path.');
    const existing=await stat(destination).catch(()=>null);
    if(existing?.size===entry.size){completed++;continue;}
    const header=await range(entry.offset,entry.offset+29);
    if(header.readUInt32LE(0)!==0x04034b50)throw new Error('Invalid ZIP local header.');
    const start=entry.offset+30+header.readUInt16LE(26)+header.readUInt16LE(28);
    const parts=[];const chunk=4*1024*1024;
    for(let i=0;i<entry.compressed;i+=chunk)parts.push({start:start+i,end:Math.min(start+entry.compressed-1,start+i+chunk-1)});
    const bytes=Buffer.concat(await Promise.all(parts.map(p=>range(p.start,p.end))));
    const data=entry.method===8?inflateRawSync(bytes):bytes;
    if(data.length!==entry.size || crc32(data)!==entry.crc)throw new Error(`CRC failed: ${entry.name}`);
    await mkdir(path.dirname(destination),{recursive:true});await writeFile(destination,data);
    manifest.push({name:entry.name,sha256:createHash('sha256').update(data).digest('hex'),size:data.length});
    console.log(`${++completed}/${entries.length} ${entry.name}`);
  }
}));
await writeFile(path.join(target,'runtime-provenance.json'),JSON.stringify({release:'v0.40.12',source:url,backend:'cpu+vulkan',verification:'HTTPS official source and ZIP entry CRC32',files:manifest},null,2));
console.log('Official portable Ollama CPU/Vulkan runtime is ready.');
