import test from 'node:test';
import assert from 'node:assert/strict';
import { attachViewData } from '../src/view-controller.js';
import { calculateCost, readAggregateTotals } from '../src/metrics.js';

function fakeHost(initial) {
  let data = initial;
  let dataCallback;
  let configCallback;
  return {
    getData: async () => data,
    onDataChange: callback => { dataCallback = callback; return () => { dataCallback = null; }; },
    onConfigChange: callback => { configCallback = callback; return () => { configCallback = null; }; },
    changeData(next) { data = next; dataCallback?.({ data: next }); },
    changeConfig(next) { configCallback?.({ data: next }); },
  };
}

test('宿主发出筛选/同步变更后，使用新合计数重算', async () => {
  const host = fakeHost([[200, 10000, 400, 100]]);
  let latest;
  const binding = attachViewData(host, {
    onConfig() {},
    onData(data) { latest = calculateCost('CPC', readAggregateTotals(data)); },
    onError() { assert.fail('不应产生错误'); },
  });
  await binding.refresh();
  assert.equal(latest, .5);
  host.changeData([[80, 1000, 40, 10]]);
  assert.equal(latest, 2);
  host.changeData([[90, 1200, 60, 12]]);
  assert.equal(latest, 1.5);
  binding.dispose();
  host.changeData([[1, 1, 1, 1]]);
  assert.equal(latest, 1.5);
});

test('较早请求迟到时，不覆盖更新后的筛选结果', async () => {
  let resolveInitial;
  const host = fakeHost([[200, 10000, 400, 100]]);
  host.getData = () => new Promise(resolve => { resolveInitial = resolve; });
  const values = [];
  const binding = attachViewData(host, { onConfig() {}, onData(data) { values.push(data); }, onError() {} });
  const request = binding.refresh();
  const newer = [[80, 1000, 40, 10]];
  host.changeData(newer);
  resolveInitial([[200, 10000, 400, 100]]);
  await request;
  assert.deepEqual(values, [newer]);
  binding.dispose();
});
