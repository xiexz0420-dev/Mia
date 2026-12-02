import test from 'node:test';
import assert from 'node:assert/strict';
import { readFilterOptions, planDimensionChange, getDimensionSelection, assertDedicatedView } from '../src/filter-model.js';

const dimension = { key: 'month', label: '月份', fieldId: 'month', fieldType: 1 };

test('仅用分组计数提取选项，跳过表头并保留空白类别', () => {
  const dimensions = [dimension, { key: 'category', label: '类别' }];
  assert.deepEqual(readFilterOptions([['月份', '类别', '计数'], ['02月', '示例A', 3], ['01月', '示例A', 1], ['02月', null, 2]], dimensions), { month: ['01月', '02月'], category: ['', '示例A'] });
  assert.deepEqual(readFilterOptions([], dimensions), { month: [], category: [] });
  assert.deepEqual(readFilterOptions([['月份', '数量'], ['01月', 0], ['02月', 5]], [dimension]), { month: ['01月', '02月'] });
});

test('更新一项筛选时只替换同字段条件，不更改其他条件', () => {
  const info = { conjunction: 'and', conditions: [{ conditionId: 'keep', fieldId: 'type', operator: 'is', value: '示例' }, { conditionId: 'existing', fieldId: 'month', operator: 'is', value: '01月' }] };
  const before = structuredClone(info);
  assert.deepEqual(planDimensionChange(info, dimension, '02月', 'new'), { type: 'UpdateCondition', params: { conditionId: 'existing', fieldId: 'month', fieldType: 1, operator: 'is', value: '02月' } });
  assert.deepEqual(info, before);
  assert.deepEqual(planDimensionChange(info, dimension, null, 'new'), { type: 'DeleteCondition', params: 'existing' });
});

test('全部和空白分别删除条件和建立为空条件', () => {
  assert.equal(planDimensionChange(null, dimension, null, 'new'), null);
  assert.deepEqual(planDimensionChange(null, dimension, '', 'new'), { type: 'AddCondition', params: { fieldId: 'month', fieldType: 1, conditionId: 'new', operator: 'isEmpty', value: null } });
  assert.equal(getDimensionSelection({ conditions: [{ fieldId: 'month', operator: 'isEmpty' }] }, dimension), '');
});

test('拒绝通用视图、混合OR和重复条件，避免误改别的显示范围', () => {
  assert.throws(() => assertDedicatedView('普通视图'));
  assert.doesNotThrow(() => assertDedicatedView('看板筛选专用'));
  assert.throws(() => planDimensionChange({ conjunction: 'or', conditions: [{ fieldId: 'x' }] }, dimension, 'a', 'new'));
  assert.throws(() => planDimensionChange({ conditions: [{ fieldId: 'month', conditionId: 'a' }, { fieldId: 'month', conditionId: 'b' }] }, dimension, 'a', 'new'));
});
