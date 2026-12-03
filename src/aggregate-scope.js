import { FILTER_DIMENSIONS } from './filter-model.js';
import { MASKED_FIELDS } from './parameter-model.js';

// Only field metadata and the dedicated selector row enter this function.
// Query raw SUM fields with explicit selector conditions so a formula cache
// cannot leave the cost card on the previous selection.
export function createSelectedAggregateCondition(saved, categories, selections) {
  if (!saved?.tableId) throw new Error('缺少成本数据表配置');
  const field = name => {
    const result = categories.find(item => item.fieldName === name);
    if (!result) throw new Error(`缺少字段：${name}`);
    return result;
  };
  const creator = field('类型');
  const conditions = [{ fieldId: creator.fieldId, fieldType: creator.fieldType, operator: 'is', value: '达人' }];
  for (const dimension of FILTER_DIMENSIONS) {
    const value = selections[dimension.key];
    if (value === null) continue;
    if (typeof value !== 'string') throw new Error('筛选参数尚未加载');
    const category = field(dimension.label);
    conditions.push({ fieldId: category.fieldId, fieldType: category.fieldType, operator: value === '' ? 'isEmpty' : 'is', value: value === '' ? null : value });
  }
  return {
    ...saved,
    dataRange: { type: 'ALL', filterInfo: { conjunction: 'and', conditions } },
    series: Object.values(MASKED_FIELDS).map(definition => ({ fieldId: field(definition.source).fieldId, rollup: 'SUM' })),
  };
}

export async function readSelections(store) {
  if (store.readAll) return store.readAll();
  return Object.fromEntries(await Promise.all(FILTER_DIMENSIONS.map(async dimension => [dimension.key, await store.read(dimension.key)])));
}

export async function readCurrentAggregate({ store, categories, saved, query, onSelection }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const selected = await readSelections(store);
    onSelection?.(selected);
    const data = await query([createSelectedAggregateCondition(saved, categories, selected)]);
    // A later selector write must not be overwritten by an earlier response.
    if (JSON.stringify(selected) === JSON.stringify(await readSelections(store))) return data;
  }
  throw new Error('筛选正在变化，请稍候');
}
