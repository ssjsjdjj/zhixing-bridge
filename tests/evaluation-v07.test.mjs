import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadFrozenDataset, localUrl, wilson, percentile, inspectReferences, metrics, acceptance, parseArgs, claimHoldout, assertLocalHealth, assertRealInference, summarizeAnalysis } from '../scripts/evaluate-v07.mjs';

test('100 cases and baseline remain frozen with isolated split groups and valid annotations', async () => {
  const dev = (await loadFrozenDataset()).dataset;
  const holdout = (await loadFrozenDataset('holdout')).dataset;
  assert.equal(dev.cases.length, 60); assert.equal(holdout.cases.length, 40);
  assert.equal(dev.dataKind, 'synthetic'); assert.equal(dev.externalRealDocuments, 0);
  for (const key of ['sourceGroup', 'applicantGroup']) {
    const values = new Set(dev.cases.map(item => item[key]));
    assert.ok(holdout.cases.every(item => !values.has(item[key])), `${key} must be disjoint`);
  }
  assert.deepEqual(Object.fromEntries(['supported','contradicted','insufficient'].map(label=>[label,dev.cases.filter(item=>item.expected.semanticVerdict===label).length])),{supported:20,contradicted:20,insufficient:20});
  assert.ok([...dev.cases,...holdout.cases].every(item=>item.expected.structuralShouldPass));
});

test('local runner rejects remote/cloud/unconfigured endpoints before material requests', () => {
  assert.equal(localUrl('http://127.0.0.1:4174/'),'http://127.0.0.1:4174');
  for(const value of ['https://127.0.0.1','http://example.com','http://127.0.0.1/path','http://key@localhost','http://localhost?x=y']) assert.throws(()=>localUrl(value));
  const health={ok:true,provider:'ollama',localAvailable:true,modelConfigured:true};
  assert.doesNotThrow(()=>assertLocalHealth(health));
  for(const patch of [{provider:'qwen'},{localAvailable:false},{modelConfigured:false},{ok:false}]) assert.throws(()=>assertLocalHealth({...health,...patch}));
});

test('actual inference requires tokens, latency, raw labels and both bound sources', () => {
  const value={engine:'hybrid',provider:'ollama',modelUsage:{total_tokens:10},modelLatencyMs:5,semanticAudit:{tasks:[{semanticStatus:'supported',modelJudgement:{status:'supported'},evidence:[{source:'通知原文'},{source:'项目说明书.txt'}]}]}};
  assert.doesNotThrow(()=>assertRealInference(value));
  for(const patch of [{engine:'rules'},{provider:'qwen'},{modelUsage:{total_tokens:0}},{modelLatencyMs:0},{semanticAudit:{tasks:[]}}]) assert.throws(()=>assertRealInference({...value,...patch}));
  assert.throws(()=>assertRealInference({...value,semanticAudit:{tasks:[{semanticStatus:'supported',evidence:[{source:'通知原文'}]}]}}));
});

test('valid citation positions do not accept fabricated lines, quotes or sources', () => {
  const input={notice:'要求目标',documents:[{name:'材料',text:'第一行\n正文'}]};
  const value=inspectReferences({evidence:[{source:'材料',line:2,quote:'正文'},{source:'材料',line:1,quote:'正文'},{source:'不存在',line:1,quote:'正文'}]},input);
  assert.equal(value.total,3);assert.equal(value.valid,1);assert.equal(value.invalid.length,2);
});

test('raw model labels remain distinct from rule-corrected final semantic labels', () => {
  const input={notice:'目标要求\n方法要求',documents:[{id:'p',name:'项目说明书.txt',text:'目标\n方法'}]};
  const criteria=['goal','method'].map((kind,index)=>({kind,semanticStatus:'contradicted',noticeEvidence:[{source:'通知原文',line:index+1,quote:index?'方法要求':'目标要求'}],materialEvidence:[{source:'项目说明书.txt',line:index+1,quote:index?'方法':'目标'}]}));
  const entry={id:'test',scenario:'off-topic',input,expected:{shouldPass:false,structuralShouldPass:true,semanticVerdict:'contradicted',criteria}};
  const analysis={requirements:[{id:'p',structuralContentStatus:'pass',contentStatus:'fail'}],semanticAudit:{version:'0.7',status:'fail',tasks:['goal','method'].map((kind,index)=>({kind,documentId:'p',semanticStatus:'insufficient',modelJudgement:{status:'contradicted'},evidence:[criteria[index].noticeEvidence[0],criteria[index].materialEvidence[0]]}))}};
  const result=summarizeAnalysis(analysis,entry,{passed:false,checks:[]},10);
  assert.equal(result.semantic.actual,'contradicted'); assert.equal(result.semantic.final,'insufficient');
  const value=metrics([result]);
  assert.equal(value.semanticLabelAccuracy.estimate,1);assert.equal(value.finalSemanticLabelAccuracy.estimate,0);assert.equal(value.ruleChangedModelLabels,2);
  const unreviewed=structuredClone(analysis);
  unreviewed.semanticAudit.status='review';
  for(const task of unreviewed.semanticAudit.tasks) { task.modelJudgement=null;task.semanticStatus='review'; }
  const pending=summarizeAnalysis(unreviewed,entry,{passed:false,checks:[]},5);
  assert.equal(pending.semantic.actual,'pending');assert.equal(pending.semantic.final,'pending');
  assert.equal(pending.semantic.criteria[0].evidence.total,0,'unreviewed candidate evidence is not raw model evidence');
});

function sample(expectedPass, disposition, label='pending', error=null) {
  const expected=expectedPass?'supported':'contradicted';
  return {id:String(expectedPass),scenario:'test',expectedPass,actualPass:disposition==='pass',decisionCorrect:!error&&(disposition==='pass')===expectedPass,expectedStructuralPass:true,structuralPass:!error,structuralCorrect:!error,semantic:{criteria:['goal','method'].map(kind=>({kind,actual:label,final:label,expected,correct:label===expected,finalCorrect:label===expected,taskCount:1,positionMatchesAnnotation:false,relevantCorrectCitation:false}))},disposition,evidence:{total:1,valid:1,invalid:[]},elapsedMs:10,modelLatencyMs:null,tokens:0,error};
}

test('all-review cannot masquerade as model quality, while explicit rules review is a separate policy', () => {
  const results=[sample(true,'review'),sample(false,'review')];
  const value=metrics(results);
  assert.equal(value.unsafeFalseAccepted,0);assert.equal(value.normalAccepted,0);assert.equal(value.semanticCoverage,0);assert.equal(value.semanticLabelAccuracy.estimate,0);
  assert.equal(acceptance(results,'local-model').passed,false);
  assert.equal(acceptance(results,'rules').passed,true);
  assert.equal(acceptance([sample(true,'reject'),sample(false,'reject')],'rules').passed,false);
});

test('runtime failures count as neither correct semantic labels nor successful dangerous blocking', () => {
  const result=sample(false,'error','pending','HTTP timeout');
  result.semantic=null;
  const value=metrics([result]);
  assert.equal(value.errorCount,1);assert.equal(value.unsafeBlockedWithoutError,0);assert.equal(value.semanticLabelAccuracy.estimate,0);assert.equal(acceptance([result],'local-model').passed,false);
});

test('Wilson intervals expose zero-event uncertainty and percentiles use explicit nearest rank', () => {
  assert.equal(wilson(0,0),null);assert.equal(wilson(0,40).estimate,0);assert.ok(wilson(0,40).upper>.08);
  assert.equal(percentile([10,40,20,30],.5),20);assert.equal(percentile([10,40,20,30],.95),40);assert.equal(percentile([], .5),null);
});

test('holdout cannot be previewed in rules mode or silently rerun after an attempted first run', async () => {
  assert.deepEqual(parseArgs([]).mode,'rules');assert.equal(parseArgs([]).split,'development');
  assert.throws(()=>parseArgs(['--split','holdout']));
  assert.throws(()=>parseArgs(['--split','holdout','--ack-sealed-once']));
  const options=parseArgs(['--mode','local-model','--split','holdout','--ack-sealed-once']);
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'zhixing-v07-ledger-'));
  try {
    const first=await claimHoldout(directory,options,'first');assert.equal(first.exposure,'sealed-first-attempt');
    await assert.rejects(claimHoldout(directory,options,'second'),/already attempted/);
    const exposed=await claimHoldout(directory,{...options,exposed:true},'third');assert.equal(exposed.exposure,'exposed-development');
    assert.equal(JSON.parse(await fs.readFile(path.join(directory,'holdout-first-attempt.json'),'utf8')).runId,'first');
  } finally { await fs.unlink(path.join(directory,'holdout-first-attempt.json')); await fs.rmdir(directory); }
});
