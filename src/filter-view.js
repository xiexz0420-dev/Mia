import { base } from '@lark-base-open/js-sdk';
import { assertDedicatedView, getDimensionSelection, planDimensionChange, readFilterOptions } from './filter-model.js';

export async function createFilterView(config, root) {
  const settings = config.customConfig;
  assertDedicatedView(settings.filterViewName);
  const table = await base.getTableById(config.dataConditions[0].tableId);
  const view = await table.getViewById(settings.filterViewId);
  const dimensions = settings.filterDimensions;
  root.classList.toggle('single-filter', dimensions.length === 1);
  let info = await view.getFilterInfo();
  let values = {};
  let busy = false;
  let disposed = false;

  const status = document.createElement('p');
  status.className = 'filter-status';
  status.setAttribute('role', 'status');
  const cards = document.createElement('div');
  cards.className = 'filter-card-grid';
  root.replaceChildren(cards, status);

  function render() {
    cards.replaceChildren();
    for (const dimension of dimensions) {
      const selected = getDimensionSelection(info, dimension);
      const card = document.createElement('section');
      card.className = 'filter-card';
      const heading = document.createElement('h2');
      heading.textContent = `筛选：${dimension.label}`;
      card.append(heading);
      if (dimension.key === 'month') {
        const select = document.createElement('select');
        select.setAttribute('aria-label', dimension.label);
        for (const value of [null, ...(values[dimension.key] || [])]) {
          const option = document.createElement('option');
          option.value = value === null ? '__all__' : value;
          option.textContent = value === null ? '全部月份' : value || '（空白）';
          option.selected = selected === value;
          select.append(option);
        }
        select.disabled = busy;
        select.addEventListener('change', () => change(dimension, select.value === '__all__' ? null : select.value));
        card.append(select);
      } else {
        const chips = document.createElement('div');
        chips.className = 'filter-chips';
        for (const value of [null, ...(values[dimension.key] || [])]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = value === null ? '全部' : value || '（空白）';
          button.setAttribute('aria-pressed', String(selected === value));
          button.disabled = busy;
          button.addEventListener('click', () => change(dimension, value));
          chips.append(button);
        }
        card.append(chips);
      }
      cards.append(card);
    }
  }

  async function change(dimension, value) {
    if (busy || disposed) return;
    busy = true;
    status.textContent = '正在更新筛选…';
    render();
    try {
      info = await view.getFilterInfo();
      const operation = planDimensionChange(info, dimension, value, crypto.randomUUID());
      if (operation) {
        // Change the dedicated view's filter configuration only, never records.
        await view.setFilter(operation.type, operation.params);
        await view.applySetting();
      }
      info = await view.getFilterInfo();
      status.textContent = '';
    } catch {
      status.textContent = '未能更新专用视图筛选，请检查飞书权限';
    } finally {
      busy = false;
      if (!disposed) render();
    }
  }

  render();
  return {
    setOptions(data) { values = readFilterOptions(data, dimensions); if (!disposed) render(); },
    dispose() { disposed = true; },
  };
}
