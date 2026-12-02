// Pure helpers. These operate on host aggregates and filter metadata, never records.
export const FILTER_DIMENSIONS = Object.freeze([
  { key: 'month', label: '归属月份' },
  { key: 'platform', label: '平台' },
  { key: 'cooperation', label: '合作方式' },
  { key: 'content', label: '内容类型' },
  { key: 'audience', label: '人群tag' },
  { key: 'product', label: '合作产品' },
]);

const raw = cell => cell && typeof cell === 'object' && 'value' in cell ? cell.value : cell;

export function readFilterOptions(data, dimensions) {
  if (Array.isArray(data) && data.length === 1 && Array.isArray(data[0]) && data[0].every(Array.isArray)) data = data[0];
  if (!Array.isArray(data) || !data.every(Array.isArray)) throw new Error('无法读取筛选选项');
  const options = dimensions.map(() => new Set());
  let groups = 0;
  for (const row of data) {
    if (row.length !== dimensions.length + 1) continue;
    const count = raw(row.at(-1));
    if (count === null || count === '' || !Number.isFinite(Number(count))) continue;
    const values = row.slice(0, dimensions.length).map(raw);
    if (values.some(value => value !== null && typeof value !== 'string' && typeof value !== 'number')) continue;
    groups++;
    values.forEach((value, index) => options[index].add(value === null ? '' : String(value)));
  }
  if (!groups && data.some(row => row.some(cell => typeof raw(cell) === 'number'))) throw new Error('筛选选项格式不符');
  const order = new Intl.Collator('zh-CN', { numeric: true });
  return Object.fromEntries(dimensions.map((dimension, index) => [dimension.key, [...options[index]].sort(order.compare)]));
}

export function assertDedicatedView(viewName) {
  if (!viewName?.startsWith('看板筛选专用')) throw new Error('请选择看板专用筛选视图');
}

export function getDimensionSelection(info, dimension) {
  const conditions = (info?.conditions || []).filter(condition => condition.fieldId === dimension.fieldId);
  if (!conditions.length) return null;
  if (conditions.length !== 1 || !['is', 'isEmpty'].includes(conditions[0].operator)) throw new Error('专用视图含不兼容的筛选条件');
  return conditions[0].operator === 'isEmpty' ? '' : String(conditions[0].value ?? '');
}

export function planDimensionChange(info, dimension, value, conditionId) {
  if (info?.conjunction === 'or' && info.conditions?.length) throw new Error('专用视图需要使用同时满足条件');
  const existing = (info?.conditions || []).filter(condition => condition.fieldId === dimension.fieldId);
  if (existing.length > 1 || existing.some(condition => !condition.conditionId)) throw new Error('请先清理专用视图中的重复条件');
  if (value === null) return existing.length ? { type: 'DeleteCondition', params: existing[0].conditionId } : null;
  const params = { fieldId: dimension.fieldId, conditionId: existing[0]?.conditionId || conditionId, operator: value === '' ? 'isEmpty' : 'is', value: value === '' ? null : value, fieldType: dimension.fieldType };
  return { type: existing.length ? 'UpdateCondition' : 'AddCondition', params };
}
