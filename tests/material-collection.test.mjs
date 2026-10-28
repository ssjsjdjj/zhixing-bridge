import test from 'node:test';
import assert from 'node:assert/strict';
import { appendMaterials } from '../dist/material-collection.mjs';

test('notice source label is reserved and duplicate material names remain distinct', () => {
  const documents = [];
  const added = appendMaterials(documents, [{ id: 'a', name: '通知原文', text: '个人材料' }, { id: 'b', name: '通知原文（材料）', text: '个人材料2' }]);
  assert.deepEqual(added.map((item) => item.name), ['通知原文（材料）', '通知原文（材料） (2)']);
  assert.ok(!documents.some((item) => item.name === '通知原文'));
});

test('capacity is checked at commit time and rejected additions leave the list untouched', () => {
  const documents = Array.from({ length: 39 }, (_, index) => ({ id: String(index), name: `${index}.txt`, text: '已存在' }));
  appendMaterials(documents, [{ id: 'pasted', name: '识别等待期间的粘贴.txt', text: '新材料' }]);
  const before = structuredClone(documents);
  assert.throws(() => appendMaterials(documents, [{ id: 'ocr', name: '新识别.png', text: '识别结果' }]), /最多支持40份/);
  assert.deepEqual(documents, before);
});
