-- 江都实验初中初二教师名录：初始数据结构
-- 在 Cloudflare D1 上执行：npm run db:remote（本地开发用 npm run db:local）

CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 20),
  subject TEXT NOT NULL CHECK (subject IN ('语文', '数学', '英语')),
  office TEXT NOT NULL DEFAULT '' CHECK (length(office) <= 30),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 200),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 一位老师可以任教多个班级，因此单独建表保存。
CREATE TABLE IF NOT EXISTS teacher_classes (
  teacher_id TEXT NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  class_no INTEGER NOT NULL CHECK (class_no BETWEEN 1 AND 24),
  PRIMARY KEY (teacher_id, class_no)
);

CREATE INDEX IF NOT EXISTS idx_teachers_subject ON teachers(subject);
CREATE INDEX IF NOT EXISTS idx_teacher_classes_class ON teacher_classes(class_no);
