import { dashboard, base, DashboardState, FieldType } from '@lark-base-open/js-sdk';
import { METRICS, calculateCost, formatCost, readAggregateTotals, createDataCondition } from './metrics.js';
import { attachViewData } from './view-controller.js';
import { FILTER_DIMENSIONS, assertDedicatedView } from './filter-model.js';
import { createFilterView } from './filter-view.js';
import { attachSharedScope, withLiveViewFilter } from './shared-scope.js';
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
let allCategories = [];
let availableViews = [];
let filterUI = null;
let sharedScope = null;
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
  metric = requestedMetric === 'FILTERS' || Object.hasOwn(METRICS, requestedMetric) ? requestedMetric : 'CPM';
  byId('metric-select').value = metric;
  byId('filter-dimension-select').value = config.customConfig?.filterDimensions?.[0]?.key || 'month';
  byId('metric-title').textContent = metric === 'FILTERS' ? '卡片筛选' : METRICS[metric].title;
}

async function applyDisplayConfig(config) {
  sharedScope?.dispose();
  sharedScope = null;
  applyConfig(config);
  filterUI?.dispose();
  filterUI = null;
  const filters = metric === 'FILTERS';
  byId('app').classList.toggle('filter-mode', filters);
  document.querySelector('.metric').hidden = filters;
  byId('filter-panel').hidden = !filters;
  if (filters) filterUI = await createFilterView(config, byId('filter-panel'));
  else {
    const condition = config.dataConditions?.[0];
    const range = condition?.dataRange;
    if (range?.type === 'VIEW' && range.viewName?.startsWith('看板筛选专用')) {
      const table = await base.getTableById(condition.tableId);
      const view = await table.getViewById(range.viewId);
      sharedScope = attachSharedScope({
        getFilter: () => view.getFilterInfo(),
        getAggregate: info => dashboard.getPreviewData(withLiveViewFilter(config.dataConditions, info)),
      }, {
        onData: renderData,
        onError: () => showError('无法更新当前筛选的成本，请稍后重试'),
      });
      await sharedScope.refresh(true);
    }
  }
}

function syncMode() {
  const filters = byId('metric-select').value === 'FILTERS';
  byId('cost-fields').hidden = filters;
  byId('dimension-fields').hidden = !filters;
  byId('create-view-button').hidden = !filters;
  byId('filter-dimension-setting').hidden = !filters;
  for (const select of byId('cost-fields').querySelectorAll('select')) select.disabled = filters;
  for (const dimension of FILTER_DIMENSIONS) {
    const select = byId(`dimension-${dimension.key}`);
    if (!select) continue;
    const active = filters && dimension.key === byId('filter-dimension-select').value;
    select.disabled = !active;
    select.parentElement.hidden = !active;
  }
  if (filters && !byId('view-select').value) byId('view-select').value = availableViews.find(view => view.viewName.startsWith('看板筛选专用'))?.viewId || '';
}

async function loadViews(preferred) {
  const ranges = await dashboard.getTableDataRange(byId('table-select').value);
  availableViews = ranges.filter(range => range.type === 'VIEW');
  selectOptions(byId('view-select'), [{ value: '', label: '全部数据' }, ...availableViews.map(view => ({ value: view.viewId, label: view.viewName }))], preferred);
}

async function loadCategories(savedFields = {}) {
  const tableId = byId('table-select').value;
  allCategories = await dashboard.getCategories(tableId);
  const preferredGroup = ['归属月份', '月份', '归属月份_筛选', '月份_筛选'].map(name => allCategories.find(item => item.fieldName === name)).find(Boolean) || allCategories.find(item => item.fieldName.includes('月份'));
  selectOptions(byId('group-select'), [{ value: '', label: '请选择月份字段' }, ...allCategories.map(item => ({ value: item.fieldId, label: item.fieldName }))], currentConfig?.dataConditions?.[0]?.groups?.[0]?.fieldId || preferredGroup?.fieldId);
  const numericTypes = new Set([FieldType.Number, FieldType.Currency, FieldType.Formula, FieldType.Lookup]);
  const categories = allCategories.filter(item => numericTypes.has(item.fieldType));
  const options = [{ value: '', label: '请选择数值字段' }, ...categories.map(item => ({ value: item.fieldId, label: item.fieldName }))];
  for (const key of fieldKeys) {
    const matching = fieldHints[key].map(hint => categories.find(item => item.fieldName === hint)).find(Boolean);
    selectOptions(byId(`${key}-select`), options, savedFields[key] || matching?.fieldId || '');
  }
  const savedDimensions = currentConfig?.customConfig?.filterDimensions || [];
  byId('dimension-fields').replaceChildren();
  for (const dimension of FILTER_DIMENSIONS) {
    const label = document.createElement('label');
    label.textContent = `${dimension.label}字段`;
    const select = document.createElement('select');
    select.id = `dimension-${dimension.key}`;
    select.required = true;
    selectOptions(select, [{ value: '', label: '请选择筛选字段' }, ...allCategories.map(item => ({ value: item.fieldId, label: item.fieldName }))], savedDimensions.find(item => item.key === dimension.key)?.fieldId || allCategories.find(item => item.fieldName === dimension.label)?.fieldId);
    label.append(select);
    byId('dimension-fields').append(label);
  }
  await loadViews(currentConfig?.customConfig?.filterViewId || currentConfig?.dataConditions?.[0]?.dataRange?.viewId);
  syncMode();
}

function getDraftConfig() {
  const selectedView = availableViews.find(view => view.viewId === byId('view-select').value);
  if (byId('metric-select').value === 'FILTERS') {
    assertDedicatedView(selectedView?.viewName);
    const dimensions = FILTER_DIMENSIONS.filter(dimension => dimension.key === byId('filter-dimension-select').value).map(dimension => {
      const field = allCategories.find(item => item.fieldId === byId(`dimension-${dimension.key}`).value);
      if (!field) throw new Error(`请选择${dimension.label}字段`);
      return { ...dimension, fieldId: field.fieldId, fieldType: field.fieldType };
    });
    if (new Set(dimensions.map(item => item.fieldId)).size !== dimensions.length) throw new Error('筛选字段不能重复');
    const quantity = allCategories.find(item => item.fieldName === '数量_数值');
    if (!quantity) throw new Error('需要数量_数值字段来汇总筛选分组');
    return { dataConditions: [{ tableId: byId('table-select').value, groups: dimensions.map(item => ({ fieldId: item.fieldId, mode: 'integrated' })), series: [{ fieldId: quantity.fieldId, rollup: 'SUM' }] }], customConfig: { version: 2, metric: 'FILTERS', filterViewId: selectedView.viewId, filterViewName: selectedView.viewName, filterDimensions: dimensions } };
  }
  const fields = Object.fromEntries(fieldKeys.map(key => [key, byId(`${key}-select`).value]));
  const groupFieldId = byId('group-select').value;
  if (!groupFieldId) throw new Error('请选择月份字段');
  const condition = createDataCondition(byId('table-select').value, fields, groupFieldId);
  // Keep a previously saved explicit view/filter, while allowing the host to apply
  // the dashboard's global filters before calculating these four sums.
  const previous = currentConfig?.dataConditions?.[0];
  if (selectedView) condition.dataRange = { type: 'VIEW', viewId: selectedView.viewId, viewName: selectedView.viewName };
  else if (previous?.tableId === condition.tableId && previous.dataRange?.type === 'ALL') condition.dataRange = previous.dataRange;
  return { dataConditions: [condition], customConfig: { version: 1, metric: byId('metric-select').value } };
}

async function preview() {
  const request = ++generation;
  const config = getDraftConfig();
  metric = config.customConfig.metric;
  if (metric === 'FILTERS') {
    document.querySelector('.metric').hidden = true;
    byId('filter-panel').hidden = false;
    filterUI?.dispose();
    filterUI = await createFilterView(config, byId('filter-panel'));
    const data = await dashboard.getPreviewData(config.dataConditions);
    if (request === generation) filterUI.setOptions(data);
    return;
  }
  document.querySelector('.metric').hidden = false;
  byId('filter-panel').hidden = true;
  byId('metric-title').textContent = METRICS[metric].title;
  const data = await dashboard.getPreviewData(config.dataConditions);
  if (request === generation) renderData(data);
}

async function configure() {
  document.documentElement.classList.add('configuration');
  byId('settings').hidden = false;
  byId('app').classList.add('config-mode');
  // Metadata only: table names and field names/types. No record API is called.
  const tables = await base.getTableMetaList();
  const saved = currentConfig?.dataConditions?.[0];
  const preferred = tables.find(table => table.name === '明细(自动生成勿改)') || tables[0];
  selectOptions(byId('table-select'), tables.map(table => ({ value: table.id, label: table.name })), saved?.tableId || preferred?.id);
  const savedFields = Object.fromEntries(fieldKeys.map((key, index) => [key, saved?.series?.[index]?.fieldId]));
  await loadCategories(savedFields);
  byId('filter-dimension-select').addEventListener('change', syncMode);
  byId('metric-status').textContent = '选好字段后点击预览';
  byId('table-select').addEventListener('change', () => {
    loadCategories().catch(() => { byId('config-status').textContent = '读取字段失败'; });
  });
  byId('metric-select').addEventListener('change', () => {
    metric = byId('metric-select').value;
    syncMode();
    document.querySelector('.metric').hidden = false;
    byId('filter-panel').hidden = true;
    byId('metric-title').textContent = metric === 'FILTERS' ? '卡片筛选' : METRICS[metric].title;
    byId('metric-value').textContent = '—';
  });
  byId('create-view-button').addEventListener('click', async () => {
    const button = byId('create-view-button');
    button.disabled = true;
    byId('config-status').textContent = '正在创建专用筛选视图…';
    try {
      const table = await base.getTableById(byId('table-select').value);
      const created = await table.addView({ name: '看板筛选专用', type: 1 });
      await loadViews(created.viewId);
      if (!availableViews.some(view => view.viewId === created.viewId)) {
        availableViews.push({ type: 'VIEW', viewId: created.viewId, viewName: '看板筛选专用' });
        selectOptions(byId('view-select'), [{ value: '', label: '全部数据' }, ...availableViews.map(view => ({ value: view.viewId, label: view.viewName }))], created.viewId);
      }
      byId('config-status').textContent = '专用筛选视图已创建，源表记录未修改';
    } catch { byId('config-status').textContent = '飞书未允许插件创建视图，可先在明细表手动创建“看板筛选专用”视图'; }
    finally { button.disabled = false; }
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
    } catch (error) { byId('config-status').textContent = error instanceof Error ? error.message : '保存组件设置失败'; }
    finally { saveButton.disabled = false; }
  });
}

async function start() {
  if (window.parent === window) {
    // Synthetic preview only. No actual business data, IDs, or credentials are shipped.
    byId('app').classList.add('preview-mode');
    renderTotals({ spend: 200, exposure: 10000, reading: 400, engagement: 100 });
    byId('metric-status').textContent = '示例数据 · 尚未连接飞书';
    return;
  }
  // Tell the host the HTML is ready before waiting for metadata RPCs. Data and
  // filter options finish loading afterwards; the frame must remain visible.
  dashboard.setRendered().catch(() => {});
  if (dashboard.state !== DashboardState.Create) applyConfig(await dashboard.getConfig());
  if (configuring) { await configure(); return; }
  await applyDisplayConfig(currentConfig);
  cleanup.push(() => filterUI?.dispose());
  cleanup.push(() => sharedScope?.dispose());
  const binding = attachViewData(dashboard, {
    onConfig: applyDisplayConfig,
    onData: data => {
      if (metric === 'FILTERS') {
        filterUI.setOptions(data);
        dashboard.setRendered().catch(() => {});
      } else if (sharedScope) sharedScope.refresh(true);
      else renderData(data);
    },
    onError: () => showError('无法读取飞书汇总结果，请检查组件权限和字段配置'),
  });
  cleanup.push(binding.dispose);
  await binding.refresh();
}

window.addEventListener('pagehide', () => { for (const unsubscribe of cleanup) unsubscribe(); }, { once: true });
start().catch(() => {
  if (metric === 'FILTERS' && !configuring) byId('filter-panel').textContent = '无法读取专用视图筛选，请检查飞书是否允许此组件操作视图';
  else showError('组件尚未连接飞书，请在仪表盘内配置');
});
