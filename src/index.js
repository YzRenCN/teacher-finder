/**
 * 江都实验初中 · 初二教师名录 —— Cloudflare Worker 后端
 *
 * 接口一览：
 *   GET    /api/health
 *   GET    /api/teachers?class=1..24&subject=语文|数学|英语&q=关键词
 *   POST   /api/teachers
 *   GET    /api/teachers/:id
 *   PUT    /api/teachers/:id
 *   DELETE /api/teachers/:id
 *
 * 数据存储：Cloudflare D1（绑定名 DB）
 */

import {
  SUBJECTS,
  MIN_CLASS,
  MAX_CLASS,
  validateTeacherInput,
} from '../public/shared/validation.js';

const MAX_BODY_BYTES = 16 * 1024;
const MAX_QUERY_LENGTH = 50;

const SUBJECT_ORDER_SQL =
  "CASE t.subject WHEN '语文' THEN 1 WHEN '数学' THEN 2 WHEN '英语' THEN 3 ELSE 4 END";

/* ------------------------------- 响应工具 ------------------------------- */

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function fail(status, code, message, { fields, headers } = {}) {
  const error = { code, message };
  if (fields) error.fields = fields;
  return json({ error }, status, headers);
}

function methodNotAllowed(allow) {
  return fail(405, 'METHOD_NOT_ALLOWED', '不支持该请求方法', { headers: { Allow: allow } });
}

function validationFailed(fields) {
  return fail(422, 'VALIDATION_ERROR', '请检查填写的内容', { fields });
}

function teacherNotFound() {
  return fail(404, 'TEACHER_NOT_FOUND', '未找到这位老师，可能已被其他同学删除');
}

/* ------------------------------- 数据读取 ------------------------------- */

function toTeacher(row, classes) {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    classes,
    office: row.office,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function parseListQuery(searchParams) {
  const errors = {};
  const filters = { subject: null, classNo: null, q: '' };

  const rawSubject = searchParams.get('subject');
  if (rawSubject !== null && rawSubject.trim() !== '') {
    const subject = rawSubject.trim();
    if (!SUBJECTS.includes(subject)) errors.subject = '科目参数只能是：语文、数学、英语';
    else filters.subject = subject;
  }

  const rawClass = searchParams.get('class');
  if (rawClass !== null && rawClass.trim() !== '') {
    const classNo = Number(rawClass);
    if (!Number.isInteger(classNo) || classNo < MIN_CLASS || classNo > MAX_CLASS) {
      errors.class = `班级参数必须是 ${MIN_CLASS}–${MAX_CLASS} 的整数`;
    } else {
      filters.classNo = classNo;
    }
  }

  const rawQuery = searchParams.get('q');
  if (rawQuery !== null) {
    const q = rawQuery.trim();
    if (q.length > MAX_QUERY_LENGTH) errors.q = `搜索关键词不能超过 ${MAX_QUERY_LENGTH} 个字`;
    else filters.q = q;
  }

  if (Object.keys(errors).length > 0) return { errors };
  return { filters };
}

async function listTeachers(env, { subject = null, classNo = null, q = '' } = {}) {
  const where = [];
  const params = [];

  if (subject) {
    where.push('t.subject = ?');
    params.push(subject);
  }
  if (classNo !== null) {
    where.push(
      'EXISTS (SELECT 1 FROM teacher_classes tc WHERE tc.teacher_id = t.id AND tc.class_no = ?)',
    );
    params.push(classNo);
  }
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(
      "(t.name LIKE ? ESCAPE '\\' OR t.office LIKE ? ESCAPE '\\' OR t.notes LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like);
  }

  const teacherSql = `
    SELECT t.id, t.name, t.subject, t.office, t.notes, t.created_at, t.updated_at
    FROM teachers t
    ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY ${SUBJECT_ORDER_SQL}, t.name COLLATE NOCASE, t.created_at, t.id
  `;

  const [teacherResult, classResult] = await env.DB.batch([
    env.DB.prepare(teacherSql).bind(...params),
    env.DB.prepare('SELECT teacher_id, class_no FROM teacher_classes ORDER BY class_no'),
  ]);

  const classMap = new Map();
  for (const row of classResult.results || []) {
    if (!classMap.has(row.teacher_id)) classMap.set(row.teacher_id, []);
    classMap.get(row.teacher_id).push(row.class_no);
  }

  return (teacherResult.results || []).map((row) =>
    toTeacher(row, classMap.get(row.id) || []),
  );
}

async function getTeacher(env, id) {
  const [teacherResult, classResult] = await env.DB.batch([
    env.DB.prepare(
      'SELECT t.id, t.name, t.subject, t.office, t.notes, t.created_at, t.updated_at FROM teachers t WHERE t.id = ?',
    ).bind(id),
    env.DB.prepare(
      'SELECT class_no FROM teacher_classes WHERE teacher_id = ? ORDER BY class_no',
    ).bind(id),
  ]);

  const row = teacherResult.results?.[0];
  if (!row) return null;
  return toTeacher(row, (classResult.results || []).map((item) => item.class_no));
}

/* ------------------------------- 数据写入 ------------------------------- */

async function createTeacher(env, value) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const statements = [
    env.DB.prepare(
      'INSERT INTO teachers (id, name, subject, office, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(id, value.name, value.subject, value.office, value.notes, now, now),
    ...value.classes.map((classNo) =>
      env.DB.prepare('INSERT INTO teacher_classes (teacher_id, class_no) VALUES (?, ?)').bind(
        id,
        classNo,
      ),
    ),
  ];

  await env.DB.batch(statements);

  return {
    id,
    name: value.name,
    subject: value.subject,
    classes: value.classes,
    office: value.office,
    notes: value.notes,
    createdAt: now,
    updatedAt: now,
  };
}

async function updateTeacher(env, id, value) {
  const existing = await env.DB.prepare('SELECT created_at FROM teachers WHERE id = ?')
    .bind(id)
    .first();
  if (!existing) return null;

  const now = new Date().toISOString();

  // batch 在同一事务中执行：更新老师、重建班级关联。
  const statements = [
    env.DB.prepare(
      'UPDATE teachers SET name = ?, subject = ?, office = ?, notes = ?, updated_at = ? WHERE id = ?',
    ).bind(value.name, value.subject, value.office, value.notes, now, id),
    env.DB.prepare('DELETE FROM teacher_classes WHERE teacher_id = ?').bind(id),
    ...value.classes.map((classNo) =>
      env.DB.prepare('INSERT INTO teacher_classes (teacher_id, class_no) VALUES (?, ?)').bind(
        id,
        classNo,
      ),
    ),
  ];

  await env.DB.batch(statements);

  return {
    id,
    name: value.name,
    subject: value.subject,
    classes: value.classes,
    office: value.office,
    notes: value.notes,
    createdAt: existing.created_at,
    updatedAt: now,
  };
}

async function deleteTeacher(env, id) {
  const [, teacherResult] = await env.DB.batch([
    env.DB.prepare('DELETE FROM teacher_classes WHERE teacher_id = ?').bind(id),
    env.DB.prepare('DELETE FROM teachers WHERE id = ?').bind(id),
  ]);
  return Number(teacherResult.meta?.changes ?? 0) > 0;
}

/* ------------------------------- 请求解析 ------------------------------- */

async function readJsonBody(request) {
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return {
      response: fail(415, 'UNSUPPORTED_MEDIA_TYPE', '请求头 Content-Type 必须是 application/json'),
    };
  }

  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return { response: fail(413, 'PAYLOAD_TOO_LARGE', '请求内容过大') };
  }

  let raw;
  try {
    raw = await request.text();
  } catch {
    return { response: fail(400, 'BAD_REQUEST', '无法读取请求内容') };
  }

  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return { response: fail(413, 'PAYLOAD_TOO_LARGE', '请求内容过大') };
  }
  if (!raw.trim()) {
    return { response: fail(400, 'INVALID_JSON', '请求内容不能为空') };
  }

  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { response: fail(400, 'INVALID_JSON', '请求内容不是有效的 JSON') };
  }
}

/* --------------------------------- 路由 --------------------------------- */

async function route(request, env, url) {
  const method = request.method.toUpperCase();

  let segments;
  try {
    segments = url.pathname
      .split('/')
      .filter(Boolean)
      .map((part) => decodeURIComponent(part));
  } catch {
    return fail(400, 'BAD_REQUEST', '请求地址格式不正确');
  }

  // GET /api/health
  if (segments.length === 2 && segments[1] === 'health') {
    if (method !== 'GET') return methodNotAllowed('GET');
    const row = await env.DB.prepare('SELECT COUNT(*) AS count FROM teachers').first();
    return json({
      data: {
        status: 'ok',
        database: 'ok',
        teachers: Number(row?.count ?? 0),
        time: new Date().toISOString(),
      },
    });
  }

  // /api/teachers
  if (segments.length === 2 && segments[1] === 'teachers') {
    if (method === 'GET') {
      const parsed = parseListQuery(url.searchParams);
      if (parsed.errors) return validationFailed(parsed.errors);
      const teachers = await listTeachers(env, parsed.filters);
      return json({ data: teachers, meta: { total: teachers.length } });
    }

    if (method === 'POST') {
      const parsedBody = await readJsonBody(request);
      if (parsedBody.response) return parsedBody.response;

      const result = validateTeacherInput(parsedBody.body);
      if (result.errors) return validationFailed(result.errors);

      const teacher = await createTeacher(env, result.value);
      return json({ data: teacher }, 201);
    }

    return methodNotAllowed('GET, POST');
  }

  // /api/teachers/:id
  if (segments.length === 3 && segments[1] === 'teachers') {
    const id = segments[2];
    if (!id || id.length > 64) return teacherNotFound();

    if (method === 'GET') {
      const teacher = await getTeacher(env, id);
      if (!teacher) return teacherNotFound();
      return json({ data: teacher });
    }

    if (method === 'PUT') {
      const parsedBody = await readJsonBody(request);
      if (parsedBody.response) return parsedBody.response;

      const result = validateTeacherInput(parsedBody.body);
      if (result.errors) return validationFailed(result.errors);

      const teacher = await updateTeacher(env, id, result.value);
      if (!teacher) return teacherNotFound();
      return json({ data: teacher });
    }

    if (method === 'DELETE') {
      const deleted = await deleteTeacher(env, id);
      if (!deleted) return teacherNotFound();
      return json({ data: { id } });
    }

    return methodNotAllowed('GET, PUT, DELETE');
  }

  return fail(404, 'NOT_FOUND', '接口不存在');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 非 /api/ 请求通常已由静态资源层直接处理，这里作为兜底。
    if (!url.pathname.startsWith('/api/')) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Not Found', { status: 404 });
    }

    if (!env.DB) {
      return fail(500, 'DB_NOT_CONFIGURED', '服务端未配置 D1 数据库（缺少 DB 绑定）');
    }

    try {
      return await route(request, env, url);
    } catch (error) {
      console.error('API error:', error);
      if (/no such table/i.test(String(error?.message || ''))) {
        return fail(
          500,
          'DATABASE_NOT_INITIALIZED',
          '数据库尚未初始化，请先执行 D1 数据库迁移',
        );
      }
      return fail(500, 'INTERNAL_ERROR', '服务器暂时出了点问题，请稍后重试');
    }
  },
};
