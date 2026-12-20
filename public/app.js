import {
  SUBJECTS,
  MIN_CLASS,
  MAX_CLASS,
  LIMITS,
  CLASS_NUMBERS,
  validateTeacherInput,
  formatClassRanges,
} from './shared/validation.js';

const API_BASE = '/api';
const ALL_SUBJECTS = '全部';
const SUBJECT_KEYS = { 语文: 'chinese', 数学: 'math', 英语: 'english' };
const SUBJECT_ORDER = { 语文: 1, 数学: 2, 英语: 3 };
const MAX_QUERY_LENGTH = 50;
const REFRESH_INTERVAL_MS = 45000;
const AUTO_REFRESH_MIN_GAP_MS = 30000;

const $ = (id) => document.getElementById(id);

const dom = {
  searchInput: $('search-input'),
  searchClear: $('search-clear'),
  subjectTabs: $('subject-tabs'),
  classAll: $('class-all'),
  classAllCount: $('class-all-count'),
  resetFilters: $('reset-filters'),
  classGrid: $('class-grid'),
  resultsSummary: $('results-summary'),
  updatedAt: $('updated-at'),
  refreshBtn: $('refresh-btn'),
  loadError: $('load-error'),
  loadErrorText: $('load-error-text'),
  retryBtn: $('retry-btn'),
  teacherGrid: $('teacher-grid'),
  emptyState: $('empty-state'),
  emptyTitle: $('empty-title'),
  emptyText: $('empty-text'),
  emptyPrimary: $('empty-primary'),
  emptySecondary: $('empty-secondary'),
  statTotal: $('stat-total'),
  statClasses: $('stat-classes'),
  statSubjects: $('stat-subjects'),
  footerYear: $('footer-year'),

  teacherDialog: $('teacher-dialog'),
  teacherForm: $('teacher-form'),
  modalBody: document.querySelector('#teacher-dialog .modal__body'),
  dialogTitle: $('dialog-title'),
  dialogSubtitle: $('dialog-subtitle'),
  dialogClose: $('dialog-close'),
  formName: $('form-name'),
  formSubjects: $('form-subjects'),
  formClasses: $('form-classes'),
  classPickedCount: $('class-picked-count'),
  pickAllClasses: $('pick-all-classes'),
  pickClearClasses: $('pick-clear-classes'),
  formOffice: $('form-office'),
  formNotes: $('form-notes'),
  notesCount: $('notes-count'),
  formError: $('form-error'),
  formErrorText: $('form-error-text'),
  formCancel: $('form-cancel'),
  formSubmit: $('form-submit'),
  submitLabel: $('submit-label'),

  errName: $('err-name'),
  errSubject: $('err-subject'),
  errClasses: $('err-classes'),
  errOffice: $('err-office'),
  errNotes: $('err-notes'),

  deleteDialog: $('delete-dialog'),
  deleteTarget: $('delete-target'),
  deleteCancel: $('delete-cancel'),
  deleteConfirm: $('delete-confirm'),
  deleteConfirmLabel: $('delete-confirm-label'),

  toastRegion: $('toast-region'),
};

const state = {
  teachers: [],
  filters: { query: '', subject: ALL_SUBJECTS, classNo: 0 },
  loaded: false,
  loading: false,
  initialLoading: false,
  error: null,
  lastLoadedAt: null,
  editingId: null,
  deletingId: null,
  submitting: false,
  deleting: false,
  classButtons: new Map(),
};

let loadSequence = 0;

/* ==========================================================================
   通用工具
   ========================================================================== */

const SVG_NS = 'http://www.w3.org/2000/svg';

function icon(name, className = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#icon-${name}`);
  svg.append(use);
  return svg;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function sortTeachers(list) {
  return list.sort((a, b) => {
    const subjectDiff = (SUBJECT_ORDER[a.subject] ?? 9) - (SUBJECT_ORDER[b.subject] ?? 9);
    if (subjectDiff !== 0) return subjectDiff;
    const nameDiff = a.name.localeCompare(b.name, 'zh-Hans-CN');
    if (nameDiff !== 0) return nameDiff;
    return String(a.createdAt).localeCompare(String(b.createdAt));
  });
}

const cnTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai',
});

const cnFullFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai',
});

const cnClockFormatter = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Shanghai',
});

function parseDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatUpdatedAt(value) {
  const date = parseDate(value);
  return date ? cnTimeFormatter.format(date) : '';
}

function formatFullDate(value) {
  const date = parseDate(value);
  return date ? cnFullFormatter.format(date) : '';
}

function formatClock(value) {
  const date = parseDate(value);
  return date ? cnClockFormatter.format(date) : '';
}

/* ==========================================================================
   接口请求
   ========================================================================== */

class ApiError extends Error {
  constructor(message, { status = 0, code = 'ERROR', fields = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

async function apiRequest(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new ApiError('网络连接失败，请检查网络后重试', { code: 'NETWORK_ERROR' });
  }

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const apiError = payload && typeof payload === 'object' ? payload.error : null;
    throw new ApiError((apiError && apiError.message) || `请求失败（${response.status}）`, {
      status: response.status,
      code: (apiError && apiError.code) || 'HTTP_ERROR',
      fields: (apiError && apiError.fields) || null,
    });
  }

  return payload;
}

function normalizeTeacher(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;
  const classes = Array.isArray(raw.classes)
    ? [...new Set(raw.classes.filter((item) => Number.isInteger(item)))].sort((a, b) => a - b)
    : [];
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
    subject: SUBJECTS.includes(raw.subject) ? raw.subject : '',
    classes,
    office: typeof raw.office === 'string' ? raw.office : '',
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

function requireTeacher(payload) {
  const teacher = normalizeTeacher(payload && payload.data);
  if (!teacher) throw new ApiError('服务器返回了无法识别的数据', { code: 'BAD_RESPONSE' });
  return teacher;
}

async function apiListTeachers() {
  const payload = await apiRequest('/teachers');
  if (!payload || !Array.isArray(payload.data)) {
    throw new ApiError('服务器返回了无法识别的数据', { code: 'BAD_RESPONSE' });
  }
  return payload.data.map(normalizeTeacher).filter(Boolean);
}

async function apiCreateTeacher(input) {
  return requireTeacher(await apiRequest('/teachers', { method: 'POST', body: input }));
}

async function apiUpdateTeacher(id, input) {
  return requireTeacher(
    await apiRequest(`/teachers/${encodeURIComponent(id)}`, { method: 'PUT', body: input }),
  );
}

async function apiDeleteTeacher(id) {
  await apiRequest(`/teachers/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/* ==========================================================================
   筛选逻辑
   ========================================================================== */

function normalizeFilters(candidate = {}) {
  const rawQuery = typeof candidate.query === 'string' ? candidate.query : '';
  const query = rawQuery.slice(0, MAX_QUERY_LENGTH);
  const subject = SUBJECTS.includes(candidate.subject) ? candidate.subject : ALL_SUBJECTS;
  const classNo =
    Number.isInteger(candidate.classNo) &&
    candidate.classNo >= MIN_CLASS &&
    candidate.classNo <= MAX_CLASS
      ? candidate.classNo
      : 0;
  return { query, subject, classNo };
}

function readFiltersFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const rawClass = Number(params.get('class'));
  return normalizeFilters({
    query: (params.get('q') || '').trim(),
    subject: params.get('subject') || ALL_SUBJECTS,
    classNo: rawClass,
  });
}

function syncFiltersToUrl() {
  const params = new URLSearchParams();
  const query = state.filters.query.trim();
  if (query) params.set('q', query);
  if (state.filters.subject !== ALL_SUBJECTS) params.set('subject', state.filters.subject);
  if (state.filters.classNo !== 0) params.set('class', String(state.filters.classNo));
  const search = params.toString();
  const next = `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', next);
}

function hasActiveFilters(filters = state.filters) {
  return (
    filters.query.trim() !== '' ||
    filters.subject !== ALL_SUBJECTS ||
    filters.classNo !== 0
  );
}

function tokenize(query) {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function matchesTeacher(teacher, filters, tokens = tokenize(filters.query)) {
  if (filters.subject !== ALL_SUBJECTS && teacher.subject !== filters.subject) return false;
  if (filters.classNo !== 0 && !teacher.classes.includes(filters.classNo)) return false;
  if (tokens.length === 0) return true;

  const haystack = [
    teacher.name,
    teacher.subject,
    teacher.office,
    teacher.notes,
    teacher.classes.map((classNo) => `${classNo}班`).join(' '),
    teacher.classes.join(' '),
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

function applyFilters(candidate, { syncUrl = true } = {}) {
  state.filters = normalizeFilters(candidate);
  if (dom.searchInput.value !== state.filters.query) {
    dom.searchInput.value = state.filters.query;
  }
  if (syncUrl) syncFiltersToUrl();
  renderAll();
}

function resetFilters({ focusSearch = false } = {}) {
  applyFilters({ query: '', subject: ALL_SUBJECTS, classNo: 0 });
  if (focusSearch) dom.searchInput.focus();
}

/* ==========================================================================
   渲染
   ========================================================================== */

function renderStats() {
  const coveredClasses = new Set();
  const coveredSubjects = new Set();
  for (const teacher of state.teachers) {
    for (const classNo of teacher.classes) coveredClasses.add(classNo);
    if (SUBJECTS.includes(teacher.subject)) coveredSubjects.add(teacher.subject);
  }
  dom.statTotal.textContent = String(state.teachers.length);
  dom.statClasses.textContent = String(coveredClasses.size);
  dom.statSubjects.textContent = String(coveredSubjects.size);
}

function updateFilterControls() {
  const { query, subject, classNo } = state.filters;
  const tokens = tokenize(query);

  if (dom.searchInput.value !== query) dom.searchInput.value = query;
  dom.searchClear.hidden = query.length === 0;
  dom.resetFilters.hidden = !hasActiveFilters();

  // 科目按钮：数量 = 在当前班级 + 关键词条件下，该科目的老师数
  for (const tab of dom.subjectTabs.querySelectorAll('.subject-tab')) {
    const tabSubject = tab.dataset.subject;
    const isActive = tabSubject === subject;
    tab.classList.toggle('is-active', isActive);
    tab.setAttribute('aria-pressed', String(isActive));
    const count = state.teachers.filter((teacher) =>
      matchesTeacher(teacher, { query, subject: tabSubject, classNo }, tokens),
    ).length;
    const countEl = tab.querySelector('.subject-tab__count');
    if (countEl) countEl.textContent = String(count);
  }

  // 班级按钮：数量 = 在当前科目 + 关键词条件下，该班级的老师数
  const allClassCount = state.teachers.filter((teacher) =>
    matchesTeacher(teacher, { query, subject, classNo: 0 }, tokens),
  ).length;
  dom.classAllCount.textContent = String(allClassCount);
  dom.classAll.classList.toggle('is-active', classNo === 0);
  dom.classAll.setAttribute('aria-pressed', String(classNo === 0));

  for (const classNoValue of CLASS_NUMBERS) {
    const entry = state.classButtons.get(classNoValue);
    if (!entry) continue;
    const count = state.teachers.filter((teacher) =>
      matchesTeacher(teacher, { query, subject, classNo: classNoValue }, tokens),
    ).length;
    entry.count.textContent = String(count);
    entry.button.classList.toggle('has-teachers', count > 0);
    entry.button.classList.toggle('is-active', classNo === classNoValue);
    entry.button.setAttribute('aria-pressed', String(classNo === classNoValue));
    entry.button.setAttribute('aria-label', `第 ${classNoValue} 班，${count} 位老师`);
  }
}

function createTeacherCard(teacher) {
  const card = el('article', 'teacher-card');
  card.dataset.subject = SUBJECT_KEYS[teacher.subject] || '';
  card.dataset.id = teacher.id;
  card.setAttribute(
    'aria-label',
    `${teacher.name}，${teacher.subject}老师，任教${formatClassRanges(teacher.classes)}`,
  );

  const header = el('div', 'teacher-card__header');
  const avatar = el('span', 'avatar', Array.from(teacher.name)[0] || '师');
  avatar.setAttribute('aria-hidden', 'true');
  const identity = el('div', 'teacher-card__identity');
  identity.append(el('h3', 'teacher-card__name', teacher.name));
  if (teacher.subject) {
    identity.append(el('span', 'badge badge--subject', teacher.subject));
  }
  header.append(avatar, identity);

  const classes = el('div', 'teacher-card__classes');
  classes.append(el('span', 'section-label', '任教班级'));
  const chipRow = el('div', 'chip-row');
  for (const classNo of teacher.classes) {
    const chip = el('span', 'class-chip', `${classNo}班`);
    if (state.filters.classNo === classNo) chip.classList.add('is-hit');
    chipRow.append(chip);
  }
  classes.append(chipRow);

  const infos = el('div', 'teacher-card__infos');
  if (teacher.office) {
    const row = el('div', 'info-row');
    row.append(icon('pin'));
    const text = el('span', 'info-row__text');
    text.append(el('span', 'info-row__label', '办公室'));
    text.append(document.createTextNode(teacher.office));
    row.append(text);
    infos.append(row);
  }
  if (teacher.notes) {
    const notesBox = el('div', 'teacher-card__notes');
    const row = el('div', 'info-row');
    row.append(icon('note'));
    const text = el('span', 'info-row__text');
    text.append(el('span', 'info-row__label', '备注'));
    text.append(document.createTextNode(teacher.notes));
    row.append(text);
    notesBox.append(row);
    infos.append(notesBox);
  }

  const footer = el('div', 'teacher-card__footer');
  const updated = formatUpdatedAt(teacher.updatedAt);
  if (updated) {
    const time = el('time', 'teacher-card__time', `更新于 ${updated}`);
    time.dateTime = teacher.updatedAt;
    const full = formatFullDate(teacher.updatedAt);
    if (full) time.title = full;
    footer.append(time);
  }

  const actions = el('div', 'teacher-card__actions');
  const editBtn = el('button', 'btn btn--ghost btn--tiny btn--edit');
  editBtn.type = 'button';
  editBtn.dataset.action = 'edit';
  editBtn.dataset.id = teacher.id;
  editBtn.setAttribute('aria-label', `编辑 ${teacher.name} 的信息`);
  editBtn.append(icon('edit'), document.createTextNode('编辑'));

  const deleteBtn = el('button', 'btn btn--ghost btn--tiny btn--delete');
  deleteBtn.type = 'button';
  deleteBtn.dataset.action = 'delete';
  deleteBtn.dataset.id = teacher.id;
  deleteBtn.setAttribute('aria-label', `删除 ${teacher.name}`);
  deleteBtn.append(icon('trash'), document.createTextNode('删除'));
  actions.append(editBtn, deleteBtn);
  footer.append(actions);

  card.append(header, classes);
  if (infos.childElementCount > 0) card.append(infos);
  card.append(footer);
  return card;
}

function createSkeletonCard() {
  const card = el('div', 'skeleton-card');
  card.setAttribute('aria-hidden', 'true');

  const head = el('div', 'skeleton-card__head');
  head.append(el('div', 'skeleton-block skeleton-avatar'));
  const stack = el('div', 'skeleton-stack');
  stack.append(
    el('div', 'skeleton-line skeleton-line--md'),
    el('div', 'skeleton-line skeleton-line--sm'),
  );
  head.append(stack);

  const chips = el('div', 'skeleton-chips');
  for (let index = 0; index < 4; index += 1) {
    chips.append(el('div', 'skeleton-block skeleton-chip'));
  }

  card.append(
    head,
    el('div', 'skeleton-line skeleton-line--lg'),
    chips,
    el('div', 'skeleton-line skeleton-line--lg'),
    el('div', 'skeleton-line skeleton-line--md'),
  );
  return card;
}

function renderSkeletons() {
  dom.teacherGrid.replaceChildren(
    ...Array.from({ length: 6 }, () => createSkeletonCard()),
  );
  dom.teacherGrid.hidden = false;
  dom.teacherGrid.setAttribute('aria-busy', 'true');
  dom.loadError.hidden = true;
  dom.emptyState.hidden = true;
  dom.resultsSummary.textContent = '正在加载老师名录…';
}

function buildNoMatchText() {
  const parts = [];
  const query = state.filters.query.trim();
  if (query) parts.push(`关键词“${query}”`);
  if (state.filters.subject !== ALL_SUBJECTS) parts.push(`${state.filters.subject}老师`);
  if (state.filters.classNo !== 0) parts.push(`${state.filters.classNo} 班`);
  const scope = parts.length > 0 ? parts.join(' · ') : '当前条件';
  return `没有符合“${scope}”的老师。可以换个筛选条件，或者直接把这位老师添加进来。`;
}

function renderResults() {
  if (state.initialLoading) return;

  if (!state.loaded) {
    dom.teacherGrid.hidden = true;
    dom.teacherGrid.replaceChildren();
    dom.teacherGrid.setAttribute('aria-busy', 'false');
    dom.emptyState.hidden = true;
    dom.loadError.hidden = false;
    dom.loadErrorText.textContent = state.error || '网络似乎开了个小差，请稍后重试。';
    dom.resultsSummary.textContent = '加载失败，请点击“重新加载”再试一次';
    dom.updatedAt.hidden = true;
    return;
  }

  dom.loadError.hidden = true;

  const tokens = tokenize(state.filters.query);
  const filtered = state.teachers.filter((teacher) =>
    matchesTeacher(teacher, state.filters, tokens),
  );
  const active = hasActiveFilters();

  if (state.teachers.length === 0) {
    dom.resultsSummary.textContent = '还没有收录老师';
  } else if (active) {
    dom.resultsSummary.textContent = `找到 ${filtered.length} 位老师（从全部 ${state.teachers.length} 位中筛选）`;
  } else {
    dom.resultsSummary.textContent = `共 ${state.teachers.length} 位老师，信息由同学们共同维护`;
  }

  if (state.lastLoadedAt) {
    dom.updatedAt.textContent = `更新于 ${formatClock(state.lastLoadedAt)}`;
    dom.updatedAt.hidden = false;
  } else {
    dom.updatedAt.hidden = true;
  }

  if (filtered.length === 0) {
    dom.teacherGrid.hidden = true;
    dom.teacherGrid.replaceChildren();
    dom.teacherGrid.setAttribute('aria-busy', 'false');
    dom.emptyState.hidden = false;

    if (state.teachers.length === 0) {
      dom.emptyTitle.textContent = '名录还是空的';
      dom.emptyText.textContent = '添加第一位老师，让同学们都能快速找到他（她）。';
      dom.emptyPrimary.textContent = '添加第一位老师';
      dom.emptyPrimary.dataset.emptyAction = 'add';
      dom.emptySecondary.hidden = true;
    } else {
      dom.emptyTitle.textContent = '没有找到匹配的老师';
      dom.emptyText.textContent = buildNoMatchText();
      dom.emptyPrimary.textContent = '添加老师';
      dom.emptyPrimary.dataset.emptyAction = 'add';
      dom.emptySecondary.textContent = '清除全部筛选';
      dom.emptySecondary.dataset.emptyAction = 'reset';
      dom.emptySecondary.hidden = false;
    }
    return;
  }

  dom.emptyState.hidden = true;
  dom.teacherGrid.hidden = false;
  dom.teacherGrid.replaceChildren(...filtered.map(createTeacherCard));
  dom.teacherGrid.setAttribute('aria-busy', 'false');
}

function renderAll() {
  renderStats();
  updateFilterControls();
  renderResults();
}

/* ==========================================================================
   数据加载
   ========================================================================== */

async function loadTeachers({ initial = false, announce = false } = {}) {
  const requestId = ++loadSequence;

  if (initial) {
    state.loading = true;
    state.initialLoading = true;
    state.error = null;
    renderAll();
    renderSkeletons();
  }

  try {
    const teachers = sortTeachers(await apiListTeachers());
    if (requestId !== loadSequence) return;
    state.teachers = teachers;
    state.loaded = true;
    state.error = null;
    state.lastLoadedAt = new Date();
    if (announce) toast(`已刷新，共 ${teachers.length} 位老师`, 'success');
  } catch (error) {
    if (requestId !== loadSequence) return;
    if (!state.loaded) {
      state.error = error.message || '加载失败，请稍后重试';
    } else if (announce) {
      toast(`刷新失败：${error.message || '请稍后重试'}`, 'error');
    }
  } finally {
    if (requestId === loadSequence) {
      state.loading = false;
      state.initialLoading = false;
      renderAll();
    }
  }
}

async function handleRefresh() {
  if (dom.refreshBtn.classList.contains('is-spinning')) return;
  dom.refreshBtn.classList.add('is-spinning');
  dom.refreshBtn.disabled = true;
  await loadTeachers({ announce: true });
  dom.refreshBtn.classList.remove('is-spinning');
  dom.refreshBtn.disabled = false;
}

function refreshSilently() {
  return loadTeachers();
}

/* ==========================================================================
   Toast
   ========================================================================== */

const TOAST_ICONS = { success: 'check', error: 'alert', info: 'info' };

function toast(message, type = 'success', duration = 3400) {
  const node = el('div', `toast toast--${type}`);
  node.append(icon(TOAST_ICONS[type] || 'info'));
  node.append(el('span', '', message));
  dom.toastRegion.append(node);

  while (dom.toastRegion.children.length > 3) {
    dom.toastRegion.firstElementChild.remove();
  }

  window.setTimeout(() => {
    if (!node.isConnected) return;
    node.classList.add('is-leaving');
    window.setTimeout(() => node.remove(), 220);
  }, duration);
}

/* ==========================================================================
   弹窗通用
   ========================================================================== */

function isAnyDialogOpen() {
  return dom.teacherDialog.open || dom.deleteDialog.open;
}

function syncModalOpenClass() {
  document.documentElement.classList.toggle('modal-open', isAnyDialogOpen());
}

function isBackdropClick(event, dialog) {
  return event.target === dialog;
}

/* ==========================================================================
   添加 / 编辑弹窗
   ========================================================================== */

const FIELD_ERROR_NODES = {
  name: dom.errName,
  subject: dom.errSubject,
  classes: dom.errClasses,
  office: dom.errOffice,
  notes: dom.errNotes,
};

const FIELD_INPUTS = {
  name: dom.formName,
  office: dom.formOffice,
  notes: dom.formNotes,
};

function clearFormErrors() {
  for (const node of Object.values(FIELD_ERROR_NODES)) node.textContent = '';
  for (const input of Object.values(FIELD_INPUTS)) input.removeAttribute('aria-invalid');
  dom.formSubjects.classList.remove('is-invalid');
  dom.formClasses.classList.remove('is-invalid');
  dom.formError.hidden = true;
  dom.formErrorText.textContent = '';
}

function clearFieldError(field) {
  const node = FIELD_ERROR_NODES[field];
  if (node) node.textContent = '';
  const input = FIELD_INPUTS[field];
  if (input) input.removeAttribute('aria-invalid');
  if (field === 'subject') dom.formSubjects.classList.remove('is-invalid');
  if (field === 'classes') dom.formClasses.classList.remove('is-invalid');
}

function showFormError(message) {
  dom.formErrorText.textContent = message;
  dom.formError.hidden = false;
}

function showFormErrors(errors) {
  let focused = false;
  const focusTarget = (node) => {
    if (focused || !node) return;
    node.focus();
    focused = true;
  };

  for (const [field, message] of Object.entries(errors)) {
    if (field === 'form' || field === '_form') {
      showFormError(message);
      continue;
    }
    const node = FIELD_ERROR_NODES[field];
    if (!node) {
      showFormError(message);
      continue;
    }
    node.textContent = message;

    if (field === 'name') {
      dom.formName.setAttribute('aria-invalid', 'true');
      focusTarget(dom.formName);
    } else if (field === 'office') {
      dom.formOffice.setAttribute('aria-invalid', 'true');
      focusTarget(dom.formOffice);
    } else if (field === 'notes') {
      dom.formNotes.setAttribute('aria-invalid', 'true');
      focusTarget(dom.formNotes);
    } else if (field === 'subject') {
      dom.formSubjects.classList.add('is-invalid');
      focusTarget(dom.formSubjects.querySelector('input[name="subject"]'));
    } else if (field === 'classes') {
      dom.formClasses.classList.add('is-invalid');
      focusTarget(dom.formClasses.querySelector('input[name="classes"]'));
    }
  }

  if (!focused && !dom.formError.hidden) {
    dom.formError.scrollIntoView({ block: 'nearest' });
  }
}

function updateClassPickedCount() {
  const count = dom.formClasses.querySelectorAll('input[name="classes"]:checked').length;
  dom.classPickedCount.textContent = `已选 ${count} 个`;
}

function updateNotesCount() {
  const length = dom.formNotes.value.length;
  dom.notesCount.textContent = `${length} / ${LIMITS.notes}`;
  dom.notesCount.classList.toggle('is-near', length > LIMITS.notes - 20);
}

function readTeacherForm() {
  const subjectInput = dom.formSubjects.querySelector('input[name="subject"]:checked');
  const classes = [...dom.formClasses.querySelectorAll('input[name="classes"]:checked')].map(
    (input) => Number(input.value),
  );
  return {
    name: dom.formName.value,
    subject: subjectInput ? subjectInput.value : '',
    classes,
    office: dom.formOffice.value,
    notes: dom.formNotes.value,
  };
}

function setSubmitting(value, label = '') {
  state.submitting = value;
  dom.formSubmit.disabled = value;
  dom.formCancel.disabled = value;
  dom.dialogClose.disabled = value;
  dom.submitLabel.textContent =
    label || (state.editingId ? '保存修改' : '保存老师');
}

function openTeacherDialog(teacher = null, { prefill = false } = {}) {
  state.editingId = teacher ? teacher.id : null;
  dom.teacherForm.reset();
  clearFormErrors();
  dom.modalBody.scrollTop = 0;

  if (teacher) {
    dom.dialogTitle.textContent = '编辑老师信息';
    dom.dialogSubtitle.textContent = '修改后会立即同步给所有同学';
    dom.submitLabel.textContent = '保存修改';

    dom.formName.value = teacher.name;
    dom.formOffice.value = teacher.office || '';
    dom.formNotes.value = teacher.notes || '';

    for (const input of dom.formSubjects.querySelectorAll('input[name="subject"]')) {
      input.checked = input.value === teacher.subject;
    }
    const selectedClasses = new Set(teacher.classes);
    for (const input of dom.formClasses.querySelectorAll('input[name="classes"]')) {
      input.checked = selectedClasses.has(Number(input.value));
    }
  } else {
    dom.dialogTitle.textContent = '添加老师';
    dom.dialogSubtitle.textContent = '把你知道的老师信息分享给同学们';
    dom.submitLabel.textContent = '保存老师';

    if (prefill) {
      const { subject, classNo } = state.filters;
      if (subject !== ALL_SUBJECTS) {
        for (const input of dom.formSubjects.querySelectorAll('input[name="subject"]')) {
          input.checked = input.value === subject;
        }
      }
      if (classNo !== 0) {
        for (const input of dom.formClasses.querySelectorAll('input[name="classes"]')) {
          input.checked = Number(input.value) === classNo;
        }
      }
    }
  }

  updateClassPickedCount();
  updateNotesCount();

  if (!dom.teacherDialog.open) dom.teacherDialog.showModal();
  syncModalOpenClass();
  dom.formName.focus();
}

function closeTeacherDialog() {
  if (dom.teacherDialog.open) dom.teacherDialog.close();
  syncModalOpenClass();
}

async function handleTeacherSubmit(event) {
  event.preventDefault();
  if (state.submitting) return;

  clearFormErrors();
  const validation = validateTeacherInput(readTeacherForm());
  if (validation.errors) {
    showFormErrors(validation.errors);
    return;
  }

  const data = validation.value;
  const isEdit = Boolean(state.editingId);
  const editingId = state.editingId;
  setSubmitting(true, isEdit ? '保存中…' : '添加中…');

  try {
    const saved = isEdit
      ? await apiUpdateTeacher(editingId, data)
      : await apiCreateTeacher(data);

    // 让仍在途中的旧刷新请求失效，避免旧数据覆盖刚保存的结果。
    loadSequence += 1;

    if (isEdit) {
      const index = state.teachers.findIndex((teacher) => teacher.id === saved.id);
      if (index >= 0) state.teachers[index] = saved;
      else state.teachers.push(saved);
    } else {
      state.teachers.push(saved);
    }
    sortTeachers(state.teachers);

    state.loaded = true;
    state.initialLoading = false;
    state.error = null;
    state.lastLoadedAt = new Date();

    const visible = matchesTeacher(saved, state.filters);
    state.editingId = null;
    closeTeacherDialog();
    setSubmitting(false);

    if (visible) {
      renderAll();
      toast(isEdit ? `已保存「${saved.name}」的修改` : `已添加「${saved.name}」`, 'success');
    } else {
      applyFilters({ query: '', subject: ALL_SUBJECTS, classNo: 0 });
      toast(
        `${isEdit ? '已保存修改' : '已添加'}「${saved.name}」，已清除筛选方便查看`,
        'success',
      );
    }
  } catch (error) {
    if (error instanceof ApiError && error.fields) {
      showFormErrors(error.fields);
    } else if (isEdit && error.status === 404) {
      showFormError('这位老师已被其他同学删除，无法保存修改。你可以取消后刷新名录。');
      refreshSilently();
    } else {
      showFormError((error && error.message) || '保存失败，请稍后重试');
    }
  } finally {
    if (state.submitting) setSubmitting(false);
  }
}

/* ==========================================================================
   删除弹窗
   ========================================================================== */

function openDeleteDialog(teacher) {
  state.deletingId = teacher.id;
  const detail = [teacher.subject, formatClassRanges(teacher.classes)].filter(Boolean).join(' · ');
  dom.deleteTarget.textContent = `${teacher.name} · ${detail}`;
  dom.deleteConfirm.disabled = false;
  dom.deleteCancel.disabled = false;
  dom.deleteConfirmLabel.textContent = '确认删除';

  if (!dom.deleteDialog.open) dom.deleteDialog.showModal();
  syncModalOpenClass();
  dom.deleteCancel.focus();
}

function closeDeleteDialog() {
  if (dom.deleteDialog.open) dom.deleteDialog.close();
  state.deletingId = null;
  syncModalOpenClass();
}

async function handleDeleteConfirm() {
  if (state.deleting || !state.deletingId) return;

  const id = state.deletingId;
  const teacher = state.teachers.find((item) => item.id === id);
  state.deleting = true;
  dom.deleteConfirm.disabled = true;
  dom.deleteCancel.disabled = true;
  dom.deleteConfirmLabel.textContent = '删除中…';

  try {
    await apiDeleteTeacher(id);

    loadSequence += 1;
    state.teachers = state.teachers.filter((item) => item.id !== id);
    state.lastLoadedAt = new Date();
    closeDeleteDialog();
    renderAll();
    toast(`已删除「${teacher ? teacher.name : '老师'}」`, 'success');
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      loadSequence += 1;
      state.teachers = state.teachers.filter((item) => item.id !== id);
      state.lastLoadedAt = new Date();
      closeDeleteDialog();
      renderAll();
      toast('这位老师已被其他同学删除', 'info');
    } else {
      toast(`删除失败：${(error && error.message) || '请稍后重试'}`, 'error');
      dom.deleteConfirmLabel.textContent = '确认删除';
    }
  } finally {
    state.deleting = false;
    dom.deleteConfirm.disabled = false;
    dom.deleteCancel.disabled = false;
  }
}

/* ==========================================================================
   初始化与事件绑定
   ========================================================================== */

function buildClassGrid() {
  const fragment = document.createDocumentFragment();
  for (const classNo of CLASS_NUMBERS) {
    const button = el('button', 'class-pill');
    button.type = 'button';
    button.dataset.classNo = String(classNo);
    button.setAttribute('aria-pressed', 'false');
    const count = el('span', 'class-pill__count', '0');
    button.append(el('span', 'class-pill__num', `${classNo}班`), count);
    state.classButtons.set(classNo, { button, count });
    fragment.append(button);
  }
  dom.classGrid.replaceChildren(fragment);
}

function buildClassPicker() {
  const fragment = document.createDocumentFragment();
  for (const classNo of CLASS_NUMBERS) {
    const label = el('label', 'pick-class');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'classes';
    input.value = String(classNo);
    label.append(input, el('span', '', `${classNo}班`));
    fragment.append(label);
  }
  dom.formClasses.replaceChildren(fragment);
}

function bindEvents() {
  // 顶部与结果区的“添加老师”
  for (const button of document.querySelectorAll('[data-action="add"]')) {
    button.addEventListener('click', () => openTeacherDialog(null, { prefill: true }));
  }

  // 刷新 / 重试
  dom.refreshBtn.addEventListener('click', handleRefresh);
  dom.retryBtn.addEventListener('click', () => loadTeachers({ initial: true }));

  // 搜索
  dom.searchInput.addEventListener('input', () => {
    applyFilters({ ...state.filters, query: dom.searchInput.value });
  });
  dom.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && dom.searchInput.value) {
      event.preventDefault();
      applyFilters({ ...state.filters, query: '' });
    }
  });
  dom.searchClear.addEventListener('click', () => {
    applyFilters({ ...state.filters, query: '' });
    dom.searchInput.focus();
  });

  // 科目筛选
  dom.subjectTabs.addEventListener('click', (event) => {
    const tab = event.target instanceof Element ? event.target.closest('.subject-tab') : null;
    if (!tab) return;
    applyFilters({ ...state.filters, subject: tab.dataset.subject });
  });

  // 班级筛选
  dom.classAll.addEventListener('click', () => {
    applyFilters({ ...state.filters, classNo: 0 });
  });
  dom.classGrid.addEventListener('click', (event) => {
    const pill = event.target instanceof Element ? event.target.closest('.class-pill') : null;
    if (!pill) return;
    const classNo = Number(pill.dataset.classNo);
    applyFilters({
      ...state.filters,
      classNo: state.filters.classNo === classNo ? 0 : classNo,
    });
  });
  dom.resetFilters.addEventListener('click', () => resetFilters());

  // 空状态按钮
  dom.emptyPrimary.addEventListener('click', () => openTeacherDialog(null, { prefill: true }));
  dom.emptySecondary.addEventListener('click', () => resetFilters({ focusSearch: true }));

  // 卡片上的编辑 / 删除
  dom.teacherGrid.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element ? event.target.closest('button[data-action]') : null;
    if (!button) return;
    const teacher = state.teachers.find((item) => item.id === button.dataset.id);
    if (!teacher) return;
    if (button.dataset.action === 'edit') openTeacherDialog(teacher);
    if (button.dataset.action === 'delete') openDeleteDialog(teacher);
  });

  // 添加 / 编辑弹窗
  dom.teacherForm.addEventListener('submit', handleTeacherSubmit);
  dom.dialogClose.addEventListener('click', () => {
    if (!state.submitting) closeTeacherDialog();
  });
  dom.formCancel.addEventListener('click', () => {
    if (!state.submitting) closeTeacherDialog();
  });
  dom.teacherDialog.addEventListener('cancel', (event) => {
    if (state.submitting) event.preventDefault();
  });
  dom.teacherDialog.addEventListener('close', syncModalOpenClass);
  dom.teacherDialog.addEventListener('click', (event) => {
    if (isBackdropClick(event, dom.teacherDialog) && !state.submitting) closeTeacherDialog();
  });

  // 表单字段即时清除错误
  dom.formName.addEventListener('input', () => clearFieldError('name'));
  dom.formOffice.addEventListener('input', () => clearFieldError('office'));
  dom.formNotes.addEventListener('input', () => {
    clearFieldError('notes');
    updateNotesCount();
  });
  dom.formSubjects.addEventListener('change', () => clearFieldError('subject'));
  dom.formClasses.addEventListener('change', () => {
    clearFieldError('classes');
    updateClassPickedCount();
  });

  // 班级全选 / 清空
  dom.pickAllClasses.addEventListener('click', () => {
    for (const input of dom.formClasses.querySelectorAll('input[name="classes"]')) {
      input.checked = true;
    }
    clearFieldError('classes');
    updateClassPickedCount();
  });
  dom.pickClearClasses.addEventListener('click', () => {
    for (const input of dom.formClasses.querySelectorAll('input[name="classes"]')) {
      input.checked = false;
    }
    updateClassPickedCount();
  });

  // 删除弹窗
  dom.deleteConfirm.addEventListener('click', handleDeleteConfirm);
  dom.deleteCancel.addEventListener('click', () => {
    if (!state.deleting) closeDeleteDialog();
  });
  dom.deleteDialog.addEventListener('cancel', (event) => {
    if (state.deleting) event.preventDefault();
  });
  dom.deleteDialog.addEventListener('close', syncModalOpenClass);
  dom.deleteDialog.addEventListener('click', (event) => {
    if (isBackdropClick(event, dom.deleteDialog) && !state.deleting) closeDeleteDialog();
  });
}

function startAutoRefresh() {
  window.setInterval(() => {
    if (
      document.hidden ||
      state.initialLoading ||
      state.submitting ||
      state.deleting ||
      isAnyDialogOpen()
    ) {
      return;
    }
    refreshSilently();
  }, REFRESH_INTERVAL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (state.initialLoading || state.submitting || state.deleting || isAnyDialogOpen()) return;
    const last = state.lastLoadedAt ? state.lastLoadedAt.getTime() : 0;
    if (Date.now() - last >= AUTO_REFRESH_MIN_GAP_MS) refreshSilently();
  });
}

function init() {
  state.filters = readFiltersFromUrl();
  // 把地址栏规范化：去掉无法识别的参数、裁剪多余空白，保证分享出去的链接干净一致。
  syncFiltersToUrl();
  dom.searchInput.value = state.filters.query;
  dom.footerYear.textContent = String(new Date().getFullYear());

  buildClassGrid();
  buildClassPicker();
  bindEvents();
  updateClassPickedCount();
  updateNotesCount();
  startAutoRefresh();

  loadTeachers({ initial: true });
}

init();
