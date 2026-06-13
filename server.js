const express = require('express');
const bodyParser = require('body-parser');
const jwt = require('jsonwebtoken');
const { initDB, getDB, saveDB } = require('./db');

const app = express();
const SECRET = 'volunteer-secret-key-2025';

app.use(bodyParser.json());
app.use(express.static('public'));

function query(sql, params = []) {
  const db = getDB();
  const stmt = db.prepare(sql);
  if (params.length > 0) stmt.bind(params);
  const results = [];
  while (stmt.step()) { results.push(stmt.getAsObject()); }
  stmt.free();
  return results;
}

function run(sql, params = []) {
  getDB().run(sql, params);
  saveDB();
}

function get(sql, params = []) {
  const results = query(sql, params);
  return results.length > 0 ? results[0] : null;
}

function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: '未登录' });
  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Token无效' });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '需要管理员权限' });
  next();
}

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const user = get('SELECT * FROM users WHERE username = ? AND password = ?', [username, password]);
  if (!user) return res.status(401).json({ error: '用户名或密码错误' });
  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role, volunteer_id: user.volunteer_id },
    SECRET, { expiresIn: '8h' }
  );
  res.json({ token, role: user.role });
});

app.get('/api/me', auth, (req, res) => {
  res.json(get('SELECT id, username, role, volunteer_id FROM users WHERE id = ?', [req.user.id]));
});

app.get('/api/volunteers', auth, adminOnly, (req, res) => {
  res.json(query('SELECT * FROM volunteers ORDER BY id DESC'));
});

app.post('/api/volunteers', auth, adminOnly, (req, res) => {
  const { name, age, gender, phone, email, address, skills, available_time, emergency_contact, summary } = req.body;
  if (!name) return res.status(400).json({ error: '姓名不能为空' });
  run('INSERT INTO volunteers (name, age, gender, phone, email, address, skills, available_time, emergency_contact, summary) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [name, age||null, gender||null, phone||null, email||null, address||null, skills||null, available_time||null, emergency_contact||null, summary||'']);
  const vol = get('SELECT last_insert_rowid() as id');
  run('INSERT OR IGNORE INTO users (username, password, role, volunteer_id) VALUES (?,?,?,?)', [name, '123456', 'member', vol.id]);
  res.json({ id: vol.id, message: '添加成功，默认密码 123456' });
});

app.put('/api/volunteers/:id', auth, (req, res) => {
  const existing = get('SELECT * FROM volunteers WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: '不存在' });
  if (req.user.role !== 'admin' && req.user.volunteer_id != req.params.id) return res.status(403).json({ error: '无权修改' });
  const d = req.body;
  run('UPDATE volunteers SET name=?,age=?,gender=?,phone=?,email=?,address=?,skills=?,available_time=?,emergency_contact=?,summary=? WHERE id=?',
    [d.name||existing.name, d.age!==undefined?d.age:existing.age, d.gender!==undefined?d.gender:existing.gender,
     d.phone!==undefined?d.phone:existing.phone, d.email!==undefined?d.email:existing.email,
     d.address!==undefined?d.address:existing.address, d.skills!==undefined?d.skills:existing.skills,
     d.available_time!==undefined?d.available_time:existing.available_time,
     d.emergency_contact!==undefined?d.emergency_contact:existing.emergency_contact,
     d.summary!==undefined?d.summary:existing.summary, req.params.id]);
  if (d.name && d.name !== existing.name) run('UPDATE users SET username = ? WHERE volunteer_id = ? AND role = ?', [d.name, req.params.id, 'member']);
  res.json({ message: '更新成功' });
});

app.delete('/api/volunteers/:id', auth, adminOnly, (req, res) => {
  run('DELETE FROM users WHERE volunteer_id = ? AND role = ?', [req.params.id, 'member']);
  run('DELETE FROM registrations WHERE volunteer_id = ?', [req.params.id]);
  run('DELETE FROM volunteers WHERE id = ?', [req.params.id]);
  res.json({ message: '删除成功' });
});

app.get('/api/activities', auth, (req, res) => {
  res.json(query('SELECT * FROM activities ORDER BY activity_date DESC'));
});

app.post('/api/activities', auth, adminOnly, (req, res) => {
  const { title, description, activity_date, activity_time, location, max_participants } = req.body;
  if (!title || !activity_date) return res.status(400).json({ error: '标题和日期不能为空' });
  run('INSERT INTO activities (title, description, activity_date, activity_time, location, max_participants) VALUES (?,?,?,?,?,?)',
    [title, description, activity_date, activity_time, location, max_participants||0]);
  const act = get('SELECT last_insert_rowid() as id');
  res.json({ id: act.id, message: '创建成功' });
});

app.put('/api/activities/:id', auth, adminOnly, (req, res) => {
  const existing = get('SELECT * FROM activities WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: '不存在' });
  const d = req.body;
  run('UPDATE activities SET title=?,description=?,activity_date=?,activity_time=?,location=?,max_participants=? WHERE id=?',
    [d.title||existing.title, d.description!==undefined?d.description:existing.description,
     d.activity_date||existing.activity_date, d.activity_time!==undefined?d.activity_time:existing.activity_time,
     d.location!==undefined?d.location:existing.location,
     d.max_participants!==undefined?d.max_participants:existing.max_participants, req.params.id]);
  res.json({ message: '更新成功' });
});

app.delete('/api/activities/:id', auth, adminOnly, (req, res) => {
  run('DELETE FROM registrations WHERE activity_id = ?', [req.params.id]);
  run('DELETE FROM activities WHERE id = ?', [req.params.id]);
  res.json({ message: '删除成功' });
});

app.get('/api/activities/:id/registrations', auth, adminOnly, (req, res) => {
  res.json(query("SELECT r.id, v.name, v.phone, r.registered_at FROM registrations r JOIN volunteers v ON r.volunteer_id = v.id WHERE r.activity_id = ? AND r.status = 'registered'", [req.params.id]));
});

app.post('/api/activities/:id/register', auth, (req, res) => {
  if (req.user.role !== 'member') return res.status(403).json({ error: '仅成员可报名' });
  const vid = req.user.volunteer_id;
  const aid = req.params.id;
  const exist = get('SELECT * FROM registrations WHERE volunteer_id = ? AND activity_id = ?', [vid, aid]);
  if (exist) {
    if (exist.status === 'registered') return res.status(400).json({ error: '已报名' });
    run("UPDATE registrations SET status = 'registered', registered_at = datetime('now','localtime') WHERE id = ?", [exist.id]);
    return res.json({ message: '报名成功' });
  }
  const act = get('SELECT max_participants FROM activities WHERE id = ?', [aid]);
  if (!act) return res.status(404).json({ error: '活动不存在' });
  if (act.max_participants > 0) {
    const cnt = get("SELECT COUNT(*) as cnt FROM registrations WHERE activity_id = ? AND status = 'registered'", [aid]);
    if (cnt && cnt.cnt >= act.max_participants) return res.status(400).json({ error: '名额已满' });
  }
  run('INSERT INTO registrations (volunteer_id, activity_id) VALUES (?,?)', [vid, aid]);
  res.json({ message: '报名成功' });
});

app.delete('/api/activities/:id/register', auth, (req, res) => {
  const reg = get('SELECT * FROM registrations WHERE volunteer_id = ? AND activity_id = ? AND status = ?', [req.user.volunteer_id, req.params.id, 'registered']);
  if (!reg) return res.status(400).json({ error: '未报名' });
  run('UPDATE registrations SET status = ? WHERE id = ?', ['cancelled', reg.id]);
  res.json({ message: '已取消' });
});

app.get('/api/my-registrations', auth, (req, res) => {
  res.json(query("SELECT a.title, a.activity_date, a.location, r.status, r.registered_at FROM registrations r JOIN activities a ON r.activity_id = a.id WHERE r.volunteer_id = ? ORDER BY a.activity_date DESC", [req.user.volunteer_id]));
});

const PORT = 3000;
initDB().then(() => {
  app.listen(PORT, () => {
    console.log('========================================');
    console.log('  志愿者服务平台已启动');
    console.log('  管理端: http://localhost:' + PORT + '/admin.html');
    console.log('  成员端: http://localhost:' + PORT + '/member.html');
    console.log('========================================');
  });
});