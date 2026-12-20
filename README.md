# 江都实验初中 · 初二教师名录

一个运行在 **Cloudflare Workers + D1** 上的教师查询网站，用于查找江都实验初中初二年级 **1–24 班**的**语文、数学、英语**老师。所有访问者都可以自由添加、修改、删除老师信息，页面会按科目、班级和关键词实时筛选。

- 前端：原生 HTML / CSS / JavaScript，无框架、无外部 CDN 依赖，手机和电脑都能流畅使用
- 后端：Cloudflare Worker 提供 REST API，并对所有写入做服务端校验
- 数据库：Cloudflare D1（SQLite），老师与任教班级分表存储，支持一位老师任教多个班级
- 部署：静态页面和 API 由同一个 Worker 提供，执行一次 `npm run deploy` 即可上线

> 项目**没有预置任何老师数据**（避免写入不真实的信息）。首次打开时名录为空，由同学们自行添加。

> **新手管理员请先读 [使用教程.md](./使用教程.md)**：里面有从零上线的手把手步骤、管理员日常操作（Cloudflare 控制台、D1 控制台 SQL、备份与恢复、回滚、限制访问）、突发情况速查，以及可直接转发给同学的「学生端使用教程」。

---

## 功能

- **搜索**：按姓名、班级、办公室、备注搜索，支持空格分隔多个关键词（如 `数学 3班`）
- **筛选**：科目（全部 / 语文 / 数学 / 英语）+ 班级（全部 / 1–24 班）任意组合
- **实时计数**：科目按钮和班级按钮上会显示当前条件下的老师人数
- **添加 / 编辑 / 删除**：表单含姓名、科目、任教班级（可多选、全选）、办公室、备注；删除有二次确认
- **输入校验**：前端即时校验 + 后端强制校验（长度、科目范围、班级 1–24、请求格式、请求体大小）
- **协同维护**：每 45 秒自动静默同步其他同学的新增 / 修改，也可以点击右上角刷新按钮；页面重新可见时也会按需同步
- **可分享的筛选链接**：筛选条件会写入地址栏（如 `?subject=数学&class=3`），复制链接即可分享同一筛选结果
- **细节体验**：空状态引导、首次加载失败重试、操作 Toast 提示、加载骨架屏、键盘可操作、适配减少动态效果偏好

---

## 目录结构

```text
teacher-finder/
├── public/                     # 静态前端（由 Workers Assets 直接提供）
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── favicon.svg
│   ├── _headers                # 静态资源安全响应头
│   └── shared/
│       └── validation.js       # 前后端共用的校验与格式化规则
├── src/
│   └── index.js                # Worker 后端：路由、校验、D1 读写
├── migrations/
│   └── 0001_init.sql           # D1 数据库表结构
├── scripts/
│   └── smoke-test.mjs          # API 冒烟测试（增删改查 + 校验分支）
├── wrangler.jsonc              # Wrangler 配置（Assets + D1 绑定）
├── package.json
├── .gitignore
├── README.md                  部署说明（本文件）
└── 使用教程.md                 管理员操作手册 + 学生端使用教程
```

---

## 一、本地运行

### 环境要求

- Node.js **22.19 或更高**（本项目在 Node.js 24.21 下验证；Wrangler 4.176 要求 Node ≥ 22.19）
- npm（随 Node.js 自带）
- 无需安装全局 Wrangler，项目已把它写入 `devDependencies`

### 启动步骤（Windows PowerShell）

```powershell
cd "F:\Claude Code\data\conversations\teacher-finder"
npm install
npm run db:local
npm run dev
```

打开终端里显示的地址（默认 <http://localhost:8787>）即可使用。

- `npm run db:local`：把 `migrations/0001_init.sql` 应用到**本地** D1 数据库，只需执行一次。
- 本地数据保存在项目下的 `.wrangler/state/` 目录中，不会影响线上数据。
- 如需清空本地数据：停止 `npm run dev`，删除 `.wrangler` 文件夹后重新执行 `npm run db:local`。
- 端口被占用时可用 `npx wrangler dev --port 8788`。

### 运行 API 冒烟测试

先在一个终端保持 `npm run dev` 运行，再打开另一个终端：

```powershell
cd "F:\Claude Code\data\conversations\teacher-finder"
npm run test:api
```

测试会完整走一遍「健康检查 → 参数校验 → 新增 → 按条件查询 → 修改 → 删除」，并自动清理测试数据。默认访问 `http://127.0.0.1:8787`，可用环境变量覆盖：

```powershell
$env:BASE_URL = 'http://127.0.0.1:8788'; npm run test:api
```

### 检查构建（不实际上线）

```powershell
npm run check
```

---

## 二、部署到 Cloudflare

免费套餐即可运行。下面命令都在 `teacher-finder` 目录中执行。

### 第 1 步：登录 Cloudflare

```powershell
npx wrangler login
```

会自动打开浏览器，登录你的 Cloudflare 账号并授权。没有账号请先到 <https://dash.cloudflare.com/sign-up> 注册。

### 第 2 步：创建 D1 数据库

```powershell
npx wrangler d1 create jd-teacher-finder-db
```

成功后会输出类似下面的内容：

```toml
[[d1_databases]]
binding = "DB"
database_name = "jd-teacher-finder-db"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

复制其中的 **`database_id`**，打开 `wrangler.jsonc`，把

```jsonc
"database_id": "REPLACE_WITH_YOUR_D1_DATABASE_ID"
```

替换成你的真实 ID（保留双引号）。`binding` 保持 `"DB"` 不变。

### 第 3 步：初始化线上数据库

```powershell
npm run db:remote
```

它会执行 `migrations/0001_init.sql`，在线上创建 `teachers` 和 `teacher_classes` 两张表。出现确认提示时输入 `y` 回车。

### 第 4 步：部署

```powershell
npm run deploy
```

部署成功后终端会显示访问地址，形如：

```text
https://jd-teacher-finder.<你的子域>.workers.dev
```

第一次部署时 Wrangler 可能提示注册 `workers.dev` 子域，按提示确认即可。

### 第 5 步：验证

浏览器打开上面的地址，添加第一位老师即可开始使用。也可以检查健康接口：

```powershell
Invoke-RestMethod "https://jd-teacher-finder.<你的子域>.workers.dev/api/health"
```

返回 `status = ok`、`database = ok` 即表示 Worker 和 D1 都正常。

### 以后更新

- 只改了页面或后端代码：重新执行 `npm run deploy`。
- 改了数据库结构：在 `migrations/` 新增迁移文件（如 `0002_xxx.sql`），然后执行 `npm run db:remote`，再 `npm run deploy`。
- `wrangler.jsonc` 里的 `name` 是 Worker 名称，若修改，`workers.dev` 地址也会随之变化。

### 绑定自己的域名（可选）

1. 把域名接入 Cloudflare（NS 指向 Cloudflare）。
2. 打开 Cloudflare 控制台 → **Workers & Pages** → `jd-teacher-finder` → **Settings** → **Domains & Routes** → **Add** → **Custom domain**。
3. 输入例如 `teacher.example.com`，按提示完成 DNS 绑定后即可通过自定义域名访问。

---

## 三、数据说明

### 数据表

| 表 | 字段 | 说明 |
| --- | --- | --- |
| `teachers` | `id` | 老师 ID（UUID） |
| | `name` | 姓名，1–20 字 |
| | `subject` | 科目，仅允许 `语文` / `数学` / `英语` |
| | `office` | 办公室，选填，最多 30 字 |
| | `notes` | 备注，选填，最多 200 字 |
| | `created_at` / `updated_at` | 创建 / 更新时间（ISO 8601） |
| `teacher_classes` | `teacher_id` + `class_no` | 老师与任教班级（1–24）的关联，联合主键；删除老师时级联删除 |

### 隐私提醒

- 请不要填写老师的**手机号、家庭住址、身份证号**等敏感个人信息；页面上的「办公室」只适合填写办公地点。
- 名录对所有访问者可编辑，请如实、友善地填写，不要恶意修改或删除。

---

## 四、API 文档

所有接口返回 JSON，前缀为 `/api`。成功响应形如 `{ "data": ... }`，失败响应形如：

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "请检查填写的内容",
    "fields": { "name": "请输入老师姓名" }
  }
}
```

### 接口列表

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查，同时检查数据库是否可读 |
| `GET` | `/api/teachers` | 老师列表，支持查询参数组合筛选 |
| `POST` | `/api/teachers` | 新增老师，成功返回 `201` |
| `GET` | `/api/teachers/:id` | 查询单个老师 |
| `PUT` | `/api/teachers/:id` | 修改老师（整体替换姓名、科目、班级、办公室、备注） |
| `DELETE` | `/api/teachers/:id` | 删除老师 |

`GET /api/teachers` 查询参数（均可选）：

| 参数 | 取值 | 说明 |
| --- | --- | --- |
| `class` | `1`–`24` 的整数 | 只看任教该班的老师 |
| `subject` | `语文` / `数学` / `英语` | 按科目筛选 |
| `q` | 最多 50 字 | 在姓名、办公室、备注中模糊搜索 |

### 请求 / 响应示例

新增或修改时，请求头必须包含 `Content-Type: application/json`，请求体：

```json
{
  "name": "张明",
  "subject": "数学",
  "classes": [1, 2, 3],
  "office": "求实楼 302 办公室",
  "notes": "讲课很细致，有耐心。"
}
```

成功响应（新增为 `201`，修改为 `200`）：

```json
{
  "data": {
    "id": "8d0f2c4e-6a1b-4d0e-9a6f-3c2b1a0f9e8d",
    "name": "张明",
    "subject": "数学",
    "classes": [1, 2, 3],
    "office": "求实楼 302 办公室",
    "notes": "讲课很细致，有耐心。",
    "createdAt": "2026-12-20T10:00:00.000Z",
    "updatedAt": "2026-12-20T10:00:00.000Z"
  }
}
```

列表响应：

```json
{
  "data": [
    {
      "id": "8d0f2c4e-6a1b-4d0e-9a6f-3c2b1a0f9e8d",
      "name": "张明",
      "subject": "数学",
      "classes": [1, 2, 3],
      "office": "求实楼 302 办公室",
      "notes": "讲课很细致，有耐心。",
      "createdAt": "2026-12-20T10:00:00.000Z",
      "updatedAt": "2026-12-20T10:00:00.000Z"
    }
  ],
  "meta": { "total": 1 }
}
```

常见状态码：

| 状态码 | 场景 |
| --- | --- |
| `400` | JSON 格式错误、请求体为空、地址格式错误 |
| `404` | 老师不存在（可能已被其他同学删除）或接口不存在 |
| `405` | 请求方法不支持（响应头带 `Allow`） |
| `413` | 请求体超过 16 KB |
| `415` | `Content-Type` 不是 `application/json` |
| `422` | 字段校验失败，`error.fields` 给出逐字段的中文提示 |
| `500` | 服务器内部错误；若未执行数据库迁移会返回 `DATABASE_NOT_INITIALIZED` |

---

## 五、备份与恢复

- **导出 SQL 备份**（项目根目录生成 `backup.sql`，已被 `.gitignore` 忽略）：

  ```powershell
  npm run db:backup
  ```

  等价于 `npx wrangler d1 export jd-teacher-finder-db --remote --output=backup.sql`。导入前请先确认目标库状态，避免重复建表冲突。

- **Cloudflare 控制台**：进入 **Storage & Databases → D1** → `jd-teacher-finder-db`，在控制台里可以查看数据、使用 Time Travel 恢复到之前的时间点（可恢复范围以控制台显示为准）。误删时优先使用这里恢复。

---

## 六、安全与开放编辑说明

本项目按需求实现了「学生可以自由添加、修改、删除」，因此：

- **没有登录和权限控制**。任何拿到网址的人都可以新增、修改或删除任何老师的信息。请只把链接分享给本校同学，不要公开传播。
- 已做的基础防护：SQL 全部使用参数化查询；前端只用 `textContent` 渲染用户内容，避免 XSS；后端强制执行字段校验、限制请求体大小、校验 `Content-Type`；班级关联更新和删除使用 D1 `batch` 原子执行；接口返回 `Cache-Control: no-store`。
- 这些措施**不能阻止恶意访客删改数据**。如果需要限制访问，可以在 Cloudflare 控制台为站点启用 **Cloudflare Access**（例如只允许指定邮箱验证码登录），或在 **Security → WAF** 中配置速率限制；若需要「只有录入者能改自己的条目」之类的权限系统，则需要额外开发。

---

## 七、常见问题

**1. 部署时报错提示 `database_id` 无效或找不到数据库**

确认已执行 `npx wrangler d1 create jd-teacher-finder-db`，并把输出的 `database_id` 正确填进 `wrangler.jsonc`。

**2. 页面能打开，但提示「数据库尚未初始化」或加载失败**

线上需要执行 `npm run db:remote`；本地需要执行 `npm run db:local`。同时确认执行迁移和部署使用的是同一个 Cloudflare 账号。

**3. 本地 `npm install` 很慢或卡住**

国内网络访问 npm 官方源可能较慢。可以改用镜像源后重试：

```powershell
npm install --registry=https://registry.npmmirror.com
```

**4. 为什么别人刚添加的老师我这边没立刻出现？**

页面每 45 秒会自动同步一次，也可以点击右上角的刷新按钮立即获取最新数据。如果其他同学已删除该老师，你再编辑或删除时会提示并自动同步。

**5. 免费额度够用吗？**

对一个年级的教师名录来说通常绰绰有余。Workers 与 D1 的免费额度会调整，具体以 Cloudflare 官网当前的定价与限额页面为准。

**6. 页面样式或脚本不更新？**

浏览器可能缓存了旧文件，按 `Ctrl + F5` 强制刷新；或重新执行 `npm run deploy` 确认已发布最新版本。
