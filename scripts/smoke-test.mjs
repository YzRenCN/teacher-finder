/**
 * API 冒烟测试（新增 → 查询 → 修改 → 删除，并覆盖主要校验分支）。
 *
 * 用法：
 *   1. 另开一个终端运行 `npm run dev`
 *   2. 运行 `npm run test:api`
 *
 * 可用 BASE_URL 环境变量指向其他地址；测试数据会自动清理。
 */

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');

let passed = 0;

function assert(condition, message, detail = '') {
  if (!condition) {
    throw new Error(`${message}${detail ? `\n      详情：${detail}` : ''}`);
  }
  passed += 1;
  console.log(`  ✓ ${message}`);
}

async function call(path, { method = 'GET', json, rawBody, headers = {} } = {}) {
  const finalHeaders = { Accept: 'application/json', ...headers };
  let body;
  if (json !== undefined) {
    finalHeaders['Content-Type'] = finalHeaders['Content-Type'] || 'application/json';
    body = JSON.stringify(json);
  } else if (rawBody !== undefined) {
    body = rawBody;
  }
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, { method, headers: finalHeaders, body });
  } catch (error) {
    throw new Error(`无法连接 ${BASE_URL}，请确认已运行 npm run dev。原始错误：${error.message}`);
  }
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { status: response.status, payload, headers: response.headers };
}

const enc = encodeURIComponent;
let teacherId = null;

async function cleanup() {
  if (!teacherId) return;
  try {
    await call(`/api/teachers/${enc(teacherId)}`, { method: 'DELETE' });
  } catch {
    // 清理失败不影响测试结果
  }
}

try {
  console.log(`\nAPI 冒烟测试：${BASE_URL}\n`);

  console.log('基础可用性');
  {
    const health = await call('/api/health');
    assert(health.status === 200, 'GET /api/health 返回 200');
    assert(health.payload?.data?.status === 'ok', '健康检查显示数据库正常');

    const list = await call('/api/teachers');
    assert(list.status === 200 && Array.isArray(list.payload?.data), 'GET /api/teachers 返回数组');
  }

  console.log('\n参数校验');
  {
    const invalid = await call('/api/teachers', {
      method: 'POST',
      json: { name: '   ', subject: '物理', classes: [], office: 123 },
    });
    assert(invalid.status === 422, '缺少必填项时返回 422');
    assert(Boolean(invalid.payload?.error?.fields?.name), '提示缺少姓名');
    assert(Boolean(invalid.payload?.error?.fields?.subject), '拒绝非语文/数学/英语科目');
    assert(Boolean(invalid.payload?.error?.fields?.classes), '提示至少选择一个班级');
    assert(Boolean(invalid.payload?.error?.fields?.office), '拒绝非字符串办公室');

    const outOfRange = await call('/api/teachers', {
      method: 'POST',
      json: { name: '测试', subject: '语文', classes: [0, 25] },
    });
    assert(outOfRange.status === 422, '拒绝 1–24 之外的班级');
    assert(Boolean(outOfRange.payload?.error?.fields?.classes), '给出班级范围错误提示');

    const tooLong = await call('/api/teachers', {
      method: 'POST',
      json: { name: '一'.repeat(21), subject: '英语', classes: [1], notes: '二'.repeat(201) },
    });
    assert(tooLong.status === 422, '拒绝超长姓名和备注');
    assert(Boolean(tooLong.payload?.error?.fields?.name), '提示姓名超长');
    assert(Boolean(tooLong.payload?.error?.fields?.notes), '提示备注超长');

    const noType = await call('/api/teachers', {
      method: 'POST',
      rawBody: '{"name":"测试"}',
    });
    assert(noType.status === 415, '缺少 application/json 请求头时返回 415');

    const badJson = await call('/api/teachers', {
      method: 'POST',
      rawBody: '{bad json',
      headers: { 'Content-Type': 'application/json' },
    });
    assert(badJson.status === 400 && badJson.payload?.error?.code === 'INVALID_JSON', '非法 JSON 返回 400');

    const arrayBody = await call('/api/teachers', { method: 'POST', json: [] });
    assert(Boolean(arrayBody.payload?.error?.fields?.form), '拒绝非对象请求体');
  }

  console.log('\n新增老师');
  {
    const created = await call('/api/teachers', {
      method: 'POST',
      json: {
        name: '  冒烟测试老师  ',
        subject: '数学',
        classes: [24, 3, 1, 3],
        office: '  测试楼   101  ',
        notes: ' 第一行\r\n第二行 ',
      },
    });
    assert(created.status === 201, 'POST /api/teachers 返回 201');
    const data = created.payload?.data;
    assert(typeof data?.id === 'string' && data.id.length > 0, '返回新老师 id');
    assert(data?.name === '冒烟测试老师', '姓名去除首尾空格');
    assert(data?.office === '测试楼 101', '办公室合并多余空格');
    assert(data?.notes === '第一行\n第二行', '备注统一换行并去除首尾空白');
    assert(
      JSON.stringify(data?.classes) === JSON.stringify([1, 3, 24]),
      '班级去重并升序保存',
      JSON.stringify(data?.classes),
    );
    assert(Boolean(data?.createdAt) && Boolean(data?.updatedAt), '返回创建/更新时间');
    teacherId = data?.id;
  }

  console.log('\n查询与筛选');
  {
    const byClass = await call(
      `/api/teachers?class=3&subject=${enc('数学')}&q=${enc('冒烟测试')}`,
    );
    assert(byClass.status === 200, '组合条件查询返回 200');
    assert(byClass.payload.data.some((item) => item.id === teacherId), '能按班级 + 科目 + 关键词找到老师');

    const otherClass = await call(`/api/teachers?class=2&q=${enc('冒烟测试')}`);
    assert(!otherClass.payload.data.some((item) => item.id === teacherId), '未任教班级不会出现在结果中');

    const otherSubject = await call(
      `/api/teachers?subject=${enc('语文')}&class=3&q=${enc('冒烟测试')}`,
    );
    assert(!otherSubject.payload.data.some((item) => item.id === teacherId), '科目不匹配时不会出现');

    const wildcard = await call('/api/teachers?q=%25');
    assert(wildcard.status === 200 && !wildcard.payload.data.some((item) => item.id === teacherId), 'LIKE 通配符被正确转义');

    const byOffice = await call(`/api/teachers?q=${enc('测试楼')}`);
    assert(byOffice.payload.data.some((item) => item.id === teacherId), '可按办公室关键词搜索');

    const single = await call(`/api/teachers/${enc(teacherId)}`);
    assert(single.status === 200 && single.payload?.data?.id === teacherId, 'GET /api/teachers/:id 返回单个老师');

    const badClass = await call('/api/teachers?class=25');
    assert(badClass.status === 422 && Boolean(badClass.payload?.error?.fields?.class), '非法班级查询参数返回 422');

    const badSubject = await call(`/api/teachers?subject=${enc('物理')}`);
    assert(badSubject.status === 422 && Boolean(badSubject.payload?.error?.fields?.subject), '非法科目查询参数返回 422');
  }

  console.log('\n修改老师');
  {
    const before = await call(`/api/teachers/${enc(teacherId)}`);
    const createdAt = before.payload.data.createdAt;

    const updated = await call(`/api/teachers/${enc(teacherId)}`, {
      method: 'PUT',
      json: {
        name: '冒烟测试老师（改）',
        subject: '英语',
        classes: [24, 2, 2],
        office: '',
        notes: '已修改',
      },
    });
    assert(updated.status === 200, 'PUT /api/teachers/:id 返回 200');
    const data = updated.payload?.data;
    assert(data?.name === '冒烟测试老师（改）' && data?.subject === '英语', '姓名与科目已更新');
    assert(JSON.stringify(data?.classes) === JSON.stringify([2, 24]), '班级关联已重建');
    assert(data?.office === '' && data?.notes === '已修改', '办公室清空、备注更新');
    assert(data?.createdAt === createdAt, '保留原创建时间');

    const oldClass = await call(`/api/teachers?class=3&subject=${enc('数学')}&q=${enc('冒烟测试')}`);
    assert(!oldClass.payload.data.some((item) => item.id === teacherId), '修改后不再命中旧的班级/科目');

    const newClass = await call(`/api/teachers?class=24&subject=${enc('英语')}&q=${enc('冒烟测试')}`);
    assert(newClass.payload.data.some((item) => item.id === teacherId), '修改后命中新的班级/科目');

    const missing = await call('/api/teachers/not-exist-id', {
      method: 'PUT',
      json: { name: '不存在', subject: '语文', classes: [1] },
    });
    assert(missing.status === 404, '修改不存在的老师返回 404');
  }

  console.log('\n请求方法与路由');
  {
    const patch = await call(`/api/teachers/${enc(teacherId)}`, { method: 'PATCH', json: {} });
    assert(patch.status === 405, '不支持的方法返回 405');
    assert((patch.headers.get('allow') || '').includes('DELETE'), '405 响应带 Allow 头');

    const unknown = await call('/api/does-not-exist');
    assert(unknown.status === 404, '未知接口返回 404');
  }

  console.log('\n删除老师');
  {
    const removed = await call(`/api/teachers/${enc(teacherId)}`, { method: 'DELETE' });
    assert(removed.status === 200 && removed.payload?.data?.id === teacherId, 'DELETE /api/teachers/:id 返回 200');
    teacherId = null;

    const again = await call(`/api/teachers/${enc(removed.payload.data.id)}`, { method: 'DELETE' });
    assert(again.status === 404, '重复删除返回 404');

    const gone = await call(`/api/teachers/${enc(removed.payload.data.id)}`);
    assert(gone.status === 404, '删除后无法再查到该老师');

    const list = await call('/api/teachers');
    assert(!list.payload.data.some((item) => item.id === removed.payload.data.id), '删除后不出现在列表中');
  }

  console.log(`\n全部通过：${passed} 项检查 ✅\n`);
} catch (error) {
  console.error(`\n测试失败：${error.message}\n`);
  process.exitCode = 1;
} finally {
  await cleanup();
}
