import { base, FieldType } from '@lark-base-open/js-sdk';
import { FILTER_DIMENSIONS } from './filter-model.js';
import { PARAMETER_TABLE, PARAMETER_MARKER_FIELD, PARAMETER_MARKER, PARAMETER_DESCRIPTION, MATCH_FIELD, MONTH_MATCH_FIELD, MASKED_FIELDS, parameterFieldName, encodeParameter, decodeParameter, createMatchFormula } from './parameter-model.js';

const textCell = value => value ? [{ type: 'text', text: value }] : null;

async function getControlTable(create) {
  let metadata = (await base.getTableMetaList()).find(table => table.name === PARAMETER_TABLE);
  if (!metadata && create) {
    const result = await base.addTable({ name: PARAMETER_TABLE, fields: [] });
    metadata = { id: result.tableId, name: PARAMETER_TABLE };
  }
  if (!metadata || metadata.name !== PARAMETER_TABLE) throw new Error('请先在组件设置中初始化共享筛选参数');
  return base.getTableById(metadata.id);
}

export async function getParameterStore({ create = false } = {}) {
  // This table is created solely for selector state. No campaign record is read.
  const table = await getControlTable(create);
  const fields = await table.getFieldMetaList();
  const needed = [PARAMETER_MARKER_FIELD, ...FILTER_DIMENSIONS.map(parameterFieldName)];
  for (const name of needed) {
    let field = fields.find(item => item.name === name);
    if (!field && create) {
      const id = await table.addField({ name, type: FieldType.Text });
      field = { id, name, type: FieldType.Text };
      fields.push(field);
    }
    if (!field || field.type !== FieldType.Text) throw new Error('专用筛选参数字段不完整');
  }
  const marker = fields.find(field => field.name === PARAMETER_MARKER_FIELD);
  const ids = await table.getRecordIdList();
  if (ids.length > 20) throw new Error('专用参数表行数异常，请检查参数表');
  let recordId;
  for (const id of ids) {
    if (await table.getCellString(marker.id, id) === PARAMETER_MARKER) {
      if (recordId) throw new Error('专用参数表存在重复控制行');
      recordId = id;
    }
  }
  const fieldIds = Object.fromEntries(FILTER_DIMENSIONS.map(dimension => [dimension.key, fields.find(field => field.name === parameterFieldName(dimension)).id]));
  if (!recordId && create) recordId = await table.addRecord({ fields: { [marker.id]: textCell(PARAMETER_MARKER), [fieldIds.month]: textCell('10月') } });
  if (!recordId) throw new Error('未找到专用筛选参数行');
  return {
    table, recordId, fieldIds,
    async read(key) {
      if (!fieldIds[key]) throw new Error('未知筛选参数');
      return decodeParameter(await table.getCellString(fieldIds[key], recordId));
    },
    async readAll() {
      // One RPC reads only this dedicated control row, never source records.
      const { fields: cells } = await table.getRecordById(recordId);
      return Object.fromEntries(Object.entries(fieldIds).map(([key, id]) => {
        const cell = cells[id];
        const value = Array.isArray(cell) ? cell.map(part => part.text || '').join('') : typeof cell === 'string' ? cell : '';
        return [key, decodeParameter(value)];
      }));
    },
    async write(key, value) {
      if (!fieldIds[key]) throw new Error('未知筛选参数');
      // The only data write in this app: one cell in the named control row.
      const result = await table.setCellValue(fieldIds[key], recordId, textCell(encodeParameter(value)));
      if (!result) throw new Error('飞书未能保存筛选参数');
    },
    listen(callback) { return table.onRecordModify(event => {
      if (event.data?.recordId !== recordId) return;
      const changed = event.data.fieldIds;
      callback(changed?.length ? Object.keys(fieldIds).filter(key => changed.includes(fieldIds[key])) : undefined);
    }); },
  };
}

export async function initializeParameters(sourceTableId) {
  const metadata = await base.getTableMetaById(sourceTableId);
  if (metadata.name !== '明细(自动生成勿改)') throw new Error('请在看板明细数据表中初始化');
  const store = await getParameterStore({ create: true });
  const source = await base.getTableById(sourceTableId);
  const fields = await source.getFieldMetaList();
  for (const dimension of FILTER_DIMENSIONS) {
    if (!fields.some(field => field.name === dimension.label)) throw new Error(`缺少${dimension.label}字段`);
  }
  const definitions = [
    { name: MATCH_FIELD, formula: createMatchFormula() },
    { name: MONTH_MATCH_FIELD, formula: createMatchFormula(FILTER_DIMENSIONS.filter(dimension => dimension.key === 'month')) },
    ...Object.values(MASKED_FIELDS).map(field => ({ name: field.name, formula: `IF([${MATCH_FIELD}]=1,[${field.source}],0)` })),
  ];
  for (const definition of definitions) {
    const existing = fields.find(field => field.name === definition.name);
    if (existing) {
      const match = fields.find(field => field.name === MATCH_FIELD);
      const owned = existing.description?.content?.includes(PARAMETER_DESCRIPTION) || existing.property?.formula?.includes(PARAMETER_TABLE) || existing.property?.formula?.includes(store.table.id) || (match && existing.property?.formula?.includes(match.id));
      if (existing.type !== FieldType.Formula || !owned) throw new Error('同名标记已存在，请检查后重试');
      continue;
    }
    await source.addField({ name: definition.name, type: FieldType.Formula, property: { formula: definition.formula, dataType: { type: FieldType.Number }, formatter: '0.00' }, description: { content: PARAMETER_DESCRIPTION } });
  }
  return store;
}
