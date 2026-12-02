import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeParameter, decodeParameter, createMatchRange, MATCH_FIELD } from '../src/parameter-model.js';

test('共享参数可以区分全部、空白及普通文本选择', () => {
  for (const value of [null, '', 'Example audience', "Example's product+variant"]) {
    assert.equal(decodeParameter(encodeParameter(value)), value);
  }
});

test('成本只选择专用命中标记，并拒绝使用其他同类型字段', () => {
  assert.throws(() => createMatchRange({ id: 'synthetic-field', name: 'Other field', type: 20 }));
  const range = createMatchRange({ id: 'synthetic-field', name: MATCH_FIELD, type: 20 });
  assert.equal(range.type, 'ALL');
  assert.deepEqual(range.filterInfo.conditions.map(condition => [condition.fieldId, condition.value]), [['synthetic-field', 1]]);
});
