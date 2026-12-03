import { dashboard, base, DashboardState, FieldType } from '@lark-base-open/js-sdk';
import { METRICS, calculateCost, formatCost, readAggregateTotals, createDataCondition } from './metrics.js';
import { attachViewData } from './view-controller.js';
import { FILTER_DIMENSIONS } from './filter-model.js';
import { createFilterView } from './filter-view.js';
import { initializeParameters, getParameterStore } from './parameters.js';
import { MATCH_FIELD, MASKED_FIELDS } from './parameter-model.js';
import { readCurrentAggregate } from './aggregate-scope.js';
import { createAggregateCache, aggregateErrorMessage } from './aggregate-cache.js';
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
  applyConfig(config);
  filterUI?.dispose();
  filterUI = null;
  const filters = metric === 'FILTERS';
  byId('app').classList.toggle('filter-mode', filters);
  document.querySelector('.metric').hidden = filters;
  byId('filter-panel').hidden = !filters;
  if (filters) filterUI = await mountFilterView(config, byId('filter-panel'));

}

async function mountFilterView(config, root) {
  root.textContent = '正在加载筛选…';
  for (let attempt = 0; attempt < 2; attempt++) {
    const stage = document.createElement('div');
    let expired = false;
    let timer;
    const pending = createFilterView(config, stage).then(view => {
      if (expired) view.dispose();
      return view;
    });
    try {
      const view = await Promise.race([pending, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('selector initialization timeout')), 15000);
      })]);
      root.replaceChildren(stage);
      return view;
    } catch (error) {
      expired = true;
      if (attempt) throw error;
    } finally { clearTimeout(timer); }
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
  byId('view-select').disabled = true;
  byId('view-select').value = '';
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
    const masked = categories.find(item => item.fieldName === MASKED_FIELDS[key].name);
    selectOptions(byId(`${key}-select`), options, masked?.fieldId || savedFields[key] || matching?.fieldId || '');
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
    const dimensions = FILTER_DIMENSIONS.filter(dimension => dimension.key === byId('filter-dimension-select').value).map(dimension => {
      const field = allCategories.find(item => item.fieldId === byId(`dimension-${dimension.key}`).value);
      if (!field) throw new Error(`请选择${dimension.label}字段`);
      return { ...dimension, fieldId: field.fieldId, fieldType: field.fieldType };
    });
    if (new Set(dimensions.map(item => item.fieldId)).size !== dimensions.length) throw new Error('筛选字段不能重复');
    const quantity = allCategories.find(item => item.fieldName === '数量_数值');
    if (!quantity) throw new Error('需要数量_数值字段来汇总筛选分组');
    return { dataConditions: [{ tableId: byId('table-select').value, groups: dimensions.map(item => ({ fieldId: item.fieldId, mode: 'integrated' })), series: [{ fieldId: quantity.fieldId, rollup: 'SUM' }] }], customConfig: { version: 3, metric: 'FILTERS', filterBackend: 'parameters', filterDimensions: dimensions } };
  }
  const fields = Object.fromEntries(fieldKeys.map(key => [key, byId(`${key}-select`).value]));
  const groupFieldId = byId('group-select').value;
  if (!groupFieldId) throw new Error('请选择月份字段');
  const condition = createDataCondition(byId('table-select').value, fields, groupFieldId);
  const match = allCategories.find(field => field.fieldName === MATCH_FIELD);
  if (!match) throw new Error('请先初始化共享筛选参数');
  if (fieldKeys.some(key => !allCategories.some(field => field.fieldId === fields[key] && field.fieldName === MASKED_FIELDS[key].name))) throw new Error('请先初始化完整的共享筛选计算字段');
  const creatorType = allCategories.find(field => field.fieldName === '类型');
  if (!creatorType) throw new Error('缺少达人类型字段');
  condition.dataRange = { type: 'ALL', filterInfo: { conjunction: 'and', conditions: [{ fieldId: creatorType.fieldId, fieldType: creatorType.fieldType, operator: 'is', value: '达人' }] } };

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
    byId('config-status').textContent = '正在初始化专用筛选参数和计算标记…';
    try {
      await initializeParameters(byId('table-select').value);
      await loadCategories();
      byId('config-status').textContent = '共享筛选参数已就绪；原投放字段未修改';
    } catch (error) { byId('config-status').textContent = error instanceof Error ? error.message : '初始化失败'; }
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
  let costContextPromise;
  let costContextTable;
  let displayedSelection;
  let successfulSelection;
  let successfulValue;
  const costContext = async () => {
    const tableId = currentConfig.dataConditions[0].tableId;
    if (!costContextPromise || costContextTable !== tableId) {
      costContextTable = tableId;
      costContextPromise = Promise.all([getParameterStore(), dashboard.getCategories(tableId)]).then(([store, categories]) => {
        let channel;
        try { channel = new BroadcastChannel(`nn-aggregate:${tableId}:${store.table.id}:${store.recordId}`); } catch {}
        const cache = createAggregateCache(conditions => {
          console.debug('NN aggregate host request');
          return dashboard.getPreviewData(conditions);
        }, { locks: navigator.locks, channel });
        cleanup.push(cache.dispose);
        return { store, categories, cache };
      }).catch(error => { costContextPromise = null; throw error; });
    }
    return costContextPromise;
  };
  const readCost = async () => {
    const context = await costContext();
    return readCurrentAggregate({
    ...context, saved: currentConfig.dataConditions[0],
    query: context.cache.query,
    onSelection: selected => {
      const key = JSON.stringify(selected);
      if (displayedSelection !== key) {
        displayedSelection = key;
        byId('metric-value').textContent = '—';
        byId('metric-status').textContent = '正在更新…';
        document.querySelector('.metric').setAttribute('aria-busy', 'true');
      }
    },
    });
  };
  const aggregateHost = {
    getData: () => metric === 'FILTERS' ? dashboard.getData() : readCost(),
    onConfigChange: callback => dashboard.onConfigChange(callback),
    onDataChange: callback => dashboard.onDataChange(event => {
      if (metric === 'FILTERS') callback(event);
      // Cost preview responses also send notifications. They must not recurse.
    }),
  };
  const binding = attachViewData(aggregateHost, {
    onConfig: applyDisplayConfig,
    onData: data => {
      if (metric === 'FILTERS') {
        filterUI.setOptions(data);
      } else {
        renderData(data);
        successfulSelection = displayedSelection;
        successfulValue = byId('metric-value').textContent;
      }
    },
    onError: error => {
      const message = aggregateErrorMessage(error);
      showError(message);
      // Reuse a good number only for the exact same selection, never a new one.
      if (/E_READ|E_TIMEOUT/.test(message) && metric !== 'FILTERS' && displayedSelection === successfulSelection && successfulValue !== undefined) byId('metric-value').textContent = successfulValue;
      console.warn('NN aggregate read failed', message.match(/E_[A-Z]+/)?.[0]);
    },
  });
  cleanup.push(binding.dispose);
  if (metric !== 'FILTERS') {
    let stopped = false;
    const subscriptions = [];
    const requestRefresh = () => { if (!stopped && document.visibilityState === 'visible') binding.refresh(true); };
    // Bounded polling cannot be postponed forever by a stream of formula events.
    // It reads only selector state and four aggregates, never campaign records.
    const poll = setInterval(() => { if (!stopped && document.visibilityState === 'visible') binding.refresh(); }, 5000);
    document.addEventListener('visibilitychange', requestRefresh);
    cleanup.push(() => { stopped = true; clearInterval(poll); document.removeEventListener('visibilitychange', requestRefresh); for (const off of subscriptions) off(); });
    costContext().then(({ store }) => { if (!stopped) subscriptions.push(store.listen(requestRefresh)); }).catch(() => {});
  }
  await binding.refresh();
}

window.addEventListener('pagehide', () => { for (const unsubscribe of cleanup) unsubscribe(); }, { once: true });
start().catch(() => {
  if (metric === 'FILTERS' && !configuring) byId('filter-panel').textContent = '请在组件配置中初始化共享筛选参数';
  else showError('组件尚未连接飞书，请在仪表盘内配置');
});
