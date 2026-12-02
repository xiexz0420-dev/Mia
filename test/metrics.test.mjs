import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCost, formatCost, readAggregateTotals, createDataCondition } from '../src/metrics.js';

test('以合成数据验证三个指标的公式和单位', () => {
  const totals = { spend: 200, exposure: 10000, reading: 400, engagement: 100 };
  assert.equal(formatCost(calculateCost('CPM', totals)), '20.00');
  assert.equal(formatCost(calculateCost('CPC', totals)), '0.50');
  assert.equal(formatCost(calculateCost('CPE', totals)), '2.00');
});

test('按合计数相除，避免各记录成本的简单平均', () => {
  const totals = { spend: 100 + 900, exposure: 1000 + 9000, reading: 10 + 900, engagement: 5 + 300 };
  assert.equal(formatCost(calculateCost('CPC', totals)), '1.10');
  assert.notEqual(calculateCost('CPC', totals), ((100 / 10) + (900 / 900)) / 2);
});

test('0花费有效，0或缺失分母显示空值', () => {
  assert.equal(calculateCost('CPE', { spend: 0, engagement: 25 }), 0);
  for (const denominator of [0, -1, null, NaN, Infinity]) {
    assert.equal(calculateCost('CPE', { spend: 100, engagement: denominator }), null);
  }
  assert.equal(formatCost(null), '—');
});

test('同一筛选组内的0效果花费也计入分子', () => {
  assert.equal(calculateCost('CPC', { spend: 300 + 100, reading: 10 + 0 }), 40);
});

test('读取SDK的汇总结果，不依赖达人行或链接', () => {
  const totals = readAggregateTotals([
    [{ value: '' }, { value: '花费' }, { value: '曝光' }, { value: '阅读' }, { value: '互动' }],
    [{ value: '' }, { value: 200 }, { value: 10000 }, { value: 400 }, { value: 100 }],
  ]);
  assert.deepEqual(totals, { spend: 200, exposure: 10000, reading: 400, engagement: 100 });
});

test('意外多行报错，不把分组比率相加或求平均', () => {
  assert.throws(() => readAggregateTotals([[1, 2, 3, 4], [5, 6, 7, 8]]), /唯一/);
});

test('兼容按系列逐行返回的四个合计和单条件包装', () => {
  const totals = { spend: 200, exposure: 10000, reading: 400, engagement: 100 };
  const series = ['花费', '曝光', '阅读', '互动'].map((label, i) => [{ value: label, groupKey: null }, { value: Object.values(totals)[i], groupKey: null }]);
  assert.deepEqual(readAggregateTotals(series), totals);
  assert.deepEqual(readAggregateTotals([[{ value: '' }, { value: '合计' }], ...series]), totals);
  assert.deepEqual(readAggregateTotals([series]), totals);
  assert.deepEqual(readAggregateTotals(Object.values(totals).map(value => [{ value }])) , totals);
});

test('系列布局不把四个分类组误当作四个指标', () => {
  const groups = ['a', 'b', 'c', 'd'].map(label => [{ value: label, groupKey: label }, { value: 100 }]);
  assert.throws(() => readAggregateTotals(groups), /唯一/);
});

test('按月份分组时先合并各项SUM，再计算跨月加权成本', () => {
  const data = [['月份', '花费', '曝光', '阅读', '互动'], ['一月', 100, 1000, 10, 5], ['二月', 900, 9000, 900, 300]];
  const totals = readAggregateTotals(data, { sumGroups: true });
  assert.deepEqual(totals, { spend: 1000, exposure: 10000, reading: 910, engagement: 305 });
  assert.equal(formatCost(calculateCost('CPC', totals)), '1.10');
  assert.deepEqual(createDataCondition('table', { spend: 'a', exposure: 'b', reading: 'c', engagement: 'd' }, 'month').groups, [{ fieldId: 'month', mode: 'integrated' }]);
});

test('没有匹配记录时，不把空值伪装成0成本', () => {
  const totals = readAggregateTotals([[{ value: null }, { value: null }, { value: null }, { value: null }]]);
  assert.equal(calculateCost('CPM', totals), null);
});

test('分组筛选无匹配时兼容只有表头或空矩阵的宿主结果', () => {
  const empty = { spend: null, exposure: null, reading: null, engagement: null };
  for (const data of [[], [[]], [[], []], [['月份', '花费', '曝光', '阅读', '互动']], [[{ value: '月份' }, { value: '花费' }, { value: '曝光' }, { value: '阅读' }, { value: '互动' }]]]) {
    assert.deepEqual(readAggregateTotals(data, { sumGroups: true }), empty);
    assert.equal(formatCost(calculateCost('CPM', readAggregateTotals(data, { sumGroups: true }))), '—');
  }
  assert.throws(() => readAggregateTotals([[{ value: { unexpected: true } }]]), /唯一/);
});

test('仅请求四个字段的SUM，不请求全量明细', () => {
  const condition = createDataCondition('table', { spend: 'a', exposure: 'b', reading: 'c', engagement: 'd' });
  assert.deepEqual(condition.groups, []);
  assert.deepEqual(condition.series, ['a', 'b', 'c', 'd'].map(fieldId => ({ fieldId, rollup: 'SUM' })));
});
