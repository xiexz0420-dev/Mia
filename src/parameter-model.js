import { FILTER_DIMENSIONS } from './filter-model.js';

export const PARAMETER_TABLE = '看板筛选参数_专用';
export const PARAMETER_MARKER_FIELD = '参数标识';
export const PARAMETER_MARKER = 'NN看板共享筛选';
export const MATCH_FIELD = '共享筛选命中';
export const MONTH_MATCH_FIELD = '共享月份命中';
export const PARAMETER_EMPTY = '__NN_EMPTY__';
export const PARAMETER_DESCRIPTION = '由NN看板共享筛选参数生成';
export const parameterFieldName = dimension => `筛选_${dimension.label}`;

export const encodeParameter = value => value === null ? '' : value === '' ? PARAMETER_EMPTY : value;
export const decodeParameter = value => value === '' ? null : value === PARAMETER_EMPTY ? '' : value;

function reference(name) {
  if (!name || /[\[\]\r\n]/u.test(name)) throw new Error('字段名称不能用于此筛选公式');
  return `[${name}]`;
}

export function createMatchFormula(dimensions = FILTER_DIMENSIONS) {
  const clauses = dimensions.map(dimension => {
    const selected = `ARRAYJOIN(${reference(PARAMETER_TABLE)}.FILTER(CurrentValue.${reference(PARAMETER_MARKER_FIELD)}="${PARAMETER_MARKER}").${reference(parameterFieldName(dimension))},"")`;
    const source = reference(dimension.label);
    return `IF(${selected}="${PARAMETER_EMPTY}",ISBLANK(${source}),OR(${selected}="",${source}=${selected}))`;
  });
  return `IF(AND(${clauses.join(',')}),1,0)`;
}

export function createMatchRange(field) {
  if (!field?.id || field.name !== MATCH_FIELD) throw new Error('尚未创建专用筛选标记');
  return { type: 'ALL', filterInfo: { conjunction: 'and', conditions: [{ fieldId: field.id, fieldType: field.type, operator: 'is', value: 1 }] } };
}
