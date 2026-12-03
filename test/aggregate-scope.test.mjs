import test from 'node:test';
import assert from 'node:assert/strict';
import { createSelectedAggregateCondition, readCurrentAggregate } from '../src/aggregate-scope.js';
import { FILTER_DIMENSIONS } from '../src/filter-model.js';
import { MASKED_FIELDS } from '../src/parameter-model.js';

const names = ['类型', ...FILTER_DIMENSIONS.map(d => d.label), ...Object.values(MASKED_FIELDS).map(f => f.source)];
const categories = names.map((fieldName, index) => ({ fieldName, fieldId: `synthetic-${index}`, fieldType: 1 }));
const selections = Object.fromEntries(FILTER_DIMENSIONS.map(d => [d.key, null]));
const saved = { tableId: 'synthetic-table', groups: [{ fieldId: 'synthetic-month' }], series: [{ fieldId: 'old-masked-field', rollup: 'SUM' }] };

test('cost query applies the current shared conditions directly to four raw SUM fields', () => {
  const result = createSelectedAggregateCondition(saved, categories, { ...selections, month: '示例月份', audience: '示例人群', product: '' });
  assert.equal(result.dataRange.filterInfo.conditions.length, 4);
  assert.deepEqual(result.dataRange.filterInfo.conditions.map(c => [c.operator, c.value]), [['is', '达人'], ['is', '示例月份'], ['is', '示例人群'], ['isEmpty', null]]);
  assert.deepEqual(result.series.map(s => s.fieldId), Object.values(MASKED_FIELDS).map(f => categories.find(c => c.fieldName === f.source).fieldId));
  assert.deepEqual(saved.series, [{ fieldId: 'old-masked-field', rollup: 'SUM' }]);
});

test('changing a selector while the request is pending discards the older scope and re-queries', async () => {
  let current = { ...selections, audience: '示例A' };
  const store = { read: async key => current[key] };
  const queried = [];
  const result = await readCurrentAggregate({ store, categories, saved, query: async conditions => {
    queried.push(conditions[0]);
    if (queried.length === 1) { current = { ...current, audience: '示例B' }; return [['old']]; }
    return [['current']];
  } });
  assert.deepEqual(result, [['current']]);
  assert.equal(queried.length, 2);
  assert.equal(queried[1].dataRange.filterInfo.conditions.at(-1).value, '示例B');
});

test('bulk parameter reads use two control-row RPCs per verified aggregate, not twelve cell RPCs', async () => {
  let reads = 0;
  const store = { readAll: async () => { ++reads; return { ...selections }; }, read: () => assert.fail('individual reads must not run') };
  const result = await readCurrentAggregate({ store, categories, saved, query: async () => [['current']] });
  assert.deepEqual(result, [['current']]);
  assert.equal(reads, 2);
});
