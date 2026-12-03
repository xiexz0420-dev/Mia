import test from 'node:test';
import assert from 'node:assert/strict';
import { attachViewData } from '../src/view-controller.js';
import { calculateCost, readAggregateTotals } from '../src/metrics.js';

test('a selector notification during a pending query immediately queues the latest refresh', async () => {
  const host = fakeHost([]);
  let finishOld;
  let calls = 0;
  host.getData = () => ++calls === 1 ? new Promise(resolve => { finishOld = resolve; }) : Promise.resolve([['latest']]);
  const seen = [];
  const binding = attachViewData(host, { onConfig() {}, onData: data => seen.push(data), onError: () => assert.fail('query should succeed') });
  const initial = binding.refresh();
  await binding.refresh(true);
  finishOld([['outdated']]);
  await initial;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  assert.deepEqual(seen, [[['latest']]]);
  binding.dispose();
});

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

test('首次汇总请求没有返回时，只重试一次并显示有效结果', async () => {
  const host = fakeHost([]);
  let calls = 0;
  host.getData = () => ++calls === 1 ? new Promise(() => {}) : Promise.resolve([[12, 120, 24, 6]]);
  let latest;
  const binding = attachViewData(host, { onConfig() {}, onData: data => { latest = data; }, onError: () => assert.fail('第二次读取应成功') }, { requestTimeoutMs: 5 });
  await binding.refresh();
  assert.equal(calls, 2);
  assert.deepEqual(latest, [[12, 120, 24, 6]]);
  binding.dispose();
});

test('旧查询等待期间更改配置，旧查询结束后读取新配置数据', async () => {
  const host = fakeHost([]);
  let resolveOld;
  let calls = 0;
  host.getData = () => ++calls === 1 ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve([[24, 240, 48, 12]]);
  const values = [];
  const binding = attachViewData(host, { onConfig() {}, onData: data => values.push(data), onError: () => assert.fail('读取不应失败') });
  const first = binding.refresh();
  host.changeConfig({ example: true });
  await new Promise(resolve => setImmediate(resolve));
  resolveOld([[1, 1, 1, 1]]);
  await first;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(values, [[[24, 240, 48, 12]]]);
  binding.dispose();
});

test('异步重建筛选卡后才接收数据，期间的数据通知不会交给旧控件', async () => {
  const host = fakeHost([[200, 10000, 400, 100]]);
  let finishSetup;
  const values = [];
  const binding = attachViewData(host, {
    onConfig: () => new Promise(resolve => { finishSetup = resolve; }),
    onData: data => values.push(data), onError: () => assert.fail('配置不应失败'),
  });
  host.changeConfig({ metric: 'FILTERS' });
  await Promise.resolve();
  const latest = [['Example', 5]];
  host.changeData(latest);
  assert.deepEqual(values, []);
  finishSetup();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(values, [latest]);
  binding.dispose();
});

test('连续更改配置时，较慢的旧配置不能覆盖最后的控件与数据', async () => {
  const host = fakeHost([[200, 10000, 400, 100]]);
  let finishFirst;
  const configured = [];
  const values = [];
  const binding = attachViewData(host, {
    async onConfig(config) {
      if (config === 'first') await new Promise(resolve => { finishFirst = resolve; });
      configured.push(config);
    },
    onData: data => values.push(data), onError: () => assert.fail('配置不应失败'),
  });
  host.changeConfig('first');
  await Promise.resolve();
  host.changeConfig('second');
  host.changeConfig('last');
  host.changeData([['New example', 9]]);
  finishFirst();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(configured, ['first', 'last']);
  assert.deepEqual(values, [[['New example', 9]]]);
  binding.dispose();
});
