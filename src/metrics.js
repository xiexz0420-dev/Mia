// This module has no SDK, network, storage, DOM, or data-writing capability.
export const METRICS = Object.freeze({
  CPM: { title: 'CPM（元/千次曝光）', denominator: 'exposure', multiplier: 1000 },
  CPC: { title: 'CPC（元/阅读）', denominator: 'reading', multiplier: 1 },
  CPE: { title: 'CPE（元/互动）', denominator: 'engagement', multiplier: 1 },
});

export function calculateCost(metric, totals) {
  const definition = METRICS[metric];
  if (!definition) throw new Error('未知成本指标');
  const numerator = totals.spend;
  const denominator = totals[definition.denominator];
  if (typeof numerator !== 'number' || !Number.isFinite(numerator)) return null;
  if (typeof denominator !== 'number' || !Number.isFinite(denominator) || denominator <= 0) return null;
  const result = numerator / denominator * definition.multiplier;
  return Number.isFinite(result) ? result : null;
}

export function formatCost(value) {
  if (value === null || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

function cellValue(cell) {
  const raw = cell && typeof cell === 'object' && 'value' in cell ? cell.value : cell;
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string' || !/^-?(?:\d+(?:,\d{3})*)(?:\.\d+)?$/.test(raw.trim())) return null;
  const numeric = Number(raw.replaceAll(',', ''));
  return Number.isFinite(numeric) ? numeric : null;
}

// Accept only one aggregate record for the four configured SUM series.
// Unexpected multiple records fail explicitly rather than averaging costs.
export function readAggregateTotals(data) {
  if (!Array.isArray(data) || !data.every(Array.isArray)) throw new Error('飞书汇总结果格式不符');
  const candidates = [];
  for (const row of data) {
    const cells = row.map(cellValue);
    const rawValues = row.map(cell => cell && typeof cell === 'object' && 'value' in cell ? cell.value : cell);
    const numericOrEmpty = values => values.every(value => value == null || value === '' || typeof value === 'number');
    if (cells.length === 4 && (cells.some(v => v !== null) || numericOrEmpty(rawValues))) candidates.push(cells);
    else if (cells.length === 5 && cells[0] === null && (cells.slice(1).some(v => v !== null) || numericOrEmpty(rawValues.slice(1)))) candidates.push(cells.slice(1));
  }
  if (candidates.length !== 1) throw new Error('未收到唯一的合计结果，请检查组件配置');
  const [spend, exposure, reading, engagement] = candidates[0];
  return { spend, exposure, reading, engagement };
}

export function createDataCondition(tableId, fields) {
  if (!tableId || Object.values(fields).some(v => !v)) throw new Error('请选择数据表和四个数值字段');
  return {
    tableId,
    groups: [],
    series: ['spend', 'exposure', 'reading', 'engagement'].map(key => ({ fieldId: fields[key], rollup: 'SUM' })),
  };
}
