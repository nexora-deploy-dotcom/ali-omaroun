// API for علي عمرون للموبيليا — Cloudflare Pages Functions + D1
const enc = new TextEncoder();
const ITER = 12000;
const COOKIE = 'amr_sid';
let SCHEMA_PROMISE = null;

const DEFAULT_SETTINGS = {
  phone: '01000000000',
  wa: '201000000000',
  mail: 'ali.amroun@example.com',
  addr: 'ورشة علي عمرون — العنوان يُحدَّد من لوحة التحكم',
  hours: 'السبت – الخميس: ١٠ص – ٩م',
  years: '25',
  pieces: '850',
  guarantee: '5',
  clients: '300',
  tagline: 'موبيليا من الخشب الطبيعي… بتتصنع بإيدينا على أصول الصنعة المصرية'
};

const DEFAULT_WOODS = [
  { name: 'زان', note: 'خشب صلب متين، مناسب للمطابخ والدواليب وغرف النوم' },
  { name: 'بلوط', note: 'عروق جميلة وثبات عالي، ممتاز للأبواب والسفر' },
  { name: 'موسكي', note: 'اقتصادي وعملي، للقطع اللي مش بتتعرض لرطوبة' },
  { name: 'أرو (صنوبر)', note: 'خفيف وسهل التشكيل، مناسب للنحت والتفاصيل' },
  { name: 'كونتر / MDF', note: 'للأجزاء الداخلية والأدراج' }
];

/* ---------------- utils ---------------- */
const now = () => new Date().toISOString();

function json(o, status, extra) {
  return new Response(JSON.stringify(o), {
    status: status || 200,
    headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, extra || {})
  });
}
const bad = (msg, status) => json({ error: msg }, status || 400);

function randHex(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}
function hexToBytes(h) {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}
function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
async function sha256hex(str) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(str));
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
}
async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256hex(String(a)), sha256hex(String(b))]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

async function hashPass(pw, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(saltHex), iterations: ITER }, key, 256);
  return bytesToB64(new Uint8Array(bits));
}

/* ---------------- schema ---------------- */
function schema(env) {
  if (!SCHEMA_PROMISE) {
    SCHEMA_PROMISE = env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS users(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL UNIQUE,
        pass_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS sessions(
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS settings(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT '')`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS woods(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        price TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        sort INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS gallery(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'عام',
        wood_id INTEGER REFERENCES woods(id) ON DELETE SET NULL,
        src TEXT NOT NULL,
        sort INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS images(
        id TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        data TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at TEXT NOT NULL)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS meta(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT '')`)
    ]).catch(e => { SCHEMA_PROMISE = null; throw e; });
  }
  return SCHEMA_PROMISE;
}

async function seed(env) {
  const done = await env.DB.prepare("SELECT value FROM meta WHERE key='seeded'").first();
  if (done) return;
  const stmts = [];
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    stmts.push(env.DB.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').bind(k, String(v)));
  }
  DEFAULT_WOODS.forEach((w, i) => {
    stmts.push(env.DB.prepare('INSERT INTO woods(name,price,note,sort,created_at) VALUES(?,?,?,?,?)').bind(w.name, '', w.note, i, now()));
  });
  for (let i = 1; i <= 6; i++) {
    stmts.push(env.DB.prepare('INSERT INTO gallery(title,category,wood_id,src,sort,created_at) VALUES(?,?,?,?,?,?)')
      .bind('شغل من الورشة', 'عام', null, '/assets/seed/d' + i + '.jpg', i, now()));
  }
  stmts.push(env.DB.prepare("INSERT INTO meta(key,value) VALUES('seeded','1')"));
  await env.DB.batch(stmts);
}

/* ---------------- auth ---------------- */
async function currentUser(env, request) {
  const c = request.headers.get('cookie') || '';
  const m = c.match(new RegExp(COOKIE + '=([a-f0-9]{64})'));
  if (!m) return null;
  const th = await sha256hex(m[1]);
  return await env.DB.prepare(
    'SELECT u.id,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?'
  ).bind(th, now()).first() || null;
}

async function newSession(env, uid) {
  const token = randHex(32);
  const th = await sha256hex(token);
  const exp = new Date(Date.now() + 30 * 864e5).toISOString();
  await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)').bind(th, uid, exp, now()).run();
  return COOKIE + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000';
}

async function requireAdmin(env, request) {
  const u = await currentUser(env, request);
  if (!u) return { err: bad('محتاج تسجّل دخول الأول', 401) };
  if (u.role !== 'admin') return { err: bad('الحساب ده مش حساب مشرف', 403) };
  return { user: u };
}

/* ---------------- public ---------------- */
async function publicData(env) {
  const [s, w, g] = await Promise.all([
    env.DB.prepare('SELECT key,value FROM settings').all(),
    env.DB.prepare('SELECT id,name,price,note FROM woods ORDER BY sort,id').all(),
    env.DB.prepare('SELECT g.id,g.title,g.category,g.wood_id,g.src,g.sort,w.name AS wood_name FROM gallery g LEFT JOIN woods w ON w.id=g.wood_id ORDER BY g.sort,g.id').all()
  ]);
  const settings = {};
  for (const r of (s.results || [])) settings[r.key] = r.value;
  const woods = (w.results || []).map(x => ({ id: x.id, name: x.name, price: x.price, note: x.note, works: 0 }));
  const byId = {};
  woods.forEach(x => { byId[x.id] = x; });
  const gallery = (g.results || []).map(x => {
    if (x.wood_id && byId[x.wood_id]) byId[x.wood_id].works++;
    return { id: x.id, title: x.title, category: x.category, wood_id: x.wood_id, wood_name: x.wood_name || null, src: x.src, sort: x.sort };
  });
  const categories = [...new Set(gallery.map(i => i.category))];
  return json({ settings, woods, gallery, categories });
}

/* ---------------- router ---------------- */
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const p = context.params && context.params.path;
  const seg = (Array.isArray(p) ? p : (p ? String(p).split('/') : [])).filter(Boolean);
  const method = request.method.toUpperCase();
  const route = '/' + seg.join('/');

  try {
    if (!env.DB) return bad('قاعدة البيانات مش مربوطة بالمشروع (D1 binding ناقص)', 500);
    await schema(env);
    await seed(env);

    /* -------- public -------- */
    if (route === '/health') return json({ ok: true, db: true });
    if (route === '/public' && method === 'GET') return await publicData(env);

    if (seg[0] === 'img' && seg[1] && method === 'GET') {
      const row = await env.DB.prepare('SELECT mime,data FROM images WHERE id=?').bind(seg[1]).first();
      if (!row) return bad('مفيش صورة', 404);
      const bin = Uint8Array.from(atob(row.data), ch => ch.charCodeAt(0));
      return new Response(bin, { headers: { 'content-type': row.mime, 'cache-control': 'public, max-age=31536000, immutable' } });
    }

    /* -------- auth -------- */
    if (route === '/me' && method === 'GET') {
      const u = await currentUser(env, request);
      const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
      return json({ user: u || null, setup: !c || c.n === 0 });
    }

    if (route === '/signup' && method === 'POST') {
      // التسجيل العام مقفول: أول حساب (المشرف) بس بيتعمل بكود الإعداد السري.
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
      if (cnt && cnt.n > 0) return bad('التسجيل مقفول — حساب المشرف موجود بالفعل. استخدم تاب «دخول».', 403);
      const expected = String(env.BOOTSTRAP_TOKEN || '');
      if (!expected) return bad('إعداد المشرف مقفول: توكن الإعداد مش متظبط على السيرفر.', 403);
      const b = await request.json().catch(() => ({}));
      if (!b.token || !(await safeEqual(b.token, expected))) return bad('كود الإعداد غلط.', 403);
      const name = String(b.name || '').trim().slice(0, 80);
      const email = String(b.email || '').trim().toLowerCase().slice(0, 160);
      const password = String(b.password || '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad('اكتب بريد إلكتروني صحيح');
      if (password.length < 6) return bad('كلمة المرور ٦ حروف أو أرقام على الأقل');
      const exists = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
      if (exists) return bad('البريد ده مسجّل بالفعل — جرّب تسجيل الدخول', 409);
      const salt = randHex(16);
      const hash = await hashPass(password, salt);
      const res = await env.DB.prepare(
        "INSERT INTO users(name,email,pass_hash,salt,role,created_at) SELECT ?,?,?,?,CASE WHEN (SELECT COUNT(*) FROM users)=0 THEN 'admin' ELSE 'user' END,?"
      ).bind(name || email.split('@')[0], email, hash, salt, now()).run();
      const uid = res.meta.last_row_id;
      const user = await env.DB.prepare('SELECT id,name,email,role FROM users WHERE id=?').bind(uid).first();
      const cookie = await newSession(env, uid);
      return json({ user, firstAdmin: user.role === 'admin' }, 200, { 'set-cookie': cookie });
    }

    if (route === '/login' && method === 'POST') {
      const b = await request.json().catch(() => ({}));
      const email = String(b.email || '').trim().toLowerCase();
      const password = String(b.password || '');
      const u = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
      if (!u) return bad('البريد أو كلمة المرور غلط', 401);
      const hash = await hashPass(password, u.salt);
      if (hash !== u.pass_hash) return bad('البريد أو كلمة المرور غلط', 401);
      const cookie = await newSession(env, u.id);
      return json({ user: { id: u.id, name: u.name, email: u.email, role: u.role } }, 200, { 'set-cookie': cookie });
    }

    if (route === '/logout' && method === 'POST') {
      const c = request.headers.get('cookie') || '';
      const m = c.match(new RegExp(COOKIE + '=([a-f0-9]{64})'));
      if (m) {
        const th = await sha256hex(m[1]);
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(th).run();
      }
      return json({ ok: true }, 200, { 'set-cookie': COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
    }

    /* -------- admin -------- */
    if (seg[0] === 'admin') {
      const guard = await requireAdmin(env, request);
      if (guard.err) return guard.err;
      const me = guard.user;

      if (route === '/admin/overview' && method === 'GET') {
        const users = await env.DB.prepare('SELECT id,name,email,role,created_at FROM users ORDER BY id').all();
        return json({ me, users: users.results || [] });
      }

      if (route === '/admin/settings' && method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const allowed = ['phone', 'wa', 'mail', 'addr', 'hours', 'years', 'pieces', 'guarantee', 'clients', 'tagline'];
        const stmts = [];
        for (const k of allowed) {
          if (b[k] === undefined) continue;
          stmts.push(env.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k, String(b[k]).slice(0, 500)));
        }
        if (!stmts.length) return bad('مفيش بيانات للحفظ');
        await env.DB.batch(stmts);
        return json({ ok: true });
      }

      if (route === '/admin/password' && method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const cur = String(b.current || '');
        const nw = String(b.password || '');
        if (nw.length < 6) return bad('كلمة المرور الجديدة ٦ حروف على الأقل');
        const row = await env.DB.prepare('SELECT pass_hash,salt FROM users WHERE id=?').bind(me.id).first();
        if (!row) return bad('الحساب مش موجود', 404);
        if (await hashPass(cur, row.salt) !== row.pass_hash) return bad('كلمة المرور الحالية غلط');
        const salt = randHex(16);
        await env.DB.prepare('UPDATE users SET pass_hash=?,salt=? WHERE id=?').bind(await hashPass(nw, salt), salt, me.id).run();
        await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(me.id).run();
        const cookie = await newSession(env, me.id);
        return json({ ok: true }, 200, { 'set-cookie': cookie });
      }

      /* woods */
      if (route === '/admin/woods' && method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const name = String(b.name || '').trim().slice(0, 60);
        if (!name) return bad('اكتب اسم نوع الخشب');
        const s = await env.DB.prepare('SELECT COALESCE(MAX(sort),-1)+1 AS s FROM woods').first();
        const r = await env.DB.prepare('INSERT INTO woods(name,price,note,sort,created_at) VALUES(?,?,?,?,?)')
          .bind(name, String(b.price || '').slice(0, 80), String(b.note || '').slice(0, 200), s.s, now()).run();
        return json({ id: r.meta.last_row_id });
      }
      if (seg[1] === 'woods' && seg[2] && method === 'PATCH') {
        const id = Number(seg[2]);
        const b = await request.json().catch(() => ({}));
        const sets = [], vals = [];
        for (const k of ['name', 'price', 'note', 'sort']) {
          if (b[k] === undefined) continue;
          sets.push(k + '=?');
          vals.push(k === 'sort' ? Number(b[k]) : String(b[k]).slice(0, 200));
        }
        if (!sets.length) return bad('مفيش تعديل');
        vals.push(id);
        await env.DB.prepare('UPDATE woods SET ' + sets.join(',') + ' WHERE id=?').bind(...vals).run();
        return json({ ok: true });
      }
      if (seg[1] === 'woods' && seg[2] && method === 'DELETE') {
        const id = Number(seg[2]);
        const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM gallery WHERE wood_id=?').bind(id).first();
        await env.DB.batch([
          env.DB.prepare('UPDATE gallery SET wood_id=NULL WHERE wood_id=?').bind(id),
          env.DB.prepare('DELETE FROM woods WHERE id=?').bind(id)
        ]);
        return json({ deleted: true, unlinked: cnt ? cnt.n : 0 });
      }

      /* gallery */
      if (route === '/admin/gallery' && method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.dataUrl || ''));
        if (!m) return bad('صيغة الصورة غير مدعومة');
        if (m[2].length > 900000) return bad('الصورة كبيرة جدًا — جرّب صورة أصغر');
        const id = randHex(12);
        const s = await env.DB.prepare('SELECT COALESCE(MAX(sort),-1)+1 AS s FROM gallery').first();
        const woodId = b.wood_id ? Number(b.wood_id) : null;
        await env.DB.batch([
          env.DB.prepare('INSERT INTO images(id,mime,data,size,created_at) VALUES(?,?,?,?,?)').bind(id, m[1], m[2], m[2].length, now()),
          env.DB.prepare('INSERT INTO gallery(title,category,wood_id,src,sort,created_at) VALUES(?,?,?,?,?,?)')
            .bind(String(b.title || 'شغل من الورشة').slice(0, 120), String(b.category || 'عام').slice(0, 40), woodId, '/api/img/' + id, s.s, now())
        ]);
        return json({ ok: true, id });
      }
      if (seg[1] === 'gallery' && seg[2] && method === 'PATCH') {
        const id = Number(seg[2]);
        const b = await request.json().catch(() => ({}));
        const sets = [], vals = [];
        if (b.title !== undefined) { sets.push('title=?'); vals.push(String(b.title).slice(0, 120)); }
        if (b.category !== undefined) { sets.push('category=?'); vals.push(String(b.category).slice(0, 40)); }
        if (b.wood_id !== undefined) { sets.push('wood_id=?'); vals.push(b.wood_id ? Number(b.wood_id) : null); }
        if (b.sort !== undefined) { sets.push('sort=?'); vals.push(Number(b.sort)); }
        if (!sets.length) return bad('مفيش تعديل');
        vals.push(id);
        await env.DB.prepare('UPDATE gallery SET ' + sets.join(',') + ' WHERE id=?').bind(...vals).run();
        return json({ ok: true });
      }
      if (seg[1] === 'gallery' && seg[2] && method === 'DELETE') {
        const id = Number(seg[2]);
        const row = await env.DB.prepare('SELECT src FROM gallery WHERE id=?').bind(id).first();
        const stmts = [env.DB.prepare('DELETE FROM gallery WHERE id=?').bind(id)];
        if (row && row.src && row.src.indexOf('/api/img/') === 0) {
          stmts.push(env.DB.prepare('DELETE FROM images WHERE id=?').bind(row.src.slice(9)));
        }
        await env.DB.batch(stmts);
        return json({ deleted: true });
      }
    }

    return bad('المسار مش موجود: ' + route, 404);
  } catch (e) {
    return json({ error: 'خطأ في السيرفر: ' + (e && e.message ? e.message : String(e)) }, 500);
  }
}
