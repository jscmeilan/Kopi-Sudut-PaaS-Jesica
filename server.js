/* Kopi Sudut — server (Node 16+ & PostgreSQL)
   Jalankan: DATABASE_URL=postgres://... node server.js
   Pelanggan : http://localhost:3000
   Admin     : http://localhost:3000/admin  (default admin / admin123) */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { Pool } = require('pg');

const PORT = +process.env.PORT || 3000;
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
const ROOT = __dirname;
const ST = ['Menunggu', 'Diproses', 'Siap Diambil', 'Selesai'];

if (!process.env.DATABASE_URL) {
  console.error('FATAL: Environment variable DATABASE_URL belum diatur!');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/* ---------- database (PostgreSQL JSONB state store) ---------- */
function seed() {
  const C = [[1, 'Coffee'], [2, 'Non-Coffee'], [3, 'Makanan'], [4, 'Snack']].map(([id, name]) => ({ id, name }));
  const P = [
    [1, 1, 'Kopi Susu Gula Aren', 'Espresso, susu segar, dan gula aren cair.', 22000, 1],
    [2, 1, 'Americano', 'Espresso double dengan air panas atau es.', 18000, 0],
    [3, 1, 'V60 Single Origin', 'Seduh manual, biji pilihan Java Preanger.', 28000, 1],
    [4, 2, 'Matcha Latte', 'Matcha pekat dengan susu creamy.', 24000, 1],
    [5, 2, 'Cokelat Panas', 'Cokelat batangan asli, tidak terlalu manis.', 22000, 0],
    [6, 3, 'Nasi Ayam Sambal Matah', 'Ayam suwir, nasi hangat, sambal matah segar.', 28000, 1],
    [7, 3, 'Mie Goreng Kampung', 'Mie telur, sayur, dan telur mata sapi.', 22000, 0],
    [8, 4, 'Pisang Goreng Madu', 'Pisang kepok renyah dengan siraman madu.', 15000, 1],
    [9, 4, 'Roti Bakar Cokelat Keju', 'Roti tebal, cokelat leleh, parutan keju.', 17000, 0]
  ].map(([id, cat, name, desc, price, pop]) => ({ id, cat, name, desc, price, pop: !!pop, avail: true, img: '' }));
  return {
    rev: 1, C, P, O: [],
    set: {
      name: 'Kopi Sudut', tagline: 'Kopi lokal, diseduh pelan-pelan',
      desc: 'Warung kopi keluarga di sudut kota. Biji kopi dari petani Jawa Barat, disangrai tiap minggu.',
      addr: 'Jl. Raya Cimahi No. 12, Cimahi', wa: '6281234567890', ig: '@kopisudut',
      open: '08:00', close: '22:00', bank: 'BCA', rek: '1234567890', an: 'Kopi Sudut', ew: '081234567890', qris: ''
    }
  };
}

let DB = seed();
let saving = false, again = false;

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_state (
      id INT PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  const res = await pool.query('SELECT data FROM app_state WHERE id = 1');
  if (res.rows.length > 0) {
    DB = res.rows[0].data;
  } else {
    DB = seed();
    await pool.query('INSERT INTO app_state (id, data) VALUES (1, $1::jsonb)', [JSON.stringify(DB)]);
  }
}

async function persist() {
  if (saving) { again = true; return; }
  saving = true;
  try {
    await pool.query(
      'INSERT INTO app_state (id, data, updated_at) VALUES (1, $1::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()',
      [JSON.stringify(DB)]
    );
  } catch (err) {
    console.error('Gagal menyimpan ke PostgreSQL:', err.message);
  } finally {
    saving = false;
    if (again) { again = false; persist(); }
  }
}
const touch = () => { DB.rev++; persist(); };

/* ---------- util ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };
const send = (res, code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(b); };
const fail = (res, code, msg) => send(res, code, { error: msg });
function body(req) {
  return new Promise((ok, no) => {
    let n = 0; const ch = [];
    req.on('data', c => { n += c.length; if (n > 6e6) { no(new Error('Data terlalu besar')); req.destroy(); } else ch.push(c); });
    req.on('end', () => { try { ok(ch.length ? JSON.parse(Buffer.concat(ch).toString()) : {}); } catch { no(new Error('Format data salah')); } });
    req.on('error', no);
  });
}
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const num = (v, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : null; };
const ip = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
const hits = new Map();
function limited(key, max, ms) {
  const now = Date.now(), a = (hits.get(key) || []).filter(t => now - t < ms);
  a.push(now); hits.set(key, a); return a.length > max;
}
setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.some(t => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();

const tokens = new Map();
const authed = req => { const t = req.headers['x-admin-token'], e = tokens.get(t); if (!e) return false; if (e < Date.now()) { tokens.delete(t); return false; } return true; };
const same = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };

function newCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', d = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  for (;;) {
    let s = ''; for (let i = 0; i < 5; i++) s += A[crypto.randomInt(A.length)];
    const c = `KS-${d}-${s}`; if (!DB.O.some(o => o.code === c)) return c;
  }
}
const sumItems = items => items.reduce((a, x) => a + x.p * x.q, 0);
function cleanItems(arr) {
  if (!Array.isArray(arr) || !arr.length || arr.length > 60) return null;
  const out = [];
  for (const x of arr) {
    const n = str(x.n, 120), q = num(x.q, 1, 99), p = num(x.p, 0, 5e6);
    if (!n || q === null || p === null) return null;
    out.push({ n, o: str(x.o, 160), q, p });
  }
  return out;
}
const pubOrder = o => ({ code: o.code, name: o.name, method: o.method, pay: o.pay, note: o.note, status: o.status, time: o.time, items: o.items, total: o.total, log: o.log });
const pubMenu = () => ({ C: DB.C, P: DB.P, set: DB.set, rev: DB.rev });

/* ---------- API ---------- */
async function api(req, res, url) {
  const p = url.pathname, m = req.method;

  if (p === '/api/menu' && m === 'GET') {
    const r = +url.searchParams.get('rev') || 0;
    return send(res, 200, r === DB.rev ? { rev: DB.rev, same: true } : pubMenu());
  }

  if (p === '/api/orders' && m === 'POST') {
    if (limited('o' + ip(req), 12, 60e3)) return fail(res, 429, 'Terlalu banyak pesanan. Coba lagi sebentar.');
    const b = await body(req);
    const name = str(b.name, 60), phone = str(b.phone, 20).replace(/[\s().+-]/g, '');
    if (!name) return fail(res, 400, 'Nama wajib diisi.');
    if (!/^\d{9,15}$/.test(phone)) return fail(res, 400, 'Nomor WhatsApp tidak valid.');
    const items = cleanItems(b.items);
    if (!items) return fail(res, 400, 'Keranjang kosong atau tidak valid.');
    for (let i = 0; i < items.length; i++) {
      const pr = DB.P.find(x => x.id == b.items[i].id);
      if (!pr) return fail(res, 409, `${items[i].n} sudah tidak ada di menu. Hapus dari keranjang lalu coba lagi.`);
      if (!pr.avail) return fail(res, 409, `${pr.name} sedang habis. Hapus dari keranjang lalu coba lagi.`);
      if (items[i].p < pr.price || items[i].p > pr.price + 20000) return fail(res, 409, `Harga ${pr.name} berubah. Muat ulang halaman lalu pesan lagi.`);
    }
    const o = {
      code: newCode(), name, phone,
      method: b.method === 'Take Away' ? 'Take Away' : 'Dine In',
      pay: str(b.pay, 40) || 'Tunai di kasir', note: str(b.note, 300),
      status: 'Menunggu', time: Date.now(), items, total: sumItems(items), log: [{ s: 'Menunggu', t: Date.now() }]
    };
    DB.O.unshift(o); touch();
    return send(res, 201, pubOrder(o));
  }

  if (p === '/api/track' && m === 'POST') {
    if (limited('t' + ip(req), 120, 60e3)) return fail(res, 429, 'Terlalu sering. Coba lagi sebentar.');
    const b = await body(req), codes = (Array.isArray(b.codes) ? b.codes : []).slice(0, 40).map(c => str(c, 30));
    return send(res, 200, { orders: DB.O.filter(o => codes.includes(o.code)).map(pubOrder) });
  }

  if (p === '/api/admin/login' && m === 'POST') {
    if (limited('l' + ip(req), 10, 300e3)) return fail(res, 429, 'Terlalu banyak percobaan. Tunggu beberapa menit.');
    const b = await body(req);
    if (same(b.u, ADMIN_USER) && same(b.p, ADMIN_PASS)) {
      const t = crypto.randomBytes(24).toString('hex'); tokens.set(t, Date.now() + 12 * 3600e3);
      return send(res, 200, { token: t });
    }
    return fail(res, 401, 'Username atau password salah.');
  }

  if (!p.startsWith('/api/admin/')) return fail(res, 404, 'Tidak ditemukan');
  if (!authed(req)) return fail(res, 401, 'Sesi habis, silakan masuk lagi.');
  const seg = p.split('/').slice(3);

  if (seg[0] === 'sync' && m === 'GET') {
    const r = +url.searchParams.get('rev') || 0;
    return send(res, 200, r === DB.rev ? { rev: DB.rev, same: true } : { rev: DB.rev, C: DB.C, P: DB.P, O: DB.O, set: DB.set });
  }

  if (seg[0] === 'orders' && seg[1]) {
    const code = decodeURIComponent(seg[1]), o = DB.O.find(x => x.code === code);
    if (!o) return fail(res, 404, 'Pesanan tidak ditemukan.');
    if (seg[2] === 'status' && m === 'PUT') {
      const s = (await body(req)).status;
      if (!ST.includes(s)) return fail(res, 400, 'Status tidak valid.');
      if (o.status !== s) { o.status = s; o.log.push({ s, t: Date.now() }); touch(); }
      return send(res, 200, o);
    }
    if (!seg[2] && m === 'PUT') {
      const b = await body(req), items = cleanItems(b.items), name = str(b.name, 60), phone = str(b.phone, 20).replace(/[\s().+-]/g, '');
      if (!name) return fail(res, 400, 'Nama wajib diisi.');
      if (!/^\d{9,15}$/.test(phone)) return fail(res, 400, 'Nomor WhatsApp tidak valid.');
      if (!items) return fail(res, 400, 'Pesanan harus punya minimal 1 item.');
      Object.assign(o, { name, phone, items, total: sumItems(items), method: b.method === 'Take Away' ? 'Take Away' : 'Dine In', pay: str(b.pay, 40) || o.pay, note: str(b.note, 300) });
      if (ST.includes(b.status) && b.status !== o.status) { o.status = b.status; o.log.push({ s: b.status, t: Date.now() }); }
      touch(); return send(res, 200, o);
    }
    if (!seg[2] && m === 'DELETE') { DB.O = DB.O.filter(x => x !== o); touch(); return send(res, 200, { ok: true }); }
  }

  if (seg[0] === 'products') {
    const pick = b => {
      const name = str(b.name, 80), price = num(b.price, 0, 5e6);
      if (!name) return 'Nama produk wajib diisi.'; if (price === null) return 'Harga tidak valid.';
      const img = typeof b.img === 'string' && (b.img.startsWith('data:image/') || b.img.startsWith('foto/')) && b.img.length < 2e6 ? b.img : '';
      return { name, price, cat: DB.C.some(c => c.id == b.cat) ? +b.cat : '', desc: str(b.desc, 200), pop: !!b.pop, avail: !!b.avail, img };
    };
    if (!seg[1] && m === 'POST') {
      const v = pick(await body(req)); if (typeof v === 'string') return fail(res, 400, v);
      const pr = { id: Date.now(), ...v }; DB.P.unshift(pr); touch(); return send(res, 201, pr);
    }
    const pr = DB.P.find(x => x.id == seg[1]);
    if (seg[1] && !pr) return fail(res, 404, 'Produk tidak ditemukan.');
    if (pr && m === 'PUT') {
      const b = await body(req), v = pick({ ...pr, ...b }); if (typeof v === 'string') return fail(res, 400, v);
      if (!('img' in b)) v.img = pr.img;
      Object.assign(pr, v); touch(); return send(res, 200, pr);
    }
    if (pr && m === 'DELETE') { DB.P = DB.P.filter(x => x !== pr); touch(); return send(res, 200, { ok: true }); }
  }

  if (seg[0] === 'categories') {
    if (!seg[1] && m === 'POST') {
      const n = str((await body(req)).name, 40); if (!n) return fail(res, 400, 'Nama kategori wajib diisi.');
      if (DB.C.some(c => c.name.toLowerCase() === n.toLowerCase())) return fail(res, 409, 'Nama kategori sudah dipakai.');
      const c = { id: Date.now(), name: n }; DB.C.push(c); touch(); return send(res, 201, c);
    }
    const c = DB.C.find(x => x.id == seg[1]);
    if (seg[1] && !c) return fail(res, 404, 'Kategori tidak ditemukan.');
    if (c && m === 'PUT') {
      const n = str((await body(req)).name, 40); if (!n) return fail(res, 400, 'Nama kategori wajib diisi.');
      if (DB.C.some(x => x !== c && x.name.toLowerCase() === n.toLowerCase())) return fail(res, 409, 'Nama kategori sudah dipakai.');
      c.name = n; touch(); return send(res, 200, c);
    }
    if (c && m === 'DELETE') { DB.C = DB.C.filter(x => x !== c); DB.P.forEach(x => { if (x.cat == c.id) x.cat = ''; }); touch(); return send(res, 200, { ok: true }); }
  }

  if (seg[0] === 'settings' && m === 'PUT') {
    const b = await body(req), s = DB.set;
    if (!str(b.name)) return fail(res, 400, 'Nama usaha wajib diisi.');
    if (!/^\d{9,15}$/.test(str(b.wa, 20))) return fail(res, 400, 'Nomor WhatsApp tidak valid.');
    for (const k of ['name', 'tagline', 'desc', 'addr', 'wa', 'ig', 'open', 'close', 'bank', 'rek', 'an', 'ew']) if (k in b) s[k] = str(b[k], k === 'desc' ? 400 : 120);
    if ('qris' in b) s.qris = typeof b.qris === 'string' && (b.qris === '' || (b.qris.startsWith('data:image/') && b.qris.length < 2e6)) ? b.qris : s.qris;
    touch(); return send(res, 200, s);
  }
  return fail(res, 404, 'Tidak ditemukan');
}

/* ---------- static ---------- */
function serve(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html'; else if (p === '/admin') p = '/admin.html';
  const ok = p === '/index.html' || p === '/admin.html' || p.startsWith('/foto/');
  const f = path.normalize(path.join(ROOT, p));
  if (!ok || !f.startsWith(ROOT + path.sep)) { res.writeHead(404); return res.end('Tidak ditemukan'); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end('Tidak ditemukan'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': p.startsWith('/foto/') ? 'public, max-age=3600' : 'no-cache' });
    res.end(d);
  });
}

initDB().then(() => {
  http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname.startsWith('/api/')) await api(req, res, url); else serve(req, res, url);
    } catch (e) {
      if (!res.headersSent) fail(res, 400, e.message || 'Terjadi kesalahan');
    }
  }).listen(PORT, () => {
    console.log(`\nKopi Sudut berjalan\n  Pelanggan : http://localhost:${PORT}\n  Admin     : http://localhost:${PORT}/admin  (${ADMIN_USER} / ${ADMIN_PASS})\n  Database  : PostgreSQL Terhubung\n`);
  });
}).catch(err => {
  console.error('Gagal inisialisasi PostgreSQL:', err);
  process.exit(1);
});