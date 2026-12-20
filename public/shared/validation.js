/**
 * 前后端共用的数据校验与格式化工具。
 * - Worker 通过相对路径引入
 * - 浏览器通过 /shared/validation.js 引入
 */

export const SUBJECTS = Object.freeze(['语文', '数学', '英语']);
export const MIN_CLASS = 1;
export const MAX_CLASS = 24;
export const LIMITS = Object.freeze({ name: 20, office: 30, notes: 200 });

export const CLASS_NUMBERS = Object.freeze(
  Array.from({ length: MAX_CLASS - MIN_CLASS + 1 }, (_, index) => MIN_CLASS + index),
);

function normalizeSingleLine(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeNotes(value) {
  return value.replace(/\r\n?/g, '\n').trim();
}

/**
 * 校验并规范化老师信息。
 * 成功返回 { value }，失败返回 { errors }（键为字段名，值为中文提示）。
 */
export function validateTeacherInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { errors: { form: '请求内容格式不正确，应为 JSON 对象' } };
  }

  const errors = {};

  // 姓名
  let name = '';
  if (typeof input.name !== 'string') {
    errors.name = '请输入老师姓名';
  } else {
    name = normalizeSingleLine(input.name);
    if (!name) errors.name = '请输入老师姓名';
    else if (name.length > LIMITS.name) errors.name = `姓名不能超过 ${LIMITS.name} 个字`;
  }

  // 科目
  const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
  if (!SUBJECTS.includes(subject)) {
    errors.subject = '请选择科目：语文、数学或英语';
  }

  // 任教班级
  let classes = [];
  if (!Array.isArray(input.classes) || input.classes.length === 0) {
    errors.classes = '请至少选择一个任教班级';
  } else {
    const unique = new Set();
    let invalid = false;
    for (const item of input.classes) {
      if (!Number.isInteger(item) || item < MIN_CLASS || item > MAX_CLASS) {
        invalid = true;
        break;
      }
      unique.add(item);
    }
    if (invalid) errors.classes = `班级编号必须是 ${MIN_CLASS}–${MAX_CLASS} 的整数`;
    else classes = [...unique].sort((a, b) => a - b);
  }

  // 办公室（选填）
  let office = '';
  if (input.office !== undefined && input.office !== null && typeof input.office !== 'string') {
    errors.office = '办公室格式不正确';
  } else if (typeof input.office === 'string') {
    office = normalizeSingleLine(input.office);
    if (office.length > LIMITS.office) errors.office = `办公室不能超过 ${LIMITS.office} 个字`;
  }

  // 备注（选填）
  let notes = '';
  if (input.notes !== undefined && input.notes !== null && typeof input.notes !== 'string') {
    errors.notes = '备注格式不正确';
  } else if (typeof input.notes === 'string') {
    notes = normalizeNotes(input.notes);
    if (notes.length > LIMITS.notes) errors.notes = `备注不能超过 ${LIMITS.notes} 个字`;
  }

  if (Object.keys(errors).length > 0) return { errors };

  return { value: { name, subject, classes, office, notes } };
}

/**
 * 把 [1, 2, 3, 5, 7, 8] 格式化为 "1–3班、5班、7–8班"。
 */
export function formatClassRanges(classes) {
  const sorted = [...new Set(classes)]
    .filter((item) => Number.isInteger(item))
    .sort((a, b) => a - b);
  if (sorted.length === 0) return '';

  const parts = [];
  let start = sorted[0];
  let previous = sorted[0];

  for (let index = 1; index <= sorted.length; index += 1) {
    const current = sorted[index];
    if (current === previous + 1) {
      previous = current;
      continue;
    }
    parts.push(start === previous ? `${start}班` : `${start}–${previous}班`);
    start = current;
    previous = current;
  }

  return parts.join('、');
}
