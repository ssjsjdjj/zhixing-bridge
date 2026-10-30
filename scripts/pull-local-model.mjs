import { loadLocalConfig } from './local-config.mjs';

const { baseURL: origin, model, baseSource } = await loadLocalConfig();
console.log(`Preparing ${model} at ${origin} (${baseSource}).`);
const response = await fetch(`${origin}/api/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: true }), redirect: 'error' });
if (!response.ok) throw new Error(`Local model download request failed (${response.status}).`);
const reader = response.body.getReader(), decoder = new TextDecoder();
let buffer = '', last = 0, lastStatus = '', success = false;
while (true) {
  const { value, done } = await reader.read(); if (done) break;
  buffer += decoder.decode(value, { stream: true });
  let newline;
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0,newline); buffer = buffer.slice(newline+1); if(!line.trim())continue;
    const item = JSON.parse(line); if(item.error)throw new Error(item.error);
    if(item.status==='success')success=true;
    if(item.status!==lastStatus || Date.now()-last>=5000) {
      console.log(item.total ? `${item.status}: ${Math.round((item.completed||0)/1048576)}/${Math.round(item.total/1048576)} MB` : item.status);
      last=Date.now();lastStatus=item.status;
    }
  }
}
if(!success)throw new Error('Model download ended without a success result.');
console.log(`Local model ready: ${model}`);
