/* فواتيري — تطبيق فواتير بسيط (PWA) */
'use strict';

var KEY = 'fawatery.v1';
var DEFAULT_SELLERS = ['يوسف', 'أ. هاني', 'محمد'];
var DEFAULT_SUMMARY_PHONE = '01032183708';
var SB_URL = 'https://jwckerbvymiybvdlylkx.supabase.co';
var SB_KEY = 'sb_publishable_EKlH1gmAr5JsK3w4pV1vOQ_xXyEV14c';
var SYNC_EVERY_MS = 60000;
var SYNC = { syncing: false, error: '' };
var CURRENCY = 'ج.م';
var FONT = 'system-ui, -apple-system, "Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif';

var S = loadState();

/* ---------- session ---------- */
var SESSION_KEY = 'fawatery.session.v1';
var session = loadSession();

function loadSession() {
  try {
    var raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    var d = JSON.parse(raw);
    if (!d || !d.access_token) return null;
    return d;
  } catch (e) { return null; }
}

function saveSession(v) {
  try {
    if (v) localStorage.setItem(SESSION_KEY, JSON.stringify(v));
    else localStorage.removeItem(SESSION_KEY);
  } catch (e) {}
}

function sessionEmail() { return session && session.email ? session.email : ''; }

function signIn(email, password) {
  return fetch(SB_URL + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { 'apikey': SB_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email, password: password }),
    cache: 'no-store'
  }).then(function (res) {
    return res.json().then(function (j) {
      if (!res.ok) {
        var msg = (j && (j.error_description || j.msg || j.message || j.error)) || ('login ' + res.status);
        throw new Error(msg);
      }
      return j;
    });
  }).then(function (j) {
    session = {
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      expires_at: Date.now() + ((Number(j.expires_in) || 3600) * 1000),
      email: (j.user && j.user.email) || email,
      user_id: (j.user && j.user.id) || ''
    };
    saveSession(session);
    return session;
  });
}

function authError(msg) {
  var e = new Error(msg);
  e.authFailed = true;
  return e;
}

function refreshSession() {
  if (!session || !session.refresh_token) return Promise.reject(authError('no session'));
  return fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    headers: { 'apikey': SB_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
    cache: 'no-store'
  }).then(function (res) {
    return res.json().then(function (j) {
      if (!res.ok || !j.access_token) {
        throw authError('refresh failed ' + res.status);
      }
      return j;
    });
  }).then(function (j) {
    session = {
      access_token: j.access_token,
      refresh_token: j.refresh_token || session.refresh_token,
      expires_at: Date.now() + ((Number(j.expires_in) || 3600) * 1000),
      email: (j.user && j.user.email) || session.email,
      user_id: (j.user && j.user.id) || session.user_id
    };
    saveSession(session);
    return session;
  });
}

function ensureToken() {
  if (!session) return Promise.reject(new Error('unauth'));
  if (!session.expires_at || Date.now() < session.expires_at - 60000) return Promise.resolve(session.access_token);
  if (!navigator.onLine) return Promise.resolve(session.access_token);
  return refreshSession().then(function (s) { return s.access_token; }).catch(function (e) {
    if (e && e.authFailed) forceSignOut();
    throw e;
  });
}

function apiFetch(path, opts, retried) {
  opts = opts || {};
  return ensureToken().then(function (token) {
    var headers = { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + token };
    var extra = opts.headers || {};
    for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) headers[k] = extra[k];
    return fetch(SB_URL + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body,
      cache: 'no-store'
    });
  }).then(function (res) {
    if (res.status === 401 && !retried) {
      return refreshSession().then(function () {
        return apiFetch(path, opts, true);
      }).catch(function (e) {
        if (e && e.authFailed) forceSignOut();
        throw e;
      });
    }
    return res;
  });
}

function forceSignOut() {
  session = null;
  saveSession(null);
  renderSyncStatus();
  if (appStarted) { toast('الجلسة انتهت. شغال من غير مزامنة دلوقتي'); bootApp(); }
  else showLogin();
}
var current = null;      // الفاتورة المعروضة
var currentImg = null;   // dataURL للفاتورة
var sumImg = null;       // dataURL للملخص
var deferredPrompt = null;

/* ---------- state ---------- */
function blankState() {
  return { shop: '', phone: '', summaryPhone: DEFAULT_SUMMARY_PHONE,
           sellers: DEFAULT_SELLERS.slice(), lastSeller: DEFAULT_SELLERS[0],
           invoices: [], batch: 0, seq: 0,
           redeemed: {}, alerted: {},
           sync: { lastSync: 0 }, queue: [], tombstones: {} };
}

function normalize(d) {
  var s = blankState();
  if (!d || typeof d !== 'object') return s;
  s.shop = typeof d.shop === 'string' ? d.shop : '';
  s.phone = typeof d.phone === 'string' ? d.phone : '';
  s.invoices = Array.isArray(d.invoices) ? d.invoices.map(normalizeInvoice) : [];
  s.batch = typeof d.batch === 'number' ? d.batch : 0;
  s.seq = typeof d.seq === 'number' ? d.seq : s.invoices.length;
  if (Array.isArray(d.sellers) && d.sellers.length) s.sellers = d.sellers;
  if (typeof d.lastSeller === 'string' && d.lastSeller) s.lastSeller = d.lastSeller;
  if (typeof d.summaryPhone === 'string' && d.summaryPhone) s.summaryPhone = d.summaryPhone;
  if (d.sync && typeof d.sync.lastSync === 'number') s.sync.lastSync = d.sync.lastSync;
  if (Array.isArray(d.queue)) s.queue = d.queue.filter(function (x) { return typeof x === 'string'; });
  if (d.tombstones && typeof d.tombstones === 'object') s.tombstones = d.tombstones;
  if (d.redeemed && typeof d.redeemed === 'object') s.redeemed = d.redeemed;
  if (d.alerted && typeof d.alerted === 'object') s.alerted = d.alerted;
  return s;
}

function normalizeInvoice(v) {
  v = v || {};
  var items = Array.isArray(v.items) ? v.items.map(function (it) {
    return { name: String(it && it.name || ''), price: Number(it && it.price) || 0, qty: Number(it && it.qty) || 1 };
  }) : [];
  return {
    id: String(v.id || ('inv' + Date.now() + Math.floor(Math.random() * 999))),
    no: Number(v.no) || 0,
    customer: String(v.customer || ''),
    cphone: String(v.cphone || ''),
    items: items,
    total: Number(v.total) || items.reduce(function (a, it) { return a + it.price * it.qty; }, 0),
    mfg: Number(v.mfg) || 0,
    ts: Number(v.ts) || Date.now(),
    seller: String(v.seller || ''),
    shop: String(v.shop || ''),
    sphone: String(v.sphone || ''),
    updated_at: Number(v.updated_at) || Number(v.ts) || Date.now()
  };
}

function loadState() {
  try {
    var raw = localStorage.getItem(KEY);
    if (!raw) return blankState();
    return normalize(JSON.parse(raw));
  } catch (e) { return blankState(); }
}

function saveState() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('مش قادر يحفظ على الجهاز'); }
  idbSet('state', S).catch(function () {});
}

/* ---------- IndexedDB mirror ---------- */
var DB_NAME = 'fawatery';
var DB_STORE = 'kv';
var dbPromise = null;

function idbOpen() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(function (resolve, reject) {
    if (!window.indexedDB) { reject(new Error('no idb')); return; }
    var req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
  return dbPromise;
}

function idbSet(key, val) {
  return idbOpen().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(val, key);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error); };
    });
  });
}

function idbGet(key) {
  return idbOpen().then(function (db) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(DB_STORE, 'readonly');
      var r = tx.objectStore(DB_STORE).get(key);
      r.onsuccess = function () { resolve(r.result || null); };
      r.onerror = function () { reject(r.error); };
    });
  });
}

function askPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  } catch (e) {}
}

/* ---------- helpers ---------- */
var nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

function money(n) { return nf.format(Math.round((Number(n) || 0) * 100) / 100) + ' ' + CURRENCY; }

function toNum(v) {
  if (typeof v === 'number') return v;
  var s = String(v == null ? '' : v).trim();
  s = s.replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); });
  s = s.replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); });
  s = s.replace(/[^\d.\-]/g, '');
  var n = parseFloat(s);
  return isFinite(n) ? n : 0;
}

function waNumber(p) {
  var d = String(p || '').replace(/[^\d]/g, '');
  if (!d) return '';
  if (d.indexOf('00') === 0) d = d.slice(2);
  if (d.charAt(0) === '0') d = '20' + d.slice(1);
  return d;
}

function arDate(ts) {
  var d = new Date(ts);
  var days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  var months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  return days[d.getDay()] + ' ' + d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
}
function shortDate(ts) {
  var d = new Date(ts);
  var p = function (x) { return (x < 10 ? '0' : '') + x; };
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear();
}
function timeStr(ts) {
  var d = new Date(ts);
  var p = function (x) { return (x < 10 ? '0' : '') + x; };
  return p(d.getHours()) + ':' + p(d.getMinutes());
}

var toastTimer = null;
function toast(msg) {
  var box = document.querySelector('#toast div');
  if (!box) return;
  box.textContent = msg;
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { box.classList.remove('show'); }, 2600);
}

function $(sel) { return document.querySelector(sel); }
function $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

/* ---------- screens ---------- */
var SCREENS = ['setup', 'week', 'home', 'stats', 'form', 'invoice', 'summary', 'print', 'cust', 'settings'];

var currentScreen = 'setup';

function show(name) {
  currentScreen = name;
  SCREENS.forEach(function (n) {
    var el = document.getElementById('s-' + n);
    if (el) el.hidden = (n !== name);
  });
  $('#topbar').hidden = (name === 'setup');
  if (name !== 'form') hideCustAC();
  window.scrollTo(0, 0);
}

/* ---------- home ---------- */
function renderHome() {
  var b = Math.min(S.batch || 0, S.invoices.length);
  var pct = b > 0 ? 1 : 0;
  var circ = 2 * Math.PI * 27;
  var fg = $('#ring-fg');
  fg.setAttribute('stroke-dasharray', String(circ));
  fg.setAttribute('stroke-dashoffset', String(circ * (1 - pct)));
  $('#ring-txt').textContent = String(b);

  if (b === 0) {
    $('#batch-title').textContent = 'لسه مفيش فواتير في الملخص';
    $('#batch-sub').textContent = 'الملخص بيلم كل فواتيرك لحد ما تبدأ ملخص جديد';
  } else {
    var sumTotal = batchInvoices().reduce(function (x, i) { return x + (Number(i.total) || 0); }, 0);
    $('#batch-title').textContent = invoicesWord(b) + ' في الملخص';
    $('#batch-sub').textContent = 'إجمالي الملخص ' + money(sumTotal);
  }

  $('#btn-summary').hidden = !(b >= 2);

  var list = S.invoices.slice(-8).reverse();
  var html = list.map(function (inv) {
    var items = inv.items.length;
    return '<div class="inv" data-id="' + inv.id + '">' +
      '<div class="no">' + inv.no + '</div>' +
      '<div class="who"><b>' + esc(inv.customer) + '</b><small>' + esc(inv.items[0].name) +
      (items > 1 ? ' +' + (items - 1) : '') + ' · ' + timeStr(inv.ts) + '</small></div>' +
      '<div class="amt">' + money(inv.total) + '</div></div>';
  }).join('');
  $('#inv-list').innerHTML = html;
  $('#empty-hint').hidden = S.invoices.length > 0;
  var n = S.invoices.length;
  $('#count-all').textContent = n ? n + (n >= 3 && n <= 10 ? ' فواتير' : ' فاتورة') : '';

  $$('#inv-list .inv').forEach(function (el) {
    el.addEventListener('click', function () { openInvoice(el.getAttribute('data-id')); });
  });

  renderBrand();
}

function renderBrand() {
  var t = $('#shop-title');
  if (t) t.textContent = 'فواتير المعرض';
  var sub = $('#shop-sub');
  if (sub) sub.textContent = S.shop || S.phone || '';
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* ---------- open an existing invoice ---------- */
function findInvoice(id) {
  for (var i = 0; i < S.invoices.length; i++) if (S.invoices[i].id === id) return S.invoices[i];
  return null;
}

function openInvoice(id) {
  var inv = findInvoice(id);
  if (!inv) { toast('الفاتورة مش موجودة'); return; }
  current = inv;
  currentImg = renderInvoice(inv);
  $('#invoice-img').src = currentImg;
  show('invoice');
}

/* ---------- weekly summary ---------- */
var WEEK_DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
var weekOffset = 0;          // 0 = الأسبوع الحالي

function startOfDay(d) {
  var x = new Date(d.getTime());
  x.setHours(0, 0, 0, 0);
  return x;
}

/* أول يوم في الأسبوع = السبت */
function weekStartFor(base) {
  var d = startOfDay(base);
  d.setDate(d.getDate() - ((d.getDay() + 1) % 7));
  return d;
}

function weekBounds(offset) {
  var start = weekStartFor(new Date());
  start.setDate(start.getDate() + (offset || 0) * 7);
  var end = new Date(start.getTime());
  end.setDate(end.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return { start: start, end: end };
}

function invoicesWord(n) {
  if (n === 1) return 'فاتورة واحدة';
  if (n === 2) return 'فاتورتين';
  if (n >= 3 && n <= 10) return n + ' فواتير';
  return n + ' فاتورة';
}

function renderWeek() {
  var b = weekBounds(weekOffset);
  var todayTs = startOfDay(new Date()).getTime();
  var s0 = b.start.getTime();
  var e0 = b.end.getTime();
  var days = [];
  for (var i = 0; i < 7; i++) {
    var ds = new Date(s0);
    ds.setDate(ds.getDate() + i);
    var de = new Date(ds.getTime());
    de.setDate(de.getDate() + 1);
    days.push({ from: ds.getTime(), to: de.getTime(), name: WEEK_DAYS[i], day: ds.getDate(),
                count: 0, total: 0, today: ds.getTime() === todayTs });
  }

  var count = 0, total = 0;
  S.invoices.forEach(function (inv) {
    var ts = Number(inv.ts) || 0;
    if (ts < s0 || ts > e0) return;
    var amt = Number(inv.total) || 0;
    count++;
    total += amt;
    for (var j = 0; j < days.length; j++) {
      if (ts >= days[j].from && ts < days[j].to) {
        days[j].count++;
        days[j].total += amt;
        break;
      }
    }
  });

  var span = '<span dir="ltr" style="unicode-bidi:isolate">' +
    shortDate(b.start.getTime()) + ' — ' + shortDate(b.end.getTime()) + '</span>';
  $('#week-range').innerHTML = (weekOffset === 0 ? 'الأسبوع الحالي · ' : '') + span;
  $('#week-total').textContent = money(total);
  $('#week-count').textContent = count ? invoicesWord(count) + ' في الأسبوع' : 'مفيش فواتير في الأسبوع ده';

  $('#week-days').innerHTML = days.map(function (d) {
    var cls = 'day' + (d.today ? ' today' : '') + (d.count ? '' : ' zero');
    return '<div class="' + cls + '">' +
      '<span class="dn">' + d.name + ' ' + d.day + (d.today ? '<span class="tag">النهارده</span>' : '') + '</span>' +
      '<span class="dc">' + d.count + '</span>' +
      '<b class="da">' + (d.count ? money(d.total) : '—') + '</b></div>';
  }).join('');

  var next = $('#btn-week-next');
  if (next) next.disabled = weekOffset >= 0;
  var chip = $('#btn-sync-chip');
  if (chip) chip.hidden = !!session;
  renderBrand();
}

/* ---------- stats ---------- */
var statsPeriod = 'day';
var ST_LABEL = { day: 'مبيعات اليوم', week: 'مبيعات الأسبوع', month: 'مبيعات الشهر', year: 'مبيعات السنة', all: 'مبيعات كل الفترة' };
var ST_SHORT = ['س', 'ح', 'ن', 'ث', 'ر', 'خ', 'ج'];

function stBounds(p) {
  var now = new Date();
  var from, to;
  if (p === 'day') {
    from = startOfDay(now); to = new Date(from.getTime()); to.setHours(23, 59, 59, 999);
  } else if (p === 'week') {
    from = weekStartFor(now); to = new Date(from.getTime()); to.setDate(to.getDate() + 6); to.setHours(23, 59, 59, 999);
  } else if (p === 'month') {
    from = new Date(now.getFullYear(), now.getMonth(), 1);
    to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  } else if (p === 'year') {
    from = new Date(now.getFullYear(), 0, 1);
    to = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
  } else {
    from = new Date(2000, 0, 1); to = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
  }
  return { from: from.getTime(), to: to.getTime(), d1: from, d2: to };
}

function stBuckets(p, b) {
  var out = [], i, d;
  if (p === 'day') {
    var labs = ['12ص', '4ص', '8ص', '12م', '4م', '8م'];
    for (i = 0; i < 6; i++) {
      d = new Date(b.d1.getTime()); d.setHours(i * 4, 0, 0, 0);
      var e = new Date(d.getTime()); e.setHours(i * 4 + 4, 0, 0, 0);
      out.push({ label: labs[i], from: d.getTime(), to: e.getTime() });
    }
    return out;
  }
  if (p === 'week') {
    for (i = 0; i < 7; i++) {
      d = new Date(b.d1.getTime()); d.setDate(d.getDate() + i);
      var e2 = new Date(d.getTime()); e2.setDate(e2.getDate() + 1);
      out.push({ label: ST_SHORT[i], from: d.getTime(), to: e2.getTime() });
    }
    return out;
  }
  if (p === 'month') {
    var last = b.d2.getDate();
    for (var start = 1; start <= last; start += 7) {
      d = new Date(b.d1.getFullYear(), b.d1.getMonth(), start);
      var en = new Date(b.d1.getFullYear(), b.d1.getMonth(), Math.min(start + 7, last + 1));
      out.push({ label: String(start), from: d.getTime(), to: en.getTime() });
    }
    return out;
  }
  if (p === 'year') {
    for (i = 0; i < 12; i++) {
      d = new Date(b.d1.getFullYear(), i, 1);
      var e3 = new Date(b.d1.getFullYear(), i + 1, 1);
      out.push({ label: String(i + 1), from: d.getTime(), to: e3.getTime() });
    }
    return out;
  }
  var years = {};
  S.invoices.forEach(function (inv) { years[new Date(Number(inv.ts) || 0).getFullYear()] = 1; });
  var ys = Object.keys(years).map(Number).sort(function (a, c) { return a - c; });
  if (!ys.length) ys = [new Date().getFullYear()];
  ys.forEach(function (y) {
    out.push({ label: String(y), from: new Date(y, 0, 1).getTime(), to: new Date(y + 1, 0, 1).getTime() });
  });
  return out;
}

function renderStats() {
  var b = stBounds(statsPeriod);
  var count = 0, total = 0, mfgTotal = 0, prods = {}, keys = [];
  S.invoices.forEach(function (inv) {
    var ts = Number(inv.ts) || 0;
    if (ts < b.from || ts > b.to) return;
    count++;
    total += grand(inv);
    mfgTotal += mfgOf(inv);
    (inv.items || []).forEach(function (it) {
      var n = String(it && it.name || '').trim();
      if (!n) return;
      var k = normName(n);
      if (!prods[k]) { prods[k] = { name: n, qty: 0, amount: 0 }; keys.push(k); }
      prods[k].qty += Number(it.qty) || 0;
      prods[k].amount += (Number(it.price) || 0) * (Number(it.qty) || 0);
    });
  });
  var tops = keys.map(function (k) { return prods[k]; })
    .sort(function (x, y) { return y.amount - x.amount; });

  /* المقارنة بالفترة اللي قبلها */
  var prevSpan = Math.max(1, b.to - b.from);
  var prevTotal = S.invoices.reduce(function (acc, inv) {
    var ts = Number(inv.ts) || 0;
    return (ts >= b.from - prevSpan && ts < b.from) ? acc + grand(inv) : acc;
  }, 0);
  var dEl = $('#st-delta');
  if (dEl) {
    if (!prevTotal) { dEl.hidden = true; }
    else {
      var dp = (total - prevTotal) / prevTotal * 100;
      dEl.hidden = false;
      dEl.className = 'st-delta ' + (dp >= 0 ? 'up' : 'down');
      dEl.textContent = (dp >= 0 ? '▲ ' : '▼ ') + nf.format(Math.abs(Math.round(dp))) + '%';
    }
  }
  var spEl = $('#st-split');
  if (spEl) spEl.textContent = mfgTotal > 0 ? ('بضاعة ' + money(total - mfgTotal) + ' · مصنعية ' + money(mfgTotal)) : '';

  $('#st-label').textContent = ST_LABEL[statsPeriod] || 'المبيعات';
  $('#st-total').textContent = money(total);
  $('#st-count').textContent = String(count);
  $('#st-avg').textContent = count ? money(total / count) : money(0);
  $('#st-best').textContent = tops.length ? (tops[0].name + ' × ' + nf.format(tops[0].qty)) : '—';
  var subEl = $('#st-sub');
  if (!count) subEl.textContent = '';
  else if (statsPeriod === 'day') subEl.textContent = invoicesWord(count) + ' النهارده · ' + shortDate(b.from);
  else if (statsPeriod === 'all') subEl.textContent = invoicesWord(count) + ' من أول ما بدأت';
  else subEl.innerHTML = esc(invoicesWord(count)) + '<span style="display:block;direction:ltr;unicode-bidi:isolate;margin-top:3px;opacity:.85">' +
    shortDate(b.from) + ' — ' + shortDate(b.to) + '</span>';

  var buckets = stBuckets(statsPeriod, b);
  buckets.forEach(function (bk) {
    bk.value = 0;
    S.invoices.forEach(function (inv) {
      var ts = Number(inv.ts) || 0;
      if (ts >= bk.from && ts < bk.to) bk.value += grand(inv);
    });
  });
  var max = buckets.reduce(function (m, bk) { return Math.max(m, bk.value); }, 0);
  var todayTs = startOfDay(new Date()).getTime();
  $('#st-chart').innerHTML = buckets.map(function (bk) {
    var pct = max > 0 ? Math.max(3, Math.round((bk.value / max) * 100)) : 3;
    var cls = 'bar' + (bk.value > 0 ? '' : ' zero');
    if (statsPeriod === 'day') cls += ' on';
    else if (bk.from <= todayTs && todayTs < bk.to) cls += ' on';
    return '<div class="' + cls + '" style="height:' + pct + '%" title="' + esc(money(bk.value)) + '"></div>';
  }).join('');
  $('#st-chart-x').innerHTML = buckets.map(function (bk) {
    return '<span>' + esc(bk.label) + '</span>';
  }).join('');

  var t3 = tops.slice(0, 3);
  $('#st-tops').innerHTML = t3.map(function (p, i) {
    return '<div class="top-row"><i>' + (i + 1) + '</i><span class="tn">' + esc(p.name) + '</span>' +
      '<span class="tv">' + esc(money(p.amount)) + '</span></div>';
  }).join('');
  $('#st-tops-card').hidden = !t3.length;
  $('#st-empty').hidden = count > 0;
  $$('#st-tabs .chip').forEach(function (c) {
    c.classList.toggle('on', c.getAttribute('data-p') === statsPeriod);
  });
}

function openStats(p) {
  if (p) statsPeriod = p;
  renderStats();
  show('stats');
}

/* ---------- customer autocomplete ---------- */
var AC_LIMIT = 6;
var acList = [];

function normName(s) {
  return String(s == null ? '' : s)
    .replace(/\u0640/g, '')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/* كل عميل محفوظ في الفواتير، ومعاه أحدث اسم وأحدث رقم ليه */
function customerIndex() {
  var map = {}, keys = [];
  S.invoices.forEach(function (inv) {
    var name = String(inv.customer || '').trim();
    var k = normName(name);
    if (!k) return;
    var ts = Number(inv.ts) || 0;
    var rec = map[k];
    if (!rec) {
      map[k] = { key: k, name: name, ts: ts, phone: String(inv.cphone || ''), count: 1 };
      keys.push(k);
      return;
    }
    rec.count++;
    if (ts >= rec.ts) {
      rec.ts = ts;
      rec.name = name;
      if (inv.cphone) rec.phone = String(inv.cphone);
    } else if (!rec.phone && inv.cphone) {
      rec.phone = String(inv.cphone);
    }
  });
  var out = keys.map(function (k) { return map[k]; });
  out.sort(function (a, b) { return b.ts - a.ts; });
  return out;
}

function customerMatches(q) {
  var all = customerIndex();
  var nq = normName(q);
  if (!nq) return all.slice(0, AC_LIMIT);
  var starts = [], inside = [];
  all.forEach(function (c) {
    var n = normName(c.name);
    if (n.indexOf(nq) === 0) starts.push(c);
    else if (n.indexOf(nq) !== -1) inside.push(c);
  });
  return starts.concat(inside).slice(0, AC_LIMIT);
}

function hideCustAC() {
  var p = $('#cust-ac');
  if (!p) return;
  p.hidden = true;
  p.innerHTML = '';
  acList = [];
}

function positionCustAC() {
  var input = $('#f-customer'), panel = $('#cust-ac');
  if (!input || !panel) return;
  var r = input.getBoundingClientRect();
  var vw = window.innerWidth || document.documentElement.clientWidth;
  var vh = window.innerHeight || document.documentElement.clientHeight;
  var w = Math.min(Math.max(r.width, 250), vw - 24);
  panel.style.width = Math.round(w) + 'px';
  panel.style.right = Math.max(12, Math.round(vw - r.right)) + 'px';
  panel.style.left = 'auto';
  var h = panel.offsetHeight || 200;
  var top = Math.round(r.bottom + 6);
  if (top + h > vh - 12 && r.top > h + 12) top = Math.round(r.top - h - 6);
  panel.style.top = top + 'px';
}

function renderCustAC() {
  var input = $('#f-customer'), panel = $('#cust-ac');
  if (!input || !panel) return;
  if (!input.value.trim()) { hideCustAC(); return; }
  acList = customerMatches(input.value);
  if (!acList.length) { hideCustAC(); return; }
  panel.innerHTML = acList.map(function (c, i) {
    return '<button type="button" class="ac-item" data-i="' + i + '">' +
      '<span class="an">' + esc(c.name) + '</span>' +
      (c.phone ? '<small>' + esc(c.phone) + '</small>' : '') +
      '</button>';
  }).join('');
  panel.hidden = false;
  positionCustAC();
}

function pickCustomer(i) {
  var c = acList[i];
  if (!c) return;
  var nameEl = $('#f-customer'), phoneEl = $('#f-phone');
  if (nameEl) nameEl.value = c.name;
  if (phoneEl && c.phone) phoneEl.value = c.phone;
  hideCustAC();
  if (phoneEl && c.phone) phoneEl.blur();
}

/* ---------- form ---------- */
var itemCount = 0;
var editing = null;

function addItemRow(data) {
  itemCount++;
  var id = 'it' + itemCount;
  var row = document.createElement('div');
  row.className = 'item-row';
  row.setAttribute('data-id', id);
  row.innerHTML =
    '<input class="name" placeholder="اسم الصنف" autocomplete="off" value="' + esc(data && data.name || '') + '">' +
    '<div class="item-sub">' +
      '<label class="mini"><span>السعر</span>' +
        '<input class="price" inputmode="decimal" placeholder="0" value="' + (data && data.price ? data.price : '') + '"></label>' +
      '<label class="mini"><span>الكمية</span>' +
        '<input class="qty" inputmode="numeric" placeholder="1" value="' + (data && data.qty ? data.qty : '1') + '"></label>' +
      '<button class="del" type="button" aria-label="مسح الصنف" title="مسح الصنف">✕</button>' +
    '</div>';
  $('#items').appendChild(row);
  row.querySelector('.del').addEventListener('click', function () {
    var allRows = $$('#items .item-row');
    if (allRows.length > 1 && row === allRows[allRows.length - 1] && rowIsBlank(row)) {
      toast('السطر الأخير فاضي، اكتب فيه');
      return;
    }
    if ($$('#items .item-row').length <= 1) {
      row.querySelectorAll('input').forEach(function (inp) {
        inp.value = inp.classList.contains('qty') ? '1' : '';
      });
      recalcTotal();
      toast('امسحنا الصنف. اكتب صنف جديد');
      return;
    }
    row.remove();
    recalcTotal();
    ensureTrailingRow();
  });
  row.querySelectorAll('input').forEach(function (inp) {
    inp.addEventListener('input', function () {
      recalcTotal();
      scheduleTrailingRow();
    });
  });
  recalcTotal();
  return row;
}

function readRow(row) {
  var name = row.querySelector('.name').value.trim();
  var price = toNum(row.querySelector('.price').value);
  var qty = toNum(row.querySelector('.qty').value) || 1;
  return { name: name, price: price, qty: qty };
}

function rowIsBlank(row) {
  var it = readRow(row);
  var qtyRaw = row.querySelector('.qty').value.trim();
  return !it.name && it.price <= 0 && (qtyRaw === '' || it.qty === 1);
}

/* بنقرا الأصناف من غير سطور فاضية في الآخر */
function readItems() {
  var items = $$('#items .item-row').map(readRow);
  while (items.length && !items[items.length - 1].name && items[items.length - 1].price <= 0) items.pop();
  return items;
}

var PTS_PER_100 = 5, PTS_TARGET = 500;

function normPhone(p) { return String(p || '').replace(/[^0-9]/g, ''); }
function custKey(inv) { return normPhone(inv && inv.cphone) || ('n:' + String(inv && inv.customer || '')); }
function ptsOf(inv) { return grand(inv) / 100 * PTS_PER_100; }
function roundPts(n) { return Math.round((Number(n) || 0) * 10) / 10; }

function earnedPoints(key) {
  return S.invoices.reduce(function (a, inv) { return custKey(inv) === key ? a + ptsOf(inv) : a; }, 0);
}
function balancePoints(key) {
  var b = earnedPoints(key) - (Number(S.redeemed && S.redeemed[key]) || 0);
  return b > 0 ? b : 0;
}
function resetPoints(key) {
  S.redeemed = S.redeemed || {};
  S.redeemed[key] = roundPts(earnedPoints(key));
  S.alerted = S.alerted || {};
  delete S.alerted[key];
  saveState();
}

function mfgOf(inv) { return Math.max(0, Number(inv && inv.mfg) || 0); }
function grand(inv) { return (Number(inv && inv.total) || 0) + mfgOf(inv); }

function readMfg() {
  var el = $('#f-mfg');
  if (!el) return 0;
  var v = toNum(el.value);
  return v > 0 ? v : 0;
}

function recalcTotal() {
  var total = readItems().reduce(function (a, it) { return a + it.price * it.qty; }, 0);
  var mfg = readMfg();
  var sub = $('#f-sub'), mrow = $('#f-mfg-row'), mout = $('#f-mfg-out'), gt = $('#f-total');
  if (sub) sub.textContent = money(total);
  if (mout) mout.textContent = money(mfg);
  if (mrow) mrow.hidden = !(mfg > 0);
  if (gt) gt.textContent = money(total + mfg);
  return total + mfg;
}

/* سطر جديد بييجي لوحده: أول ما تكتب في آخر سطر بنزود سطر فاضي بعده.
   مش بنلمس أي input ولا بنعيد رسمهم، فالمؤشر بيفضل مكانه وهو بيكتب. */
var trailingTimer = null;

function ensureTrailingRow() {
  var box = $('#items');
  if (!box) return;
  var rows = $$('#items .item-row');
  if (!rows.length) { addItemRow({ name: '', price: '', qty: 1 }); return; }
  if (rowIsBlank(rows[rows.length - 1])) return;
  addItemRow({ name: '', price: '', qty: 1 });
}

function scheduleTrailingRow() {
  if (trailingTimer) return;
  trailingTimer = setTimeout(function () {
    trailingTimer = null;
    ensureTrailingRow();
  }, 0);
}

function renderSellerChips() {
  var box = $('#seller-chips');
  if (!box) return;
  if (!S.sellers || !S.sellers.length) S.sellers = DEFAULT_SELLERS.slice();
  if (!S.lastSeller || S.sellers.indexOf(S.lastSeller) === -1) S.lastSeller = S.sellers[0];
  box.innerHTML = S.sellers.map(function (n) {
    return '<button type="button" class="chip' + (n === S.lastSeller ? ' on' : '') + '" data-name="' + esc(n) + '">' + esc(n) + '</button>';
  }).join('');
}

function customersList() {
  var map = {};
  S.invoices.forEach(function (inv) {
    var k = custKey(inv);
    if (!k) return;
    if (!map[k]) map[k] = { key: k, name: inv.customer || 'عميل', phone: normPhone(inv.cphone), last: 0, count: 0 };
    if (inv.customer) map[k].name = inv.customer;
    map[k].last = Math.max(map[k].last, Number(inv.ts) || 0);
    map[k].count++;
  });
  return Object.keys(map).map(function (k) {
    var c = map[k];
    c.points = balancePoints(k);
    return c;
  }).sort(function (x, y) { return y.points - x.points || y.last - x.last; });
}

function renderCustomers() {
  var list = customersList();
  var box = $('#cust-list');
  if (!box) return;
  box.innerHTML = list.map(function (c) {
    var pct = Math.min(100, c.points / PTS_TARGET * 100);
    var hit = c.points >= PTS_TARGET;
    return '<div class="cust-row' + (hit ? ' hit' : '') + '">' +
      '<div class="cust-top"><span class="cust-name">' + esc(c.name) +
      (hit ? '<span class="cust-badge">مكافأة جاهزة</span>' : '') + '</span>' +
      '<span class="cust-pts"><b>' + esc(nf.format(roundPts(c.points))) + '</b> من ' + PTS_TARGET + '</span></div>' +
      '<div class="pts-bar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="cust-meta"><span>' + esc(invoicesWord(c.count)) + ' · ' + esc(c.phone || 'بدون رقم') + '</span>' +
      '<button class="cust-reset" type="button" data-reset="' + esc(c.key) + '">صفّر النقط</button></div>' +
      '</div>';
  }).join('');
  $('#cust-card').hidden = !list.length;
  $('#cust-empty').hidden = list.length > 0;
  var hitCount = list.filter(function (c) { return c.points >= PTS_TARGET; }).length;
  var btn = $('#btn-form-cust');
  if (btn) btn.textContent = 'العملاء والنقط' + (hitCount ? ' (' + hitCount + ')' : '');
}

function openCustomers() { renderCustomers(); show('cust'); }

function renderFormPoints() {
  var box = $('#f-pts');
  if (!box) return;
  var phone = $('#f-phone') ? $('#f-phone').value.trim() : '';
  var name = $('#f-customer') ? $('#f-customer').value.trim() : '';
  var key = normPhone(phone) || (name ? 'n:' + name : '');
  if (!key) { box.hidden = true; return; }
  box.hidden = false;
  var bal = balancePoints(key);
  var pct = Math.min(100, bal / PTS_TARGET * 100);
  var last = S.invoices.filter(function (inv) { return custKey(inv) === key; })
    .sort(function (x, y) { return y.ts - x.ts; })[0];
  var who = (last && last.customer) || name || 'العميل';
  $('#f-pts-name').textContent = 'نقط ' + who;
  $('#f-pts-val').textContent = nf.format(roundPts(bal)) + ' من ' + PTS_TARGET;
  $('#f-pts-bar').style.width = pct + '%';
  $('#f-pts-sub').textContent = bal >= PTS_TARGET
    ? 'وصل ' + PTS_TARGET + ' نقطة — اديله المكافأة وصفّر النقط'
    : nf.format(roundPts(PTS_TARGET - bal)) + ' نقطة باقية للمكافأة';
  box.classList.toggle('hit', bal >= PTS_TARGET);
}

function openForm(inv) {
  if (inv && inv.id === undefined) inv = null;   // ignore a click event passed by mistake
  editing = inv ? inv.id : null;
  $('#items').innerHTML = '';
  itemCount = 0;
  $('#f-customer').value = inv ? inv.customer : '';
  $('#f-phone').value = inv ? inv.cphone : '';
  if ($('#f-mfg')) $('#f-mfg').value = inv && mfgOf(inv) ? String(mfgOf(inv)) : '';
  if (inv && inv.seller && (S.sellers || []).indexOf(inv.seller) !== -1) S.lastSeller = inv.seller;
  hideCustAC();
  var lines = (inv && inv.items && inv.items.length) ? inv.items : [{ name: '', price: '', qty: 1 }];
  lines.forEach(function (it) { addItemRow(it); });
  ensureTrailingRow();
  $('#form-title').textContent = inv ? 'تعديل الفاتورة' : 'فاتورة جديدة';
  $('#form-submit').textContent = inv ? 'احفظ التعديل' : 'اعمل الفاتورة';
  renderSellerChips();
  recalcTotal();
  renderFormPoints();
  show('form');
  if (!inv) setTimeout(function () { $('#f-customer').focus(); }, 120);
}

/* ---------- canvas drawing ---------- */
function roundRect(ctx, x, y, w, h, r) {
  var rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function setFont(ctx, weight, size) { ctx.font = weight + ' ' + size + 'px ' + FONT; }

function fitSize(ctx, text, maxW, sizes, weight) {
  var s = String(text == null ? '' : text);
  for (var i = 0; i < sizes.length; i++) {
    setFont(ctx, weight || '700', sizes[i]);
    if (ctx.measureText(s).width <= maxW) return sizes[i];
  }
  return sizes[sizes.length - 1];
}

function fit(ctx, text, maxW) {
  text = String(text == null ? '' : text);
  if (ctx.measureText(text).width <= maxW) return text;
  var out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxW) out = out.slice(0, -1);
  return out + '…';
}

function txt(ctx, text, x, y, opt) {
  opt = opt || {};
  setFont(ctx, opt.weight || '400', opt.size || 14);
  ctx.fillStyle = opt.color || '#0F172A';
  ctx.textAlign = opt.align || 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(opt.maxWidth ? fit(ctx, text, opt.maxWidth) : String(text == null ? '' : text), x, y);
}

function newCanvas(w, h, scale) {
  var c = document.createElement('canvas');
  var k = scale || 2;
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  var ctx = c.getContext('2d');
  ctx.scale(k, k);
  ctx.direction = 'rtl';
  ctx.textBaseline = 'middle';
  return { c: c, ctx: ctx, w: w, h: h };
}

function brandGradient(ctx, x, y, w, h) {
  var g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#1D4ED8');
  g.addColorStop(1, '#16308F');
  return g;
}

/* ---------- invoice image ---------- */
function renderInvoice(inv) {
  var W = 540;
  var rows = inv.items.length;
  var boxH0 = 58 + (mfgOf(inv) > 0 ? 30 : 0) + 54;
  var H = 264 + rows * 46 + 16 + boxH0 + 158;
  var o = newCanvas(W, H, 2);
  var ctx = o.ctx;
  var PAD = 40, CARD = 18;
  var L = CARD + PAD, R = W - CARD - PAD, CW = R - L;
  var mfg = mfgOf(inv), total = Number(inv.total) || 0, grandTotal = total + mfg;

  /* page */
  ctx.fillStyle = '#F1F2F7';
  ctx.fillRect(0, 0, W, H);

  /* card + clipped brand header */
  ctx.save();
  roundRect(ctx, CARD, CARD, W - CARD * 2, H - CARD * 2, 22);
  ctx.clip();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(CARD, CARD, W - CARD * 2, H - CARD * 2);
  ctx.fillStyle = brandGradient(ctx, CARD, CARD, W, 150);
  ctx.fillRect(CARD, CARD, W - CARD * 2, 132);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = '#E3E6EF';
  ctx.lineWidth = 1.5;
  roundRect(ctx, CARD, CARD, W - CARD * 2, H - CARD * 2, 22);
  ctx.stroke();
  ctx.restore();

  /* header */
  var shopName = inv.shop || S.shop || 'فاتورة';
  var nameSize = fitSize(ctx, shopName, 330, [21, 19, 17, 15], '800');
  txt(ctx, shopName, R, 62, { weight: '800', size: nameSize, color: '#FFFFFF', maxWidth: 330 });
  txt(ctx, 'فاتورة رقم ' + inv.no + ' · ' + shortDate(inv.ts) + ' · ' + timeStr(inv.ts), R, 92,
    { weight: '500', size: 12, color: 'rgba(255,255,255,.78)', maxWidth: 330 });
  ctx.fillStyle = 'rgba(255,255,255,.16)';
  ctx.beginPath(); ctx.arc(L + 21, 74, 21, 0, Math.PI * 2); ctx.fill();
  txt(ctx, 'ف', L + 21, 74, { weight: '800', size: 19, color: '#FFFFFF', align: 'center' });

  /* customer block */
  txt(ctx, 'العميل', R, 172, { weight: '600', size: 11.5, color: '#8A93A6' });
  txt(ctx, inv.customer, R, 198, { weight: '800', size: 19, color: '#0B1220', maxWidth: 260 });
  txt(ctx, 'واتساب', L, 172, { weight: '600', size: 11.5, color: '#8A93A6', align: 'left' });
  txt(ctx, inv.cphone, L, 198, { weight: '600', size: 14.5, color: '#3B4761', align: 'left', maxWidth: 180 });

  if (inv.seller) {
    var sTxt = 'الباع: ' + inv.seller;
    setFont(ctx, '700', 12.5);
    var sW = ctx.measureText(sTxt).width + 26;
    ctx.fillStyle = '#ECEFFE';
    roundRect(ctx, R - sW, 214, sW, 28, 14);
    ctx.fill();
    txt(ctx, sTxt, R - 13, 228, { weight: '700', size: 12.5, color: '#16308F' });
  }

  /* table head */
  var thY = 264;
  ctx.fillStyle = '#F5F6FA';
  roundRect(ctx, L, thY, CW, 34, 10);
  ctx.fill();
  var cQty = R - CW * 0.62, cAmt = L + 8;
  txt(ctx, 'الصنف', R - 12, thY + 17, { weight: '700', size: 11.5, color: '#6B7488' });
  txt(ctx, 'الكمية', cQty, thY + 17, { weight: '700', size: 11.5, color: '#6B7488', align: 'center' });
  txt(ctx, 'الإجمالي', cAmt, thY + 17, { weight: '700', size: 11.5, color: '#6B7488', align: 'left' });

  /* rows */
  var y = thY + 34;
  inv.items.forEach(function (it, i) {
    var rowH = 46;
    if (i % 2 === 1) { ctx.fillStyle = '#FAFBFD'; ctx.fillRect(L, y, CW, rowH); }
    txt(ctx, it.name, R - 12, y + rowH / 2 - 8, { weight: '700', size: 14.5, color: '#0B1220', maxWidth: CW * 0.52 });
    txt(ctx, nf.format(it.price) + ' للوحدة', R - 12, y + rowH / 2 + 11, { weight: '500', size: 11.5, color: '#8A93A6', maxWidth: CW * 0.52 });
    txt(ctx, nf.format(it.qty), cQty, y + rowH / 2, { weight: '600', size: 13.5, color: '#5B6478', align: 'center' });
    txt(ctx, nf.format(it.price * it.qty), cAmt, y + rowH / 2, { weight: '700', size: 14.5, color: '#0B1220', align: 'left' });
    ctx.fillStyle = '#EEF0F6';
    ctx.fillRect(L, y + rowH - 1, CW, 1);
    y += rowH;
  });

  /* totals */
  var tY = y + 16;
  var boxH = 58 + (mfg > 0 ? 30 : 0) + 54;
  ctx.fillStyle = '#F5F6FA';
  roundRect(ctx, L, tY, CW, boxH, 16);
  ctx.fill();

  var line = tY + 30;
  txt(ctx, 'إجمالي البضاعة', R - 16, line, { weight: '600', size: 13, color: '#5B6478' });
  txt(ctx, money(total), L + 16, line, { weight: '700', size: 14, color: '#0B1220', align: 'left' });
  if (mfg > 0) {
    line += 30;
    txt(ctx, 'المصنعية', R - 16, line, { weight: '600', size: 13, color: '#5B6478' });
    txt(ctx, money(mfg), L + 16, line, { weight: '700', size: 14, color: '#0B1220', align: 'left' });
  }
  var dY = line + 18;
  ctx.fillStyle = '#DFE3EE';
  ctx.fillRect(L + 16, dY, CW - 32, 1);
  txt(ctx, 'الإجمالي المطلوب', R - 16, dY + 30, { weight: '800', size: 15, color: '#0B1220' });
  txt(ctx, money(grandTotal), L + 16, dY + 30, { weight: '800', size: 24, color: '#1D4ED8', align: 'left' });

  /* footer */
  var fy = H - 100;
  ctx.fillStyle = '#EEF0F6';
  ctx.fillRect(L, fy - 32, CW, 1);
  txt(ctx, 'شكراً لتعاملكم', W / 2, fy, { weight: '700', size: 14, color: '#3B4761', align: 'center' });
  var sub = (inv.shop || S.shop || '');
  if (inv.sphone || S.phone) sub += (sub ? ' · ' : '') + (inv.sphone || S.phone);
  txt(ctx, sub, W / 2, fy + 22, { weight: '500', size: 11.5, color: '#8A93A6', align: 'center', maxWidth: CW });
  txt(ctx, 'فاتورة رقم ' + inv.no, W / 2, fy + 42, { weight: '600', size: 10.5, color: '#B4BAC8', align: 'center' });

  return o.c.toDataURL('image/png');
}

/* ---------- summary image ---------- */
function weekStartOf(ts) { return weekStartFor(new Date(Number(ts) || 0)).getTime(); }

/* الفواتير مجمعة بالأسبوع (السبت للجمعة)، الأحدث الأول */
function groupSummary(invs) {
  var map = {}, order = [];
  (invs || []).forEach(function (inv) {
    var k = weekStartOf(inv.ts);
    if (!map[k]) { map[k] = { start: k, invoices: [] }; order.push(k); }
    map[k].invoices.push(inv);
  });
  order.sort(function (a, b) { return b - a; });
  return order.map(function (k) {
    var g = map[k];
    g.invoices.sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); });
    g.count = g.invoices.length;
    g.total = g.invoices.reduce(function (a, i) { return a + (Number(i.total) || 0); }, 0);
    var prods = {}, keys = [];
    g.invoices.forEach(function (inv) {
      (inv.items || []).forEach(function (it) {
        var n = String(it && it.name || '').trim();
        if (!n) return;
        var nk = normName(n);
        if (!prods[nk]) { prods[nk] = { name: n, amount: 0 }; keys.push(nk); }
        prods[nk].amount += (Number(it.price) || 0) * (Number(it.qty) || 0);
      });
    });
    g.top = keys.map(function (x) { return prods[x]; }).sort(function (a, b) { return b.amount - a.amount; })[0] || null;
    g.end = new Date(k); g.end.setDate(g.end.getDate() + 6);
    return g;
  });
}

function summaryTotal(invs) {
  return (invs || []).reduce(function (a, i) { return a + grand(i); }, 0);
}

/* ---------- summary image ---------- */
function renderSummary(invs) {
  var groups = groupSummary(invs);
  var W = 540, L = 46, R = W - 46, CW = R - L;
  var BAND = 58, ROW = 58, GAP = 16;
  var rowsAll = 0;
  groups.forEach(function (g) { rowsAll += g.count; });
  var yEnd = 150 + groups.length * (BAND + 6 + GAP) + rowsAll * ROW;
  var H = yEnd + 150;
  var o = newCanvas(W, H, 2);
  var ctx = o.ctx;
  var grandAll = summaryTotal(invs);

  ctx.fillStyle = '#F1F2F7';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = brandGradient(ctx, 0, 0, W, 150);
  ctx.fillRect(0, 0, W, 150);

  txt(ctx, 'ملخص الفواتير', W / 2, 44, { weight: '800', size: 25, color: '#FFFFFF', align: 'center' });
  var sname = S.shop || '';
  txt(ctx, sname, W / 2, 78, { weight: '500', size: fitSize(ctx, sname, 440, [15, 13, 12], '500'),
    color: 'rgba(255,255,255,.86)', align: 'center', maxWidth: 452 });
  txt(ctx, invoicesWord(invs.length) + ' · ' + money(grandAll), W / 2, 108,
    { weight: '700', size: 13, color: 'rgba(255,255,255,.9)', align: 'center', maxWidth: 474 });

  ctx.save();
  ctx.shadowColor = 'rgba(15,23,42,.13)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, 22, 118, W - 44, H - 150, 22);
  ctx.fill();
  ctx.restore();

  var y = 150;
  groups.forEach(function (g) {
    ctx.fillStyle = '#ECEFFE';
    roundRect(ctx, L, y, CW, BAND - 8, 14);
    ctx.fill();
    txt(ctx, shortDate(g.start) + ' — ' + shortDate(g.end.getTime()), R - 14, y + 17,
      { weight: '800', size: 14, color: '#16308F' });
    txt(ctx, money(g.total), L + 14, y + 17, { weight: '800', size: 16, color: '#16308F', align: 'left' });
    txt(ctx, invoicesWord(g.count) + (g.top ? ' · الأعلى: ' + g.top.name : ''), R - 14, y + 37,
      { weight: '600', size: 11.5, color: '#5B6478', maxWidth: CW - 28 });
    y += BAND + 6;

    g.invoices.forEach(function (inv, i) {
      if (i > 0) { ctx.fillStyle = '#EEF0F6'; ctx.fillRect(L, y - 21, CW, 1); }
      var names = (inv.items || []).map(function (it) { return it.name; }).join(' + ');
      txt(ctx, inv.customer, R - 6, y, { weight: '700', size: 15, color: '#0B1220', maxWidth: 300 });
      txt(ctx, names, R - 6, y + 20, { weight: '500', size: 12, color: '#8A93A6', maxWidth: 300 });
      txt(ctx, money(grand(inv)), L + 6, y + 8, { weight: '800', size: 15, color: '#0B1220', align: 'left' });
      y += ROW;
    });
    y += GAP;
  });

  var ty = y + 2;
  ctx.fillStyle = brandGradient(ctx, L, ty, CW, 96);
  roundRect(ctx, L, ty, CW, 96, 18);
  ctx.fill();
  txt(ctx, 'إجمالي الملخص', R - 22, ty + 34, { weight: '700', size: 14, color: 'rgba(255,255,255,.88)' });
  txt(ctx, groups.length + (groups.length === 1 ? ' أسبوع' : ' أسابيع'), R - 22, ty + 60,
    { weight: '500', size: 12, color: 'rgba(255,255,255,.7)' });
  txt(ctx, money(grandAll), L + 22, ty + 48, { weight: '800', size: 27, color: '#FFFFFF', align: 'left' });

  txt(ctx, 'ملخص الفواتير · ' + invoicesWord(invs.length), W / 2, H - 32,
    { weight: '500', size: 12, color: '#94A3B8', align: 'center' });

  return o.c.toDataURL('image/png');
}

/* ---------- printable summary (PDF from the print dialog) ---------- */
function renderPrintHTML(invs) {
  var groups = groupSummary(invs);
  var grand = summaryTotal(invs);
  var head = '<div class="pr-head"><b>ملخص الفواتير</b>' +
    (S.shop ? '<span>' + esc(S.shop) + '</span>' : '') +
    '<small>' + esc(invoicesWord(invs.length) + ' · ' + money(grand)) + '</small></div>';
  var body = groups.map(function (g) {
    var rows = g.invoices.map(function (inv) {
      var names = (inv.items || []).map(function (it) { return it.name; }).join(' + ');
      return '<tr><td class="c">' + esc(inv.customer) + '</td><td class="i">' + esc(names) + '</td>' +
        '<td class="a">' + esc(money(inv.total)) + '</td></tr>';
    }).join('');
    return '<section class="pr-week"><div class="pr-wk"><b>' + shortDate(g.start) + ' — ' + shortDate(g.end.getTime()) + '</b>' +
      '<span>' + esc(invoicesWord(g.count)) + '</span>' +
      '<span class="pr-amt">' + esc(money(g.total)) + '</span></div>' +
      (g.top ? '<div class="pr-top">الأعلى مبيعًا: ' + esc(g.top.name) + '</div>' : '') +
      '<table class="pr-tbl">' + rows + '</table></section>';
  }).join('');
  return head + body + '<div class="pr-grand"><span>إجمالي الملخص</span><b>' + esc(money(grand)) + '</b></div>';
}

var PERIOD_TITLE = { day: 'ملخص اليوم', week: 'ملخص الأسبوع', month: 'ملخص الشهر', year: 'ملخص السنة', all: 'ملخص كل الفترة' };

function periodInvoices(p) {
  var b = stBounds(p);
  return S.invoices.filter(function (inv) { return inv.ts >= b.from && inv.ts <= b.to; })
    .sort(function (x, y) { return y.ts - x.ts; });
}

function renderPrintPeriodHTML(p, invs) {
  var total = invs.reduce(function (a, inv) { return a + (Number(inv.total) || 0); }, 0);
  var mfgSum = invs.reduce(function (a, inv) { return a + mfgOf(inv); }, 0);
  var rows = invs.map(function (inv) {
    var names = (inv.items || []).map(function (it) { return it.name; }).join(' + ');
    return '<tr><td class="c">' + esc(inv.customer) + '</td><td class="i">' + esc(names) + '</td>' +
      '<td class="a">' + esc(money(grand(inv))) + '</td></tr>';
  }).join('');
  return '<div class="pr-head"><b>' + esc(PERIOD_TITLE[p] || 'ملخص') + '</b>' +
    (S.shop ? '<span>' + esc(S.shop) + '</span>' : '') +
    '<small>' + esc(invoicesWord(invs.length) + ' · ' + money(total + mfgSum)) + '</small></div>' +
    '<section class="pr-week"><table class="pr-tbl">' + rows + '</table></section>' +
    '<div class="pr-grand"><span>إجمالي الفترة</span><b>' + esc(money(total + mfgSum)) + '</b></div>';
}

function openPrintPeriod(p) {
  var invs = periodInvoices(p);
  if (!invs.length) { toast('مفيش فواتير في الفترة دي'); return; }
  $('#print-root').innerHTML = renderPrintPeriodHTML(p, invs);
  show('print');
}

function openPrintSummary() {
  var invs = batchInvoices();
  if (!invs.length) { toast('مفيش فواتير في الملخص'); return; }
  $('#print-root').innerHTML = renderPrintHTML(invs);
  show('print');
}

/* ---------- sharing ---------- */
function dataURLtoBlob(dataURL) {
  var parts = dataURL.split(',');
  var mime = parts[0].match(/:(.*?);/)[1];
  var bin = atob(parts[1]);
  var arr = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function download(dataUrl, filename) {
  var a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { a.remove(); }, 1000);
}

/* نسخ الصورة للحافظة — لازم تتنادى جوه ضغطة الزرار نفسها */
function copyImageToClipboard(dataUrl) {
  if (!navigator.clipboard || !navigator.clipboard.write || !window.ClipboardItem) return Promise.resolve(false);
  try {
    var blob = dataURLtoBlob(dataUrl);
    return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      .then(function () { return true; })
      .catch(function () { return false; });
  } catch (e) { return Promise.resolve(false); }
}

/* ينسخ الصورة + ينزلها + يفتح شات العميل على واتساب، وبعدها ينفذ after */
function sendImage(dataUrl, filename, phone, after) {
  var copied = copyImageToClipboard(dataUrl);   // جوه الـ gesture
  download(dataUrl, filename);
  var num = waNumber(phone);
  copied.then(function (ok) {
    if (ok) toast('الصورة اتنسخت. الزق في الشات وابعت');
    else toast('الصورة اتحفظت في الموبايل. ارفقها من الصور');
    if (!num) { if (after) after(); return; }
    setTimeout(function () {
      if (after) after();
      window.location.href = 'https://wa.me/' + num;
    }, 700);
  });
}

/* ---------- create invoice ---------- */
function createInvoice() {
  var customer = $('#f-customer').value.trim();
  var cphone = $('#f-phone').value.trim();
  var items = readItems().filter(function (it) { return it.name !== '' || it.price > 0; });

  if (!customer) { toast('اكتب اسم العميل'); $('#f-customer').focus(); return; }
  if (!cphone) { toast('اكتب رقم واتساب العميل'); $('#f-phone').focus(); return; }
  if (!items.length) { toast('زوّد صنف واحد على الأقل'); return; }
  var bad = items.filter(function (it) { return !it.name || it.price <= 0; });
  if (bad.length) { toast('كل صنف محتاج اسم وسعر'); return; }

  var total = items.reduce(function (a, it) { return a + it.price * it.qty; }, 0);
  var mfgRaw = $('#f-mfg') ? $('#f-mfg').value.trim() : '';
  if (mfgRaw !== '' && !(toNum(mfgRaw) > 0)) { toast('المصنعية لازم تكون رقم، أو سيبها فاضية'); $('#f-mfg').focus(); return; }
  var mfg = mfgRaw === '' ? 0 : toNum(mfgRaw);
  var inv = editing ? findInvoice(editing) : null;

  if (inv) {
    inv.customer = customer;
    inv.cphone = cphone;
    inv.items = items;
    inv.total = total;
    inv.mfg = mfg;
    inv.seller = S.lastSeller || inv.seller || '';
    inv.updated_at = Date.now();
    saveState();
    queuePush(inv.id);
  } else {
    S.seq++;
    inv = {
      id: 'inv' + Date.now() + Math.floor(Math.random() * 999),
      no: S.seq,
      customer: customer,
      cphone: cphone,
      items: items,
      total: total,
      mfg: mfg,
      ts: Date.now(),
      seller: S.lastSeller || (S.sellers && S.sellers[0]) || '',
      shop: S.shop,
      sphone: S.phone,
      updated_at: Date.now()
    };
    S.invoices.push(inv);
    S.batch = (S.batch || 0) + 1;
    saveState();
    queuePush(inv.id);
  }
  editing = null;

  /* مكافأة الـ 500 نقطة */
  var key = custKey(inv);
  var bal = balancePoints(key);
  S.alerted = S.alerted || {};
  if (bal >= PTS_TARGET && !S.alerted[key]) {
    S.alerted[key] = true;
    saveState();
    setTimeout(function () {
      toast(inv.customer + ' وصل ' + nf.format(roundPts(bal)) + ' نقطة — المكافأة جاهزة');
    }, 700);
  }

  current = inv;
  currentImg = renderInvoice(inv);
  $('#invoice-img').src = currentImg;
  show('invoice');
}

/* ---------- summary ---------- */
function batchInvoices() {
  var n = Math.min(S.batch, S.invoices.length);
  if (n <= 0) return [];
  return S.invoices.slice(S.invoices.length - n);
}

function openSummary() {
  var invs = batchInvoices();
  if (invs.length < 2) { toast('محتاج فاتورتين على الأقل'); return; }
  sumImg = renderSummary(invs);
  $('#summary-img').src = sumImg;
  var st = $('#sum-title');
  if (st) st.textContent = 'ملخص الفواتير · ' + invoicesWord(invs.length);
  var h = $('#sum-hint');
  if (h) h.textContent = 'الملخص بيتجهز لرقم ' + (S.summaryPhone || '') + ' · بعد ما تبعته العداد بيرجع من الأول.';
  show('summary');
}

function deleteInvoice(inv) {
  if (!inv) return;
  if (!window.confirm('هتمسح الفاتورة رقم ' + inv.no + ' نهائي. متأكد؟')) return;
  var idx = S.invoices.indexOf(inv);
  if (idx === -1) return;
  var batchStart = Math.max(0, S.invoices.length - S.batch);
  var wasInBatch = idx >= batchStart;
  S.invoices.splice(idx, 1);
  if (wasInBatch) S.batch = Math.max(0, S.batch - 1);
  S.tombstones[inv.id] = Date.now();
  saveState();
  queuePush(inv.id);
  current = null;
  currentImg = null;
  renderHome();
  show('home');
  toast('الفاتورة اتمسحت');
}

function resetBatch() {
  S.batch = 0;
  saveState();
  renderHome();
  show('home');
  toast('بدأنا ملخص جديد');
}

/* ---------- Supabase sync ---------- */
function sbUpsert(rows) {
  return apiFetch('/rest/v1/invoices?on_conflict=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows)
  }).then(function (res) {
    if (!res.ok) throw new Error('push ' + res.status);
    return true;
  });
}

function sbFetchAll() {
  return apiFetch('/rest/v1/invoices?select=id,data,deleted,updated_at').then(function (res) {
    if (!res.ok) throw new Error('pull ' + res.status);
    return res.json();
  });
}

function rowFor(id) {
  var inv = findInvoice(id);
  if (inv) return { id: id, data: inv, deleted: false, updated_at: inv.updated_at || Date.now() };
  var tomb = S.tombstones[id];
  if (tomb) return { id: id, data: { id: id, deleted: true, updated_at: tomb }, deleted: true, updated_at: tomb };
  return null;
}

function queuePush(id) {
  if (!id) return;
  if (S.queue.indexOf(id) === -1) S.queue.push(id);
  saveState();
  renderSyncStatus();
  flushQueue();
}

function flushQueue() {
  if (!session) return Promise.resolve(false);
  if (!S.queue.length) return Promise.resolve(true);
  if (!navigator.onLine) { renderSyncStatus(); return Promise.resolve(false); }
  var ids = S.queue.slice();
  var rows = ids.map(rowFor).filter(function (x) { return !!x; });
  if (!rows.length) { S.queue = []; saveState(); renderSyncStatus(); return Promise.resolve(true); }
  return sbUpsert(rows).then(function () {
    S.queue = S.queue.filter(function (id) { return ids.indexOf(id) === -1; });
    SYNC.error = '';
    saveState();
    renderSyncStatus();
    return true;
  }).catch(function (e) {
    SYNC.error = String(e && e.message || e);
    renderSyncStatus();
    return false;
  });
}

function mergeRemote(rows) {
  var changed = false;
  (rows || []).forEach(function (row) {
    if (!row || !row.id) return;
    var id = row.id;
    var remoteUpd = Number(row.updated_at) || 0;
    var local = findInvoice(id);

    if (row.deleted) {
      if (local && (local.updated_at || 0) <= remoteUpd) {
        var i = S.invoices.indexOf(local);
        if (i !== -1) { S.invoices.splice(i, 1); changed = true; }
        if (current && current.id === id) { current = null; currentImg = null; }
      }
      if ((S.tombstones[id] || 0) < remoteUpd) S.tombstones[id] = remoteUpd;
      return;
    }

    var data = row.data;
    if (!data || typeof data !== 'object') return;
    var incoming = normalizeInvoice(data);

    if (!local) {
      S.invoices.push(incoming);
      changed = true;
      return;
    }
    if (remoteUpd > (local.updated_at || 0)) {
      for (var k in incoming) if (Object.prototype.hasOwnProperty.call(incoming, k)) local[k] = incoming[k];
      local.updated_at = remoteUpd;
      changed = true;
    }
  });

  if (changed) {
    S.invoices.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
    S.seq = S.invoices.reduce(function (m, i) { return Math.max(m, i.no || 0); }, 0);
    S.batch = Math.min(S.batch, S.invoices.length);
    saveState();
    renderHome();
    if (currentScreen === 'week') renderWeek();
    if (currentScreen === 'stats') renderStats();
  }
  return changed;
}

function syncNow(manual) {
  /* 2.0: مفيش شبكة — الدالة اتسابت للتوافق وبترجع على طول */
  return Promise.resolve(false);
}

function syncNowLegacy(manual) {
  if (!session) {
    renderSyncStatus();
    if (manual) { toast('سجل دخول الأول عشان المزامنة'); showLogin(); }
    return Promise.resolve(false);
  }
  if (!navigator.onLine) {
    renderSyncStatus();
    if (manual) toast('مفيش نت دلوقتي، هنزامن أول ما يرجع');
    return Promise.resolve(false);
  }
  if (SYNC.syncing) return Promise.resolve(false);
  SYNC.syncing = true;
  renderSyncStatus();

  if (!S.sync.lastSync) {
    S.invoices.forEach(function (inv) {
      if (S.queue.indexOf(inv.id) === -1) S.queue.push(inv.id);
    });
  }

  // نسحب الأول ونعمل دمج، وبعدين نرفع اللي لسه محتاج رفع
  // (كده الأحدث بـ updated_at بيكسب، مش اللي وصل آخر)
  return sbFetchAll()
    .then(function (rows) {
      mergeRemote(rows);
      return flushQueue();
    })
    .then(function (pushed) {
      if (pushed === false) throw new Error('push failed');
      S.sync.lastSync = Date.now();
      SYNC.error = '';
      saveState();
      return true;
    })
    .catch(function (e) {
      SYNC.error = String(e && e.message || e);
      return false;
    })
    .then(function (ok) {
      SYNC.syncing = false;
      renderSyncStatus();
      if (manual) toast(ok ? 'اتزامن ✅' : 'المزامنة مش شغالة دلوقتي، هنعيد المحاولة');
      return ok;
    });
}

function renderSyncStatus() {
  var el = $('#sync-line');
  if (!el) return;
  var txt;
  if (!session) txt = 'مش متزامن · البيانات على الموبايل بس';
  else if (!navigator.onLine) txt = 'في انتظار نت';
  else if (SYNC.syncing) txt = 'بيزامن دلوقتي…';
  else if (SYNC.error) txt = 'تعذرت المزامنة، هنعيد المحاولة';
  else if (S.sync.lastSync) txt = 'آخر مزامنة: ' + timeStr(S.sync.lastSync);
  else txt = 'لسه مزامناش';
  if (S.queue.length && !SYNC.syncing) txt += ' · ' + S.queue.length + ' مستني';
  el.textContent = txt;
}

function startSync() {
  /* 2.0: البرنامج محلي بالكامل — مفيش حسابات ولا شبكة */
}

/* ---------- backup / restore ---------- */
function backupData() {
  var payload = JSON.stringify({ app: 'fawatery', version: 1, exportedAt: new Date().toISOString(), state: S }, null, 2);
  var blob = new Blob([payload], { type: 'application/json' });
  var url = URL.createObjectURL(blob);
  var d = new Date();
  var p = function (x) { return (x < 10 ? '0' : '') + x; };
  var a = document.createElement('a');
  a.href = url;
  a.download = 'نسخة-فواتير-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.json';
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1500);
  toast('نزلت النسخة الاحتياطية');
}

function restoreData(e) {
  var input = e.target;
  var file = input.files && input.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function () {
    input.value = '';
    try {
      var parsed = JSON.parse(String(reader.result));
      var data = parsed && parsed.state ? parsed.state : parsed;
      if (!data || !Array.isArray(data.invoices)) { toast('الملف مش نسخة صالحة'); return; }
      if (!window.confirm('هتستبدل كل الفواتير الحالية بالنسخة دي. متأكد؟')) return;
      S = normalize(data);
      saveState();
      renderHome();
      show('home');
      toast('اترجعت النسخة الاحتياطية');
    } catch (err) { toast('الملف مش مقروء'); }
  };
  reader.readAsText(file);
}

/* ---------- password recovery ---------- */
var pendingRecovery = null;

function readRecoveryHash() {
  var raw = String(location.hash || '');
  if (raw.charAt(0) === '#') raw = raw.slice(1);
  if (!raw) return null;
  var map = {};
  raw.split('&').forEach(function (kv) {
    if (!kv) return;
    var i = kv.indexOf('=');
    if (i === -1) { map[decodeURIComponent(kv)] = ''; return; }
    map[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
  });
  if (map.error || map.error_description) {
    return { error: String(map.error_description || map.error || 'bad link') };
  }
  if (map.type !== 'recovery' || !map.access_token) return null;
  return {
    access_token: map.access_token,
    refresh_token: map.refresh_token || '',
    expires_in: Number(map.expires_in) || 3600
  };
}

function clearHash() {
  try {
    if (history && history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    else location.hash = '';
  } catch (e) {}
}

function forgotMsg(text, ok) {
  var m = $('#forgot-msg');
  if (!m) return;
  m.textContent = text;
  m.className = 'msg ' + (ok ? 'ok' : 'bad');
  m.hidden = false;
}

function requestRecovery(email) {
  var body = { email: email };
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    body.redirect_to = location.origin + location.pathname;
  }
  return fetch(SB_URL + '/auth/v1/recover', {
    method: 'POST',
    headers: { 'apikey': SB_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store'
  });
}

function sendRecovery() {
  var email = String(($('#forgot-email') || {}).value || '').trim();
  var btn = $('#btn-forgot-send');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    forgotMsg('اكتب إيميل صح، زي name@example.com', false);
    if ($('#forgot-email')) $('#forgot-email').focus();
    return;
  }
  if (!navigator.onLine) { forgotMsg('مفيش نت دلوقتي. جرب لما يرجع النت.', false); return; }
  if (btn) { btn.disabled = true; btn.textContent = 'بيبعت…'; }
  requestRecovery(email).then(function (res) {
    if (!res.ok) {
      forgotMsg(res.status === 429
        ? 'حاولنا كتير في وقت قصير. استنى شوية وجرب تاني.'
        : 'مش قادر أبعت اللينك دلوقتي. جرب تاني بعد شوية.', false);
      return;
    }
    forgotMsg('بعتنالك لينك على ' + email + ' تعمل بيه باسورد جديد. لو مش لاقيه بص في الـ Spam.', true);
    toast('اتبعت لينك الاسترجاع');
  }).catch(function () {
    forgotMsg('مفيش نت أو السيرفر مش راضي. جرب تاني.', false);
  }).then(function () {
    if (btn) { btn.disabled = false; btn.textContent = 'ابعت لينك الاسترجاع'; }
  });
}

function showReset(rec) {
  pendingRecovery = rec;
  var e1 = $('#reset-pw'), e2 = $('#reset-pw2'), m = $('#reset-error');
  if (e1) e1.value = '';
  if (e2) e2.value = '';
  if (m) { m.hidden = true; m.textContent = ''; }
  var btn = $('#reset-submit');
  if (btn) { btn.disabled = false; btn.textContent = 'احفظ الباسورد الجديد'; }
  show('reset');
  if (e1) setTimeout(function () { e1.focus(); }, 150);
}

function resetMsg(text) {
  var m = $('#reset-error');
  if (!m) return;
  m.textContent = text;
  m.hidden = false;
}

function updatePassword(token, password) {
  return fetch(SB_URL + '/auth/v1/user', {
    method: 'PUT',
    headers: { 'apikey': SB_KEY, 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: password }),
    cache: 'no-store'
  });
}

function saveReset(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (!pendingRecovery) return;
  var pw = ($('#reset-pw') || {}).value || '';
  var pw2 = ($('#reset-pw2') || {}).value || '';
  var btn = $('#reset-submit');
  if (pw.length < 6) { resetMsg('الباسورد لازم 6 حروف أو أرقام على الأقل'); if ($('#reset-pw')) $('#reset-pw').focus(); return; }
  if (pw !== pw2) { resetMsg('الباسوردين مش زي بعض'); if ($('#reset-pw2')) $('#reset-pw2').focus(); return; }
  if (!navigator.onLine) { resetMsg('مفيش نت دلوقتي. جرب لما يرجع النت.'); return; }
  if (btn) { btn.disabled = true; btn.textContent = 'بيحفظ…'; }

  updatePassword(pendingRecovery.access_token, pw).then(function (res) {
    return res.json().catch(function () { return null; }).then(function (j) {
      if (res.ok) return j;
      if (res.status === 401 || res.status === 403) throw authError('link expired');
      if (res.status === 422 || (j && j.error_code === 'weak_password')) throw new Error('weak');
      throw new Error('reset ' + res.status);
    });
  }).then(function (user) {
    var rec = pendingRecovery;
    var email = (user && user.email) || '';
    session = {
      access_token: rec.access_token,
      refresh_token: rec.refresh_token || '',
      expires_at: Date.now() + ((Number(rec.expires_in) || 3600) * 1000),
      email: email,
      user_id: (user && user.id) || ''
    };
    saveSession(session);
    pendingRecovery = null;
    clearHash();
    // لو اللينك مجابش refresh_token، بنسجل دخول بالباسورد الجديد عشان الجلسة تعيش
    if (session.refresh_token || !email) return null;
    return signIn(email, pw).catch(function () { return null; });
  }).then(function () {
    bootApp();
    toast('تم تغيير الباسورد ✅');
  }).catch(function (err) {
    if (btn) { btn.disabled = false; btn.textContent = 'احفظ الباسورد الجديد'; }
    var msg = String(err && err.message || '');
    if (err && err.authFailed) resetMsg('اللينك ده انتهت صلاحيته. اطلب لينك جديد من "نسيت الباسورد؟" على شاشة الدخول.');
    else if (msg === 'weak') resetMsg('الباسورد ضعيف. جرب واحد أقوى (6 حروف أو أكتر).');
    else resetMsg('مش قادر أحفظ الباسورد دلوقتي. جرب تاني.');
  });
}

/* ---------- login / boot ---------- */
function showLogin() {
  var err = $('#login-error');
  if (err) { err.hidden = true; err.textContent = ''; }
  var btn = $('#login-submit');
  if (btn) { btn.disabled = false; btn.textContent = 'دخول'; }
  var pw = $('#login-password');
  if (pw) pw.value = '';
  show('login');
}

var appStarted = false;

function bootApp() {
  if (!S.shop) { show('setup'); }
  else {
    try { renderHome(); } catch (e) {}
    try { weekOffset = 0; renderWeek(); } catch (e) {}
    try { openForm(); } catch (e) { show('form'); }
  }
  if (!appStarted) { appStarted = true; startSync(); }
}

/* ---------- wiring ---------- */
function wire() {
  $('#btn-save-setup').addEventListener('click', function () {
    var shop = $('#set-shop').value.trim();
    var phone = $('#set-phone').value.trim();
    if (!shop) { toast('اكتب اسم المحل أو اسمك'); $('#set-shop').focus(); return; }
    if (!phone) { toast('اكتب رقم واتساب بتاعك'); $('#set-phone').focus(); return; }
    S.shop = shop;
    S.phone = phone;
    saveState();
    renderHome();
    weekOffset = 0;
    renderWeek();
    show('week');
    toast('تمام، بياناتك اتحفظت');
  });

  $('#seller-chips').addEventListener('click', function (e) {
    var b = e.target.closest('.chip');
    if (!b) return;
    S.lastSeller = b.getAttribute('data-name');
    saveState();
    renderSellerChips();
  });

  $('#btn-new').addEventListener('click', openForm);

  /* ملخص الأسبوع */
  $('#btn-week-new').addEventListener('click', function () { openForm(); });
  $('#btn-week-prev').addEventListener('click', function () { weekOffset--; renderWeek(); });
  $('#btn-week-next').addEventListener('click', function () {
    if (weekOffset >= 0) return;
    weekOffset++;
    renderWeek();
  });
  $('#btn-week-all').addEventListener('click', function () { renderHome(); show('home'); });
  $('#btn-home-back').addEventListener('click', function () { weekOffset = 0; renderWeek(); show('week'); });
  $('#btn-week-stats').addEventListener('click', function () { openStats('week'); });
  $('#btn-home-stats').addEventListener('click', function () { openStats('week'); });
  $('#btn-stats-back').addEventListener('click', function () { renderHome(); weekOffset = 0; renderWeek(); show('week'); });
  $('#st-tabs').addEventListener('click', function (e) {
    var c = e.target.closest ? e.target.closest('.chip') : null;
    if (!c) return;
    statsPeriod = c.getAttribute('data-p') || 'day';
    renderStats();
  });
  $('#btn-home-week').addEventListener('click', function () { weekOffset = 0; renderWeek(); show('week'); });

  /* اقتراحات اسم العميل */
  var custEl = $('#f-customer');
  custEl.addEventListener('input', renderCustAC);
  custEl.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.keyCode === 27) hideCustAC();
  });
  $('#cust-ac').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.ac-item') : null;
    if (!b) return;
    e.preventDefault();
    pickCustomer(Number(b.getAttribute('data-i')));
  });
  document.addEventListener('click', function (e) {
    var p = $('#cust-ac');
    if (!p || p.hidden) return;
    if (p.contains(e.target) || e.target === custEl) return;
    hideCustAC();
  });
  window.addEventListener('scroll', function (e) {
    var p = $('#cust-ac');
    if (p && !p.hidden && e.target && p.contains(e.target)) return;
    hideCustAC();
  }, true);
  $('#btn-summary').addEventListener('click', openSummary);
  $('#btn-form-back').addEventListener('click', function () { renderHome(); weekOffset = 0; renderWeek(); show('week'); });
  var fwk = $('#btn-form-week');
  if (fwk) fwk.addEventListener('click', function () { renderHome(); weekOffset = 0; renderWeek(); show('week'); });
  var cbtn = $('#btn-form-cust');
  if (cbtn) cbtn.addEventListener('click', openCustomers);
  var cback = $('#btn-cust-back');
  if (cback) cback.addEventListener('click', function () { show('form'); });
  var clist = $('#cust-list');
  if (clist) clist.addEventListener('click', function (e) {
    var b = e.target.closest('[data-reset]');
    if (!b) return;
    var key = b.getAttribute('data-reset');
    if (!window.confirm('هتصفّر نقط العميل ده بعد ما تصرفله المكافأة؟')) return;
    resetPoints(key);
    renderCustomers();
    renderFormPoints();
    toast('اتصفّرت نقط العميل');
  });
  var pb = $('#period-bar');
  if (pb) pb.addEventListener('click', function (e) {
    var b = e.target.closest('.chip');
    if (!b) return;
    openStats(b.getAttribute('data-p'));
  });
  var mf = $('#f-mfg');
  if (mf) mf.addEventListener('input', recalcTotal);
  var ph = $('#f-phone');
  if (ph) ph.addEventListener('input', renderFormPoints);
  var cu = $('#f-customer');
  if (cu) cu.addEventListener('input', renderFormPoints);
  $('#btn-inv-back').addEventListener('click', function () { renderHome(); show('home'); });
  $('#btn-sum-back').addEventListener('click', function () { renderHome(); show('home'); });
  $('#btn-set-back').addEventListener('click', function () { renderHome(); show('home'); });

  $('#invoice-form').addEventListener('submit', function (e) {
    e.preventDefault();
    createInvoice();
  });

  $('#btn-share-inv').addEventListener('click', function () {
    if (!current || !currentImg) return;
    sendImage(currentImg, 'فاتورة-' + current.no + '.png', current.cphone, function () {
      renderHome(); weekOffset = 0; renderWeek(); show('week');
    });
  });

  $('#btn-edit-inv').addEventListener('click', function () {
    if (current) openForm(current);
  });

  $('#btn-del-inv').addEventListener('click', function () {
    if (current) deleteInvoice(current);
  });

  $('#btn-dl-inv').addEventListener('click', function () {
    if (!currentImg) return;
    download(currentImg, 'فاتورة-' + (current ? current.no : '') + '.png');
    toast('الصورة اتحفظت في الموبايل');
  });

  $('#btn-share-sum').addEventListener('click', function () {
    if (!sumImg) return;
    sendImage(sumImg, 'ملخص-الفواتير.png', S.summaryPhone, function () { resetBatch(); });
  });

  $('#btn-dl-sum').addEventListener('click', function () {
    if (!sumImg) return;
    download(sumImg, 'ملخص-الفواتير.png');
    toast('الصورة اتحفظت في الموبايل');
  });

  $('#btn-pdf').addEventListener('click', openPrintSummary);
  $('#btn-print-back').addEventListener('click', function () { show('summary'); });
  $('#btn-print-go').addEventListener('click', function () { window.print(); });
  var sp = $('#btn-st-print');
  if (sp) sp.addEventListener('click', function () { openPrintPeriod(statsPeriod); });
  $('#btn-reset-batch').addEventListener('click', resetBatch);

  $('#btn-settings').addEventListener('click', openSettings);

  function openSettings() {
    $('#cfg-shop').value = S.shop;
    $('#cfg-phone').value = S.phone;
    renderSyncStatus();
    $('#cfg-sum-phone').value = S.summaryPhone || '';
    $('#cfg-sellers').value = (S.sellers || []).join('، ');
    $('#cfg-batch-txt').textContent = S.batch ? invoicesWord(S.batch) + ' في الملخص' : 'فاضي';
    $('#btn-install').hidden = !deferredPrompt;
    show('settings');
  }

  $('#btn-save-cfg').addEventListener('click', function () {
    var shop = $('#cfg-shop').value.trim();
    var phone = $('#cfg-phone').value.trim();
    if (!shop || !phone) { toast('اكتب الاسم والرقم'); return; }
    var raw = $('#cfg-sellers').value || '';
    var names = raw.split(/[،,]/).map(function (x) { return x.trim(); }).filter(function (x) { return x; });
    if (!names.length) { toast('اكتب اسم باع واحد على الأقل'); return; }
    S.sellers = names;
    if (names.indexOf(S.lastSeller) === -1) S.lastSeller = names[0];
    var sp = $('#cfg-sum-phone').value.trim();
    if (sp) S.summaryPhone = sp;
    S.shop = shop; S.phone = phone; saveState();
    $('#shop-title').textContent = 'فواتير المعرض';
    $('#shop-sub').textContent = shop;
    toast('اتحفظ');
  });

  $('#btn-cfg-reset').addEventListener('click', resetBatch);









  $('#btn-backup').addEventListener('click', backupData);
  $('#btn-restore').addEventListener('click', function () { $('#restore-file').click(); });
  $('#restore-file').addEventListener('change', restoreData);

  $('#btn-wipe').addEventListener('click', function () {
    if (!window.confirm('هتتمسح الفواتير من الموبايل ده بس. النسخة اللي على السحابة هتفضل زي ما هي، وهترجع تاني مع أول مزامنة. خد نسخة احتياطية الأول لو محتاجها. متأكد؟')) return;
    S = blankState();
    saveState();
    $('#set-shop').value = '';
    $('#set-phone').value = '';
    show('setup');
    toast('اتمسح كله');
  });

  $('#btn-install').addEventListener('click', function () {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    deferredPrompt.userChoice.then(function () { deferredPrompt = null; $('#btn-install').hidden = true; });
  });

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    var b = $('#btn-install');
    if (b) b.hidden = false;
  });

  window.addEventListener('appinstalled', function () { toast('اتثبت على الشاشة الرئيسية 🎉'); });
}

/* ---------- boot ---------- */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  var go = function () {
    try {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(function () {});
    } catch (e) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  };
  if (document.readyState === 'complete') { go(); return; }
  window.addEventListener('load', go);
}

/* لو أي حاجة رمت غلط (كاش نص/نص مثلاً) لازم تفضل شاشة واحدة شغالة */
function failSafe() {
  try {
    SCREENS.forEach(function (n) {
      var el = document.getElementById('s-' + n);
      if (el) el.hidden = true;
    });
    var target = (S && S.shop) ? 's-form' : 's-setup';
    var t = document.getElementById(target);
    if (t) t.hidden = false;
    var tb = document.getElementById('topbar');
    if (tb) tb.hidden = (target === 's-setup');
    currentScreen = (target === 's-setup') ? 'setup' : 'form';
  } catch (e) {}
}

function init() {
  try { wire(); } catch (e) { failSafe(); }
  askPersistentStorage();
  var hadLocal = false;
  try { hadLocal = !!localStorage.getItem(KEY); } catch (e) {}

  /* الفتح مش مستني أي حاجة: البرنامج بيفتح على طول من غير حساب */
  try { bootApp(); } catch (e) { failSafe(); }
  try { registerSW(); } catch (e) {}
  try { idbRestore(hadLocal); } catch (e) {}
}

/* استرجاع IndexedDB في الخلفية، بسقف 2.5 ثانية — عمره ما يعطّل فتح البرنامج */
function idbRestore(hadLocal) {
  var settled = false;
  var apply = function (v) {
    if (settled) return;
    settled = true;
    if (!v || (hadLocal && S.shop)) return;
    S = normalize(v);
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
    if (currentScreen === 'week' || currentScreen === 'home') {
      renderBrand(); renderWeek(); renderHome();
    }
  };
  var t = setTimeout(function () { settled = true; }, 2500);
  idbGet('state').then(function (v) { clearTimeout(t); apply(v); })
    .catch(function () { clearTimeout(t); settled = true; });
}

window.addEventListener('error', function () {
  var any = SCREENS.some(function (n) {
    var el = document.getElementById('s-' + n);
    return el && !el.hidden;
  });
  if (!any) failSafe();
});

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
