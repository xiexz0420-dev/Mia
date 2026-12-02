import test from 'node:test';
import assert from 'node:assert/strict';
import { attachSharedScope, withLiveViewFilter } from '../src/shared-scope.js';

test('没有数据事件时，视图筛选改变仍会重新读取汇总；不重复查询相同范围', async () => {
  let tick;
  let filter = { conjunction: 'and', conditions: [] };
  const values = [];
  let queries = 0;
  const binding = attachSharedScope({
    getFilter: async () => filter,
    getAggregate: async info => { queries++; return info.conditions.length ? [[20, 200, 40, 10]] : [[100, 1000, 100, 20]]; },
  }, { onData: data => values.push(data), onError: () => assert.fail('汇总不应失败') }, {
    schedule: fn => { tick = fn; return 1; }, unschedule() {},
  });
  await binding.refresh();
  await tick();
  assert.equal(queries, 1);
  filter = { conjunction: 'and', conditions: [{ fieldId: 'synthetic-persona', operator: 'is', value: 'Example' }] };
  await tick();
  assert.equal(queries, 2);
  assert.deepEqual(values.at(-1), [[20, 200, 40, 10]]);
  await binding.refresh(true);
  assert.equal(queries, 3);
  binding.dispose();
});

test('慢汇总期间的定时检查不会并发或导致旧请求永远无法显示', async () => {
  let complete;
  let calls = 0;
  let cleared = false;
  const values = [];
  const binding = attachSharedScope({
    getFilter: async () => null,
    getAggregate: () => { calls++; return new Promise(resolve => { complete = resolve; }); },
  }, { onData: data => values.push(data), onError: () => assert.fail('汇总不应失败') }, {
    schedule: () => 1, unschedule: () => { cleared = true; },
  });
  const first = binding.refresh();
  await Promise.resolve();
  binding.refresh(); binding.refresh();
  assert.equal(calls, 1);
  complete([[1, 10, 2, 1]]);
  await first;
  assert.equal(values.length, 1);
  binding.dispose();
  assert.equal(cleared, true);
});

test('显式使用最新视图条件，并保留原有分组及四项汇总', () => {
  const original = [{ tableId: 'synthetic-table', dataRange: { type: 'VIEW', viewId: 'synthetic-view' }, groups: [{ fieldId: 'synthetic-month' }], series: [{ fieldId: 'synthetic-cost', rollup: 'SUM' }] }];
  const filter = { conjunction: 'and', conditions: [] };
  const next = withLiveViewFilter(original, filter);
  assert.deepEqual(next[0].dataRange, { type: 'ALL', filterInfo: filter });
  assert.equal(next[0].series, original[0].series);
  assert.equal(next[0].groups, original[0].groups);
  assert.equal(original[0].dataRange.type, 'VIEW');
});
