const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 80;

// Folder data persisten (arahkan Volume Docker/Easypanel ke /app/data)
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'art_db.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Helper tanggal hari ini (WIB / Asia/Jakarta -> YYYY-MM-DD)
function getTodayWIB() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

function getNowTimeWIB() {
  return new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
}

// Normalisasi nomor HP (contoh: +62 812-3456 -> 08123456)
function normalizePhone(phone) {
  let clean = String(phone || '').replace(/\D/g, '');
  if (clean.startsWith('62')) {
    clean = '0' + clean.slice(2);
  }
  return clean;
}

// Daftar nomor default (selalu dipastikan ada di database)
const DEFAULT_USERS = [
  { phone: '087822201153', name: 'Mastor', role: 'admin' },
  { phone: '085624743291', name: 'Risma', role: 'admin' },
  { phone: '085722932678', name: 'Mamah', role: 'admin' },
  { phone: '089658446413', name: 'Onti Ririn', role: 'onti' }
];

// Data awal (default) saat aplikasi pertama kali dijalankan
function createDefaultDB() {
  return {
    users: DEFAULT_USERS.map(u => ({ ...u })),
    categories: [
      {
        id: 'harian',
        name: 'Pekerjaan Harian',
        type: 'harian',
        tasks: [
          { id: 'h1', text: 'Ambil pakaian basah di kamar mandi untuk dijemur', done: false, note: '' },
          { id: 'h2', text: 'Jemur pakaian', done: false, note: '' },
          { id: 'h3', text: 'Setrika baju', done: false, note: '' },
          { id: 'h4', text: 'Sapu dan pel lantai (1 lantai)', done: false, note: '' },
          { id: 'h5', text: 'Sapu halaman & siram tanaman', done: false, note: '' },
          { id: 'h6', text: 'Memasak menu harian & cuci alat masak', done: false, note: '' },
          { id: 'h7', text: 'Cuci piring & lap meja makan/kompor', done: false, note: '' },
          { id: 'h8', text: 'Buang sampah dapur ke luar', done: false, note: '' },
          { id: 'h9', text: 'Angkat jemuran sore & lipat pakaian', done: false, note: '' }
        ]
      },
      {
        id: 'mingguan',
        name: 'Pekerjaan Mingguan',
        type: 'mingguan',
        tasks: [
          { id: 'm1', text: 'Rabu: Cuci & sikat kamar mandi', done: false, note: '' },
          { id: 'm2', text: 'Sabtu: Cuci & sikat kamar mandi', done: false, note: '' },
          { id: 'm3', text: 'Bersihkan kipas angin, ventilasi & sarang laba-laba', done: false, note: '' },
          { id: 'm4', text: 'Ganti sprei, sarung bantal & cuci keset', done: false, note: '' },
          { id: 'm5', text: 'Lap kaca jendela & pagar halaman', done: false, note: '' }
        ]
      },
      {
        id: 'bulanan',
        name: 'Pekerjaan Bulanan',
        type: 'bulanan',
        tasks: [
          { id: 'b1', text: 'Bersihkan bagian dalam kulkas & freezer', done: false, note: '' },
          { id: 'b2', text: 'Cuci gorden / tirai rumah', done: false, note: '' },
          { id: 'b3', text: 'Cek & lapor stok kebutuhan rumah (sabun, gas, beras)', done: false, note: '' }
        ]
      },
      {
        id: 'tambahan',
        name: 'Tambahan / Opsional',
        type: 'tambahan',
        tasks: [
          { id: 't1', text: 'Contoh: Bantu terima paket kurir', done: false, note: '' }
        ]
      }
    ],
    history: {},
    sessions: {}
  };
}

// Pastikan semua nomor default & struktur history selalu ada
function ensureDefaults(db) {
  let changed = false;
  if (!Array.isArray(db.users)) {
    db.users = [];
    changed = true;
  }
  if (!db.history || typeof db.history !== 'object') {
    db.history = {};
    changed = true;
  }
  DEFAULT_USERS.forEach(def => {
    const existing = db.users.find(u => normalizePhone(u.phone) === def.phone);
    if (!existing) {
      db.users.push({ ...def });
      changed = true;
    } else if (existing.name !== def.name || existing.role !== def.role) {
      existing.name = def.name;
      existing.role = def.role;
      changed = true;
    }
  });
  return changed;
}

// Simpan snapshot laporan harian ke db.history[YYYY-MM-DD]
function recordDailySnapshot(db, dateStr, actorName) {
  const dailyCat = db.categories.find(c => c.type === 'harian');
  if (!dailyCat) return;

  const total = dailyCat.tasks.length;
  const doneTasks = dailyCat.tasks.filter(t => t.done).map(t => ({
    id: t.id,
    text: t.text,
    note: t.note || ''
  }));
  const undoneTasks = dailyCat.tasks.filter(t => !t.done).map(t => ({
    id: t.id,
    text: t.text,
    note: t.note || ''
  }));
  const doneCount = doneTasks.length;
  const percent = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  db.history[dateStr] = {
    date: dateStr,
    total,
    doneCount,
    undoneCount: undoneTasks.length,
    percent,
    doneTasks,
    undoneTasks,
    lastUpdatedBy: actorName || db.history[dateStr]?.lastUpdatedBy || 'Sistem',
    lastUpdatedAt: getNowTimeWIB()
  };
}

function readDB() {
  if (!fs.existsSync(DB_FILE)) {
    const db = createDefaultDB();
    writeDB(db);
    return db;
  }
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (ensureDefaults(db)) {
      writeDB(db);
    }
    return db;
  } catch (e) {
    const db = createDefaultDB();
    writeDB(db);
    return db;
  }
}

function writeDB(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

// Inisialisasi database saat server pertama kali menyala
readDB();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Middleware cek login
function requireAuth(req, res, next) {
  const token = req.headers['authorization']?.replace('Bearer ', '');
  const db = readDB();
  if (!token || !db.sessions[token]) {
    return res.status(401).json({ error: 'Sesi tidak valid. Silakan login kembali.' });
  }
  const user = db.users.find(u => normalizePhone(u.phone) === normalizePhone(db.sessions[token].phone));
  if (!user) {
    delete db.sessions[token];
    writeDB(db);
    return res.status(401).json({ error: 'Nomor Anda tidak terdaftar atau telah dihapus.' });
  }
  req.user = user;
  req.token = token;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Akses ditolak. Hanya Admin yang dapat melakukan tindakan ini.' });
  }
  next();
}

// LOGIN hanya untuk nomor terdaftar
app.post('/api/login', (req, res) => {
  const phone = normalizePhone(req.body.phone);
  if (!phone) {
    return res.status(400).json({ error: 'Masukkan nomor HP/WhatsApp yang valid.' });
  }
  const db = readDB();
  const user = db.users.find(u => normalizePhone(u.phone) === phone);
  if (!user) {
    return res.status(403).json({ error: 'Nomor ini tidak terdaftar. Hubungi Admin rumah.' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  db.sessions[token] = { phone: user.phone, loginAt: new Date().toISOString() };
  writeDB(db);
  res.json({ token, user });
});

// LOGOUT
app.post('/api/logout', requireAuth, (req, res) => {
  const db = readDB();
  delete db.sessions[req.token];
  writeDB(db);
  res.json({ ok: true });
});

// AMBIL DATA CEKLIS
app.get('/api/data', requireAuth, (req, res) => {
  const db = readDB();
  res.json({
    today: getTodayWIB(),
    user: req.user,
    categories: db.categories,
    users: req.user.role === 'admin' ? db.users : []
  });
});

// CENTANG / ISI CATATAN TUGAS (Bisa dilakukan Onti & Admin)
app.post('/api/task/toggle', requireAuth, (req, res) => {
  const { categoryId, taskId, done, note } = req.body;
  const db = readDB();
  const cat = db.categories.find(c => c.id === categoryId);
  if (!cat) return res.status(404).json({ error: 'Kategori tidak ditemukan.' });
  const task = cat.tasks.find(t => t.id === taskId);
  if (!task) return res.status(404).json({ error: 'Tugas tidak ditemukan.' });

  if (typeof done === 'boolean') task.done = done;
  if (typeof note === 'string') task.note = note;

  // Otomatis simpan snapshot ke riwayat harian jika kategori harian berubah
  if (cat.type === 'harian') {
    recordDailySnapshot(db, getTodayWIB(), req.user.name);
  }

  writeDB(db);
  res.json({ ok: true, task });
});

// --- FITUR LAPORAN & RIWAYAT (KHUSUS ADMIN) ---
app.get('/api/admin/reports', requireAuth, requireAdmin, (req, res) => {
  const db = readDB();
  const today = getTodayWIB();

  // Pastikan data hari ini selalu ter-update saat admin membuka laporan
  recordDailySnapshot(db, today, db.history[today]?.lastUpdatedBy || 'Sistem');
  writeDB(db);

  const start = req.query.start || '';
  const end = req.query.end || '';

  let records = Object.values(db.history || {});
  if (start) records = records.filter(r => r.date >= start);
  if (end) records = records.filter(r => r.date <= end);

  // Urutkan dari tanggal terbaru ke terlama
  records.sort((a, b) => b.date.localeCompare(a.date));

  const totalDays = records.length;
  const fullDays = records.filter(r => r.total > 0 && r.doneCount === r.total).length;
  const avgPercent = totalDays > 0
    ? Math.round(records.reduce((sum, r) => sum + (r.percent || 0), 0) / totalDays)
    : 0;

  res.json({
    summary: {
      totalDays,
      fullDays,
      avgPercent
    },
    records
  });
});

// --- FITUR KHUSUS ADMIN ---

// Tambah tugas baru
app.post('/api/admin/task', requireAuth, requireAdmin, (req, res) => {
  const { categoryId, text } = req.body;
  if (!text || !text.trim()) return res.status(400).json({ error: 'Nama pekerjaan wajib diisi.' });
  const db = readDB();
  const cat = db.categories.find(c => c.id === categoryId);
  if (!cat) return res.status(404).json({ error: 'Kategori tidak ditemukan.' });
  const newTask = { id: 't_' + Date.now(), text: text.trim(), done: false, note: '' };
  cat.tasks.push(newTask);
  if (cat.type === 'harian') {
    recordDailySnapshot(db, getTodayWIB(), req.user.name);
  }
  writeDB(db);
  res.json({ ok: true, task: newTask });
});

// Edit tugas
app.put('/api/admin/task', requireAuth, requireAdmin, (req, res) => {
  const { categoryId, taskId, text } = req.body;
  const db = readDB();
  const cat = db.categories.find(c => c.id === categoryId);
  if (!cat) return res.status(404).json({ error: 'Kategori tidak ditemukan.' });
  const task = cat.tasks.find(t => t.id === taskId);
  if (!task) return res.status(404).json({ error: 'Tugas tidak ditemukan.' });
  task.text = String(text || '').trim() || task.text;
  if (cat.type === 'harian') {
    recordDailySnapshot(db, getTodayWIB(), req.user.name);
  }
  writeDB(db);
  res.json({ ok: true });
});

// Hapus tugas
app.delete('/api/admin/task', requireAuth, requireAdmin, (req, res) => {
  const { categoryId, taskId } = req.body;
  const db = readDB();
  const cat = db.categories.find(c => c.id === categoryId);
  if (!cat) return res.status(404).json({ error: 'Kategori tidak ditemukan.' });
  cat.tasks = cat.tasks.filter(t => t.id !== taskId);
  if (cat.type === 'harian') {
    recordDailySnapshot(db, getTodayWIB(), req.user.name);
  }
  writeDB(db);
  res.json({ ok: true });
});

// Hapus kategori
app.delete('/api/admin/category/:id', requireAuth, requireAdmin, (req, res) => {
  const db = readDB();
  db.categories = db.categories.filter(c => c.id !== req.params.id);
  writeDB(db);
  res.json({ ok: true });
});

// Reset semua centang kategori harian (simpan dulu arsip hari ini sebelum di-reset)
app.post('/api/admin/reset-daily', requireAuth, requireAdmin, (req, res) => {
  const db = readDB();
  const today = getTodayWIB();
  recordDailySnapshot(db, today, req.user.name);

  db.categories.forEach(cat => {
    if (cat.type === 'harian') {
      cat.tasks.forEach(t => { t.done = false; t.note = ''; });
    }
  });
  writeDB(db);
  res.json({ ok: true });
});

// Tambah nomor HP ke daftar whitelist
app.post('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const name = String(req.body.name || 'Onti').trim();
  const role = req.body.role === 'admin' ? 'admin' : 'onti';
  if (!phone || phone.length < 8) {
    return res.status(400).json({ error: 'Nomor HP tidak valid.' });
  }
  const db = readDB();
  if (db.users.some(u => normalizePhone(u.phone) === phone)) {
    return res.status(400).json({ error: 'Nomor sudah terdaftar.' });
  }
  db.users.push({ phone, name, role });
  writeDB(db);
  res.json({ ok: true, users: db.users });
});

// Hapus nomor HP dari whitelist
app.delete('/api/admin/users/:phone', requireAuth, requireAdmin, (req, res) => {
  const target = normalizePhone(req.params.phone);
  if (target === normalizePhone(req.user.phone)) {
    return res.status(400).json({ error: 'Tidak bisa menghapus nomor Anda sendiri.' });
  }
  const db = readDB();
  db.users = db.users.filter(u => normalizePhone(u.phone) !== target);
  writeDB(db);
  res.json({ ok: true, users: db.users });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server Ceklis Onti berjalan di http://0.0.0.0:${PORT}`);
});
