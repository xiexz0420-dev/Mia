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

const rawValue = cell => cell && typeof cell === 'object' && 'value' in cell ? cell.value : cell;
const isTotalCell = cell => {
  const raw = rawValue(cell);
  return (raw == null || raw === '' || cellValue(cell) !== null) && !(cell && typeof cell === 'object' && cell.groupKey != null);
};

// Accept one no-group result for exactly four configured SUM series. Hosts may
// return series across columns or rows, with a single data-condition wrapper.
// Multiple month aggregates require an explicit opt-in to sum each metric first.
export function readAggregateTotals(data, { sumGroups = false } = {}) {
  if (Array.isArray(data) && data.length === 1 && Array.isArray(data[0]) && data[0].length > 0 && data[0].every(Array.isArray)) data = data[0];
  if (!Array.isArray(data) || !data.every(Array.isArray)) throw new Error('飞书汇总结果格式不符');
  const candidates = [];
  for (const row of data) {
    const cells = row.map(cellValue);
    const rawValues = row.map(cell => cell && typeof cell === 'object' && 'value' in cell ? cell.value : cell);
    const numericOrEmpty = values => values.every(value => value == null || value === '' || typeof value === 'number');
    if (cells.length === 4 && (cells.some(v => v !== null) || numericOrEmpty(rawValues))) candidates.push(cells);
    else if (cells.length === 5 && (cells.slice(1).some(v => v !== null) || numericOrEmpty(rawValues.slice(1)))) candidates.push(cells.slice(1));
  }
  let values;
  if (candidates.length === 1) values = candidates[0];
  else if (candidates.length > 1 && sumGroups) values = [0, 1, 2, 3].map(index => {
    const numbers = candidates.map(row => row[index]).filter(value => value !== null);
    return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) : null;
  });
  else if (candidates.length === 0) {
    const seriesRows = data.filter(row => row.length === 2 && typeof rawValue(row[0]) === 'string' && rawValue(row[0]).trim() !== '' && cellValue(row[0]) === null && !(row[0] && typeof row[0] === 'object' && row[0].groupKey != null) && isTotalCell(row[1]));
    if (seriesRows.length === 4 && data.filter(row => !seriesRows.includes(row)).every(row => row.every(cell => cellValue(cell) === null))) values = seriesRows.map(row => cellValue(row[1]));
    else if (data.length === 4 && data.every(row => row.length === 1 && isTotalCell(row[0]))) values = data.map(row => cellValue(row[0]));
    // Grouped host queries with no matches can return only a text header, or
    // empty rows, instead of a numeric aggregate row. Preserve missing values.
    else if (data.every(row => row.every(cell => {
      const raw = rawValue(cell);
      return raw == null || (typeof raw === 'string' && cellValue(cell) === null);
    })) && data.filter(row => row.some(cell => rawValue(cell) != null && rawValue(cell) !== '')).length <= 1) values = [null, null, null, null];
  }
  if (!values) throw new Error('未收到唯一的合计结果，请检查组件配置');
  const [spend, exposure, reading, engagement] = values;
  return { spend, exposure, reading, engagement };
}

export function createDataCondition(tableId, fields, groupFieldId) {
  if (!tableId || Object.values(fields).some(v => !v)) throw new Error('请选择数据表和四个数值字段');
  return {
    tableId,
    groups: groupFieldId ? [{ fieldId: groupFieldId, mode: 'integrated' }] : [],
    series: ['spend', 'exposure', 'reading', 'engagement'].map(key => ({ fieldId: fields[key], rollup: 'SUM' })),
  };
}
