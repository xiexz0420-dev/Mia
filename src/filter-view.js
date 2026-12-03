import { readFilterOptions } from './filter-model.js';
import { getParameterStore } from './parameters.js';

export async function createFilterView(config, root) {
  const settings = config.customConfig;
  const store = await getParameterStore();
  const dimensions = settings.filterDimensions;
  root.classList.toggle('single-filter', dimensions.length === 1);
  const selections = Object.fromEntries(await Promise.all(dimensions.map(async dimension => [dimension.key, await store.read(dimension.key)])));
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
      const selected = selections[dimension.key];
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
    const previous = selections[dimension.key];
    selections[dimension.key] = value;
    busy = true;
    status.textContent = '正在更新筛选…';
    render();
    try {
      await store.write(dimension.key, value);
      status.textContent = '';
    } catch {
      selections[dimension.key] = previous;
      status.textContent = '未能保存筛选参数，请检查飞书权限';
    } finally {
      busy = false;
      if (!disposed) render();
    }
  }

  const off = store.listen(async changed => {
    try {
      if (changed && !dimensions.some(dimension => changed.includes(dimension.key))) return;
      for (const dimension of dimensions) {
        const value = await store.read(dimension.key);
        if (!busy) selections[dimension.key] = value;
      }
      if (!disposed && !busy) render();
    } catch {}
  });
  render();
  return {
    setOptions(data) { values = readFilterOptions(data, dimensions); if (!disposed) render(); },
    dispose() { disposed = true; off(); },
  };
}
