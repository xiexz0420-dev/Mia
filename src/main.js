import { dashboard, base, DashboardState, FieldType } from '@lark-base-open/js-sdk';
import { METRICS, calculateCost, formatCost, readAggregateTotals, createDataCondition } from './metrics.js';
import { attachViewData } from './view-controller.js';
import './style.css';

const byId = id => document.getElementById(id);
const fieldKeys = ['spend', 'exposure', 'reading', 'engagement'];
const fieldHints = {
  spend: ['花费_数值', '含服务费_数值', '含服务费', '花费'],
  exposure: ['曝光_数值', '曝光'],
  reading: ['阅读_数值', '阅读'],
  engagement: ['互动_数值', '总互动_数值', '总互动', '互动'],
};

let metric = 'CPM';
let currentConfig = null;
let generation = 0;
const configuring = dashboard.state === DashboardState.Create || dashboard.state === DashboardState.Config;
const cleanup = [];

function showError(message) {
  byId('metric-value').textContent = '—';
  byId('metric-status').textContent = message;
  document.querySelector('.metric').setAttribute('aria-busy', 'false');
}

function renderTotals(totals) {
  const result = calculateCost(metric, totals);
  byId('metric-title').textContent = METRICS[metric].title;
  byId('metric-value').textContent = formatCost(result);
  byId('metric-status').textContent = result === null ? '暂无可计算数据' : '';
  document.querySelector('.metric').setAttribute('aria-busy', 'false');
  // Signal render completion only. Never send data or records back as a payload.
  if (window.parent !== window) dashboard.setRendered().catch(() => {});
}

function renderData(data) {
  try { renderTotals(readAggregateTotals(data, { sumGroups: true })); }
  catch (error) {
    showError(error instanceof Error ? error.message : '无法读取汇总结果');
    // Configuration-only diagnostics contain types and dimensions, never values.
    if (configuring) byId('config-status').textContent = JSON.stringify(Array.isArray(data) ? data.map(row => Array.isArray(row) ? row.map(cell => cell && typeof cell === 'object' ? Object.fromEntries(Object.entries(cell).map(([key, value]) => [key, Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value])) : typeof cell) : typeof row) : typeof data);
  }
}

function selectOptions(select, items, chosen) {
  select.replaceChildren();
  for (const item of items) {
    const option = document.createElement('option');
    option.value = item.value;
    option.textContent = item.label;
    select.append(option);
  }
  if (chosen && items.some(item => item.value === chosen)) select.value = chosen;
}

function applyConfig(config) {
  currentConfig = config;
  const requestedMetric = config.customConfig?.metric;
  metric = Object.hasOwn(METRICS, requestedMetric) ? requestedMetric : 'CPM';
  byId('metric-select').value = metric;
  byId('metric-title').textContent = METRICS[metric].title;
}

async function loadCategories(savedFields = {}) {
  const tableId = byId('table-select').value;
  const allCategories = await dashboard.getCategories(tableId);
  const preferredGroup = ['归属月份', '月份', '归属月份_筛选', '月份_筛选'].map(name => allCategories.find(item => item.fieldName === name)).find(Boolean) || allCategories.find(item => item.fieldName.includes('月份'));
  selectOptions(byId('group-select'), [{ value: '', label: '请选择月份字段' }, ...allCategories.map(item => ({ value: item.fieldId, label: item.fieldName }))], currentConfig?.dataConditions?.[0]?.groups?.[0]?.fieldId || preferredGroup?.fieldId);
  const numericTypes = new Set([FieldType.Number, FieldType.Currency, FieldType.Formula, FieldType.Lookup]);
  const categories = allCategories.filter(item => numericTypes.has(item.fieldType));
  const options = [{ value: '', label: '请选择数值字段' }, ...categories.map(item => ({ value: item.fieldId, label: item.fieldName }))];
  for (const key of fieldKeys) {
    const matching = fieldHints[key].map(hint => categories.find(item => item.fieldName === hint)).find(Boolean);
    selectOptions(byId(`${key}-select`), options, savedFields[key] || matching?.fieldId || '');
  }
}

function getDraftConfig() {
  const fields = Object.fromEntries(fieldKeys.map(key => [key, byId(`${key}-select`).value]));
  const groupFieldId = byId('group-select').value;
  if (!groupFieldId) throw new Error('请选择月份字段');
  const condition = createDataCondition(byId('table-select').value, fields, groupFieldId);
  // Keep a previously saved explicit view/filter, while allowing the host to apply
  // the dashboard's global filters and slicers before calculating these four sums.
  const previous = currentConfig?.dataConditions?.[0];
  if (previous?.tableId === condition.tableId && previous.dataRange) condition.dataRange = previous.dataRange;
  return { dataConditions: [condition], customConfig: { version: 1, metric: byId('metric-select').value } };
}

async function preview() {
  const request = ++generation;
  const config = getDraftConfig();
  metric = config.customConfig.metric;
  byId('metric-title').textContent = METRICS[metric].title;
  const data = await dashboard.getPreviewData(config.dataConditions);
  if (request === generation) renderData(data);
}

async function configure() {
  byId('settings').hidden = false;
  byId('app').classList.add('config-mode');
  // Metadata only: table names and field names/types. No record API is called.
  const tables = await base.getTableMetaList();
  const saved = currentConfig?.dataConditions?.[0];
  const preferred = tables.find(table => table.name === '明细(自动生成勿改)') || tables[0];
  selectOptions(byId('table-select'), tables.map(table => ({ value: table.id, label: table.name })), saved?.tableId || preferred?.id);
  const savedFields = Object.fromEntries(fieldKeys.map((key, index) => [key, saved?.series?.[index]?.fieldId]));
  await loadCategories(savedFields);
  byId('metric-status').textContent = '选好字段后点击预览';
  byId('table-select').addEventListener('change', () => {
    loadCategories().catch(() => { byId('config-status').textContent = '读取字段失败'; });
  });
  byId('metric-select').addEventListener('change', () => {
    metric = byId('metric-select').value;
    byId('metric-title').textContent = METRICS[metric].title;
    byId('metric-value').textContent = '—';
  });
  byId('preview-button').addEventListener('click', () => {
    byId('config-status').textContent = '';
    preview().catch(error => { byId('config-status').textContent = error instanceof Error ? error.message : '预览失败'; });
  });
  byId('config-form').addEventListener('submit', async event => {
    event.preventDefault();
    const saveButton = byId('save-button');
    saveButton.disabled = true;
    byId('config-status').textContent = '';
    try {
      const config = getDraftConfig();
      // This writes widget configuration only; it never writes source table data.
      await dashboard.saveConfig(config);
    } catch { byId('config-status').textContent = '保存组件设置失败，请确认四个数值字段已选好'; }
    finally { saveButton.disabled = false; }
  });
}

async function start() {
  if (window.parent === window) {
    // Synthetic preview only. No actual business data, IDs, or credentials are shipped.
    renderTotals({ spend: 200, exposure: 10000, reading: 400, engagement: 100 });
    byId('metric-status').textContent = '示例数据 · 尚未连接飞书';
    return;
  }
  if (dashboard.state !== DashboardState.Create) applyConfig(await dashboard.getConfig());
  if (configuring) { await configure(); return; }
  const binding = attachViewData(dashboard, {
    onConfig: applyConfig,
    onData: renderData,
    onError: () => showError('无法读取飞书汇总结果，请检查组件权限和字段配置'),
  });
  cleanup.push(binding.dispose);
  await binding.refresh();
}

window.addEventListener('pagehide', () => { for (const unsubscribe of cleanup) unsubscribe(); }, { once: true });
start().catch(() => showError('组件尚未连接飞书，请在仪表盘内配置'));
