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
var MAX_ITEMS = 40;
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
  showLogin();
}
var current = null;      // الفاتورة المعروضة
var currentImg = null;   // dataURL للفاتورة
var sumImg = null;       // dataURL للملخص
var deferredPrompt = null;

/* ---------- state ---------- */
function blankState() {
  return { shop: '', phone: '', summaryPhone: DEFAULT_SUMMARY_PHONE,
           sellers: DEFAULT_SELLERS.slice(), lastSeller: DEFAULT_SELLERS[0],
           invoices: [], batch: 0, seq: 0,   // batch: حقل قديم من ملخص الـ5، سايبينه عشان البيانات القديمة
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

/* ---------- الفترات: الأسبوع من السبت للجمعة ---------- */
var AR_DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
var AR_MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function startOfDay(ts) {
  var d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/* بداية الأسبوع المصري: السبت */
function startOfWeek(ts) {
  var d = new Date(startOfDay(ts));
  var back = (d.getDay() + 1) % 7;   // السبت = 0
  d.setDate(d.getDate() - back);
  return d.getTime();
}

function addDays(ts, n) {
  var d = new Date(ts);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

function invCountTxt(n) {
  if (!n) return 'مفيش فواتير';
  if (n === 1) return 'فاتورة واحدة';
  if (n === 2) return 'فاتورتين';
  if (n >= 3 && n <= 10) return n + ' فواتير';
  return n + ' فاتورة';
}

function periodRange(view, now) {
  now = now || Date.now();
  if (view === 'day') {
    var d0 = startOfDay(now);
    return { view: 'day', title: 'ملخص اليوم', short: 'النهاردة', label: arDate(now),
             shortLabel: AR_DAY_NAMES[new Date(d0).getDay()] + ' ' + shortDate(d0),
             from: d0, to: addDays(d0, 1) };
  }
  if (view === 'month') {
    var m = new Date(startOfDay(now));
    m.setDate(1);
    var mf = m.getTime();
    var nm = new Date(mf);
    nm.setMonth(nm.getMonth() + 1);
    return { view: 'month', title: 'ملخص الشهر', short: 'الشهر ده',
             label: AR_MONTH_NAMES[new Date(mf).getMonth()] + ' ' + new Date(mf).getFullYear(),
             shortLabel: AR_MONTH_NAMES[new Date(mf).getMonth()] + ' ' + new Date(mf).getFullYear(),
             from: mf, to: nm.getTime() };
  }
  if (view === 'all') {
    return { view: 'all', title: 'ملخص كل الفواتير', short: 'كل الفواتير',
             label: 'من أول فاتورة لحد النهاردة', shortLabel: 'كل الفواتير', from: 0, to: Infinity };
  }
  var wf = startOfWeek(now);
  var wt = addDays(wf, 7);
  return { view: 'week', title: 'ملخص الأسبوع', short: 'الأسبوع ده',
           label: 'السبت ' + shortDate(wf) + ' — الجمعة ' + shortDate(wt - 1),
           shortLabel: 'السبت ' + shortDate(wf).slice(0, 5) + ' — الجمعة ' + shortDate(wt - 1).slice(0, 5),
           from: wf, to: wt };
}

function invoicesIn(r) {
  return S.invoices.filter(function (inv) {
    var ts = Number(inv.ts) || 0;
    return ts >= r.from && ts < r.to;
  }).sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
}

function sumOf(invs) {
  return invs.reduce(function (a, inv) { return a + (Number(inv.total) || 0); }, 0);
}

/* أيام الفترة؛ الأسبوع في الملخص بيظهر 7 أيام، وعلى الشاشة الأيام اللي عدت بس */
function daysOf(range, invs, allWeek) {
  var out = [];
  if (range.view === 'all') return out;
  var today = startOfDay(Date.now());
  var end = (allWeek && range.view === 'week') ? range.to : Math.min(range.to, addDays(today, 1));
  var n = Math.round((end - range.from) / 86400000);
  if (!(n > 0)) return out;
  if (n > 31) n = 31;
  for (var i = 0; i < n; i++) {
    var s = addDays(range.from, i), e = addDays(s, 1);
    var day = invs.filter(function (inv) { return inv.ts >= s && inv.ts < e; });
    out.push({
      ts: s,
      label: AR_DAY_NAMES[new Date(s).getDay()],
      date: shortDate(s),
      count: day.length,
      total: sumOf(day),
      isToday: s === today
    });
  }
  if (range.view !== 'week') out = out.filter(function (d) { return d.count > 0; });
  return out;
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
var SCREENS = ['login', 'setup', 'home', 'form', 'invoice', 'summary', 'settings'];

function show(name) {
  SCREENS.forEach(function (n) {
    var el = document.getElementById('s-' + n);
    if (el) el.hidden = (n !== name);
  });
  $('#topbar').hidden = (name === 'setup' || name === 'login');
  window.scrollTo(0, 0);
}

/* ---------- home ---------- */
function renderHome() {
  renderSummaryCard();
  $('#btn-summary').hidden = !S.invoices.length;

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

  $('#shop-title').textContent = 'فواتير المعرض';
  $('#shop-sub').textContent = S.shop || S.phone || '';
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

/* ---------- form ---------- */
var itemCount = 0;
var editing = null;

function rowHasContent(row) {
  return !!(row.querySelector('.name').value.trim() || row.querySelector('.price').value.trim());
}

/* لو كتب في آخر سطر، سطر جديد بيفتح لوحده من غير ما الفوكس يتنقل */
function autoGrow(row) {
  var rows = $$('#items .item-row');
  if (!rows.length || rows[rows.length - 1] !== row) return;
  if (rows.length >= MAX_ITEMS) return;
  if (!rowHasContent(row)) return;
  addItemRow({ name: '', price: '', qty: 1 });
}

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
  });
  row.querySelectorAll('input').forEach(function (inp) {
    inp.addEventListener('input', function () {
      recalcTotal();
      autoGrow(row);
    });
  });
  recalcTotal();
  return row;
}

function readItems() {
  return $$('#items .item-row').map(function (row) {
    var name = row.querySelector('.name').value.trim();
    var price = toNum(row.querySelector('.price').value);
    var qty = toNum(row.querySelector('.qty').value) || 1;
    return { name: name, price: price, qty: qty };
  });
}

function recalcTotal() {
  var total = readItems().reduce(function (a, it) { return a + it.price * it.qty; }, 0);
  $('#f-total').textContent = money(total);
  return total;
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

/* ---------- عملاء سابقين ---------- */
var customerAutofill = '';   // آخر رقم اتملّى لوحده، عشان ما نكتبش فوق رقم كتبه بإيده

function customerIndex() {
  var seen = {}, out = [];
  for (var i = S.invoices.length - 1; i >= 0; i--) {
    var inv = S.invoices[i];
    var name = String(inv.customer || '').trim();
    if (!name) continue;
    var k = name.toLowerCase();
    if (seen[k]) continue;
    seen[k] = true;
    out.push({ name: name, phone: String(inv.cphone || '').trim(), ts: Number(inv.ts) || 0 });
  }
  return out;
}

function renderCustomerHints() {
  var list = customerIndex();
  var dl = $('#customers-list');
  if (dl) {
    dl.innerHTML = list.map(function (c) { return '<option value="' + esc(c.name) + '"></option>'; }).join('');
  }
  var box = $('#customer-chips');
  if (!box) return;
  var top = list.slice(0, 8);
  box.innerHTML = top.map(function (c) {
    return '<button type="button" class="chip" data-name="' + esc(c.name) + '">' + esc(c.name) + '</button>';
  }).join('');
  box.hidden = !top.length;
}

function customerByName(name) {
  var k = String(name || '').trim().toLowerCase();
  if (!k) return null;
  var list = customerIndex();
  for (var i = 0; i < list.length; i++) if (list[i].name.toLowerCase() === k) return list[i];
  return null;
}

/* يملّي رقم الواتساب من آخر فاتورة للعميل ده */
function fillCustomerPhone(name) {
  var hit = customerByName(name);
  var ph = $('#f-phone');
  if (!hit || !hit.phone || !ph) return false;
  var cur = ph.value.trim();
  if (cur && cur !== customerAutofill) return false;   // فيه رقم مكتوب بإيده، ما نغيروش
  ph.value = hit.phone;
  customerAutofill = hit.phone;
  return true;
}

function openForm(inv) {
  if (inv && inv.id === undefined) inv = null;   // ignore a click event passed by mistake
  editing = inv ? inv.id : null;
  $('#items').innerHTML = '';
  itemCount = 0;
  customerAutofill = '';
  $('#f-customer').value = inv ? inv.customer : '';
  $('#f-phone').value = inv ? inv.cphone : '';
  if (inv && inv.seller && (S.sellers || []).indexOf(inv.seller) !== -1) S.lastSeller = inv.seller;
  var lines = (inv && inv.items && inv.items.length) ? inv.items : [{ name: '', price: '', qty: 1 }];
  lines.forEach(function (it) { addItemRow(it); });
  if (inv) addItemRow({ name: '', price: '', qty: 1 });   // سطر فاضي جاهز للتعديل
  renderCustomerHints();
  $('#form-title').textContent = inv ? 'تعديل الفاتورة' : 'فاتورة جديدة';
  $('#form-submit').textContent = inv ? 'احفظ التعديل' : 'اعمل الفاتورة';
  renderSellerChips();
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
  g.addColorStop(0, '#0E7C6B');
  g.addColorStop(1, '#0A5E51');
  return g;
}

/* ---------- invoice image ---------- */
function renderInvoice(inv) {
  var W = 540;
  var rows = inv.items.length;
  var H = 560 + rows * 54;
  var o = newCanvas(W, H, 2);
  var ctx = o.ctx;
  var L = 46, R = W - 46;   // inner edges (card padding)
  var CW = R - L;

  // page
  ctx.fillStyle = '#F1F5F4';
  ctx.fillRect(0, 0, W, H);

  // brand header
  ctx.fillStyle = brandGradient(ctx, 0, 0, W, 150);
  ctx.fillRect(0, 0, W, 150);

  var shopName = inv.shop || S.shop || 'فاتورة';
  var nameSize = fitSize(ctx, shopName, 460, [25, 22, 19, 17], '800');
  txt(ctx, shopName, W / 2, 56, { weight: '800', size: nameSize, color: '#FFFFFF', align: 'center', maxWidth: 474 });
  txt(ctx, 'فاتورة #' + inv.no + ' · ' + shortDate(inv.ts) + ' · ' + timeStr(inv.ts), W / 2, 96,
    { weight: '500', size: 13, color: 'rgba(255,255,255,.82)', align: 'center', maxWidth: 474 });

  // card
  ctx.save();
  ctx.shadowColor = 'rgba(15,23,42,.13)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, 22, 118, W - 44, H - 144, 22);
  ctx.fill();
  ctx.restore();

  // customer / phone
  txt(ctx, 'العميل', R, 168, { weight: '600', size: 12.5, color: '#94A3B8' });
  txt(ctx, inv.customer, R, 196, { weight: '800', size: 20, color: '#0F172A', maxWidth: 250 });
  txt(ctx, 'واتساب', L, 168, { weight: '600', size: 12.5, color: '#94A3B8', align: 'left' });
  txt(ctx, inv.cphone, L, 196, { weight: '600', size: 15, color: '#334155', align: 'left', maxWidth: 170 });

  // seller pill
  var sTxt = 'الباع: ' + (inv.seller || '');
  setFont(ctx, '700', 13);
  var sW = ctx.measureText(sTxt).width + 28;
  ctx.fillStyle = '#F4F8F7';
  roundRect(ctx, R - sW, 212, sW, 30, 15);
  ctx.fill();
  txt(ctx, sTxt, R - 14, 227, { weight: '700', size: 13, color: '#0B5A4C' });

  // divider
  ctx.fillStyle = '#E8EEEC';
  ctx.fillRect(L, 258, CW, 1);

  // table head
  ctx.fillStyle = '#F4F8F7';
  roundRect(ctx, L, 274, CW, 34, 10);
  ctx.fill();
  txt(ctx, 'الصنف', R - 10, 291, { weight: '700', size: 12.5, color: '#64748B' });
  txt(ctx, 'الإجمالي', L + 10, 291, { weight: '700', size: 12.5, color: '#64748B', align: 'left' });

  // rows
  var y = 334;
  inv.items.forEach(function (it, i) {
    if (i > 0) { ctx.fillStyle = '#F1F5F4'; ctx.fillRect(L, y - 27, CW, 1); }
    txt(ctx, it.name, R - 10, y, { weight: '600', size: 15.5, color: '#0F172A', maxWidth: 330 });
    txt(ctx, nf.format(it.qty) + ' × ' + nf.format(it.price), R - 10, y + 23, { weight: '500', size: 12.5, color: '#94A3B8' });
    txt(ctx, nf.format(it.price * it.qty), L + 10, y + 11, { weight: '700', size: 16, color: '#0F172A', align: 'left' });
    y += 54;
  });

  // total box
  var ty = y + 6;
  ctx.fillStyle = '#E6F4F1';
  roundRect(ctx, L, ty, CW, 88, 16);
  ctx.fill();
  txt(ctx, 'الإجمالي', R - 20, ty + 30, { weight: '700', size: 14, color: '#0B5A4C' });
  txt(ctx, inv.items.length + (inv.items.length === 1 ? ' صنف' : ' أصناف'), R - 20, ty + 58, { weight: '500', size: 12.5, color: '#4F8C81' });
  txt(ctx, money(inv.total), L + 20, ty + 44, { weight: '800', size: 27, color: '#0A5E51', align: 'left' });

  // footer
  var fy = H - 74;
  ctx.fillStyle = '#E8EEEC';
  ctx.fillRect(L, fy - 24, CW, 1);
  txt(ctx, 'شكراً لتعاملكم', W / 2, fy, { weight: '700', size: 15, color: '#334155', align: 'center' });
  var sub = (inv.shop || S.shop || '');
  if (inv.sphone || S.phone) sub += (sub ? ' · ' : '') + (inv.sphone || S.phone);
  txt(ctx, sub, W / 2, fy + 24, { weight: '500', size: 12.5, color: '#94A3B8', align: 'center', maxWidth: CW });

  return o.c.toDataURL('image/png');
}

/* ---------- summary image ---------- */
function renderSummary(invs, range) {
  var W = 540;
  var days = daysOf(range, invs, true);
  var rows = Math.max(1, days.length);
  var yTop = 196;
  var H = yTop + rows * 48 + 176;
  var o = newCanvas(W, H, 2);
  var ctx = o.ctx;
  var L = 46, R = W - 46, CW = R - L;

  ctx.fillStyle = '#F1F5F4';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = brandGradient(ctx, 0, 0, W, 170);
  ctx.fillRect(0, 0, W, 170);
  txt(ctx, range.title, W / 2, 46, { weight: '800', size: 26, color: '#FFFFFF', align: 'center' });
  var sname = S.shop || '';
  txt(ctx, sname, W / 2, 80, { weight: '500', size: fitSize(ctx, sname, 440, [15, 13, 12], '500'), color: 'rgba(255,255,255,.86)', align: 'center', maxWidth: 452 });
  txt(ctx, range.label, W / 2, 108, { weight: '600', size: 13, color: 'rgba(255,255,255,.9)', align: 'center', maxWidth: 474 });
  txt(ctx, invCountTxt(invs.length), W / 2, 133, { weight: '500', size: 12.5, color: 'rgba(255,255,255,.78)', align: 'center' });

  ctx.save();
  ctx.shadowColor = 'rgba(15,23,42,.13)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, 22, 150, W - 44, H - 190, 22);
  ctx.fill();
  ctx.restore();

  var y = yTop;
  if (!days.length) {
    txt(ctx, 'مفيش تفاصيل يوم بيوم للفترة دي', W / 2, y + 24, { weight: '600', size: 14, color: '#64748B', align: 'center' });
    y += 48;
  }
  var max = days.reduce(function (m, d) { return Math.max(m, d.total); }, 0) || 1;
  days.forEach(function (d, i) {
    if (i > 0) { ctx.fillStyle = '#F1F5F4'; ctx.fillRect(L, y - 24, CW, 1); }
    if (d.isToday) {
      ctx.fillStyle = '#F1F8F6';
      roundRect(ctx, L - 6, y - 17, CW + 12, 42, 10);
      ctx.fill();
    }
    txt(ctx, d.label, R - 6, y - 7, { weight: '700', size: 15, color: d.count ? '#0F172A' : '#94A3B8' });
    txt(ctx, d.date, R - 6, y + 13, { weight: '500', size: 11.5, color: '#94A3B8' });
    var bx = 186, bw = 176;
    ctx.fillStyle = '#E8EDF2';
    roundRect(ctx, bx, y - 3, bw, 7, 4);
    ctx.fill();
    if (d.total > 0) {
      ctx.fillStyle = '#0E7C6B';
      roundRect(ctx, bx, y - 3, Math.max(6, Math.round(bw * d.total / max)), 7, 4);
      ctx.fill();
    }
    txt(ctx, d.count ? money(d.total) : '—', L + 6, y + 2,
      { weight: '700', size: 13, color: d.count ? '#0A5E51' : '#B6C2CE', align: 'left' });
    y += 48;
  });

  var grand = sumOf(invs);
  var ty = y + 14;
  ctx.fillStyle = brandGradient(ctx, L, ty, CW, 96);
  roundRect(ctx, L, ty, CW, 96, 18);
  ctx.fill();
  txt(ctx, 'إجمالي ' + range.title.replace('ملخص ', ''), R - 22, ty + 34, { weight: '700', size: 14, color: 'rgba(255,255,255,.88)' });
  txt(ctx, invCountTxt(invs.length), R - 22, ty + 60, { weight: '500', size: 12, color: 'rgba(255,255,255,.72)' });
  txt(ctx, money(grand), L + 22, ty + 48, { weight: '800', size: 28, color: '#FFFFFF', align: 'left' });

  txt(ctx, 'ملخص أسبوعي · من السبت للجمعة', W / 2, H - 22, { weight: '500', size: 12, color: '#94A3B8', align: 'center' });

  return o.c.toDataURL('image/png');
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
  var inv = editing ? findInvoice(editing) : null;

  if (inv) {
    inv.customer = customer;
    inv.cphone = cphone;
    inv.items = items;
    inv.total = total;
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
      ts: Date.now(),
      seller: S.lastSeller || (S.sellers && S.sellers[0]) || '',
      shop: S.shop,
      sphone: S.phone,
      updated_at: Date.now()
    };
    S.invoices.push(inv);
    saveState();
    queuePush(inv.id);
  }
  editing = null;

  current = inv;
  currentImg = renderInvoice(inv);
  $('#invoice-img').src = currentImg;
  show('invoice');
}

/* ---------- summary ---------- */
var sumView = 'week';   // العرض الافتراضي: الأسبوع

function renderSummaryCard() {
  var r = periodRange(sumView);
  var invs = invoicesIn(r);
  var t = $('#sum-title');
  if (!t) return;
  t.textContent = r.title;
  $('#sum-range').textContent = r.shortLabel || r.label;
  $('#sum-total').textContent = money(sumOf(invs));
  $('#sum-count').textContent = invCountTxt(invs.length);
  var sb = $('#btn-summary');
  if (sb) sb.textContent = '📊 اعرض ' + r.title;

  $$('#period-chips .chip').forEach(function (c) {
    c.classList.toggle('on', c.getAttribute('data-view') === sumView);
  });

  var days = daysOf(r, invs);
  var box = $('#sum-days');
  if (!box) return;
  if (!days.length || !invs.length) { box.innerHTML = ''; box.hidden = true; return; }
  box.hidden = false;
  var max = days.reduce(function (m, d) { return Math.max(m, d.total); }, 0) || 1;
  box.innerHTML = days.map(function (d) {
    var pct = d.total > 0 ? Math.max(4, Math.round((d.total / max) * 100)) : 0;
    return '<div class="day' + (d.isToday ? ' today' : '') + '">' +
      '<span class="dn">' + esc(d.label) + '<i>' + esc(d.date) + '</i></span>' +
      '<span class="bar"><i style="width:' + pct + '%"></i></span>' +
      '<span class="dv">' + (d.count ? money(d.total) : '—') + '</span>' +
    '</div>';
  }).join('');
}

function openSummary() {
  var r = periodRange(sumView);
  var invs = invoicesIn(r);
  if (!invs.length) { toast('مفيش فواتير في ' + r.short); return; }
  sumImg = renderSummary(invs, r);
  $('#summary-img').src = sumImg;
  var st = $('#sum-screen-title');
  if (st) st.textContent = r.title;
  var h = $('#sum-hint');
  if (h) h.textContent = r.label + ' · ' + invCountTxt(invs.length) + ' · بيتجهز لرقم ' + (S.summaryPhone || '');
  show('summary');
}

function deleteInvoice(inv) {
  if (!inv) return;
  if (!window.confirm('هتمسح الفاتورة رقم ' + inv.no + ' نهائي. متأكد؟')) return;
  var idx = S.invoices.indexOf(inv);
  if (idx === -1) return;
  S.invoices.splice(idx, 1);
  S.tombstones[inv.id] = Date.now();
  saveState();
  queuePush(inv.id);
  current = null;
  currentImg = null;
  renderHome();
  show('home');
  toast('الفاتورة اتمسحت');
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
    saveState();
    renderHome();
  }
  return changed;
}

function syncNow(manual) {
  if (!session) return Promise.resolve(false);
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
  if (!navigator.onLine) txt = 'في انتظار نت';
  else if (SYNC.syncing) txt = 'بيزامن دلوقتي…';
  else if (SYNC.error) txt = 'تعذرت المزامنة، هنعيد المحاولة';
  else if (S.sync.lastSync) txt = 'آخر مزامنة: ' + timeStr(S.sync.lastSync);
  else txt = 'لسه مزامناش';
  if (S.queue.length && !SYNC.syncing) txt += ' · ' + S.queue.length + ' مستني';
  el.textContent = txt;
}

function startSync() {
  window.addEventListener('online', function () { renderSyncStatus(); syncNow(); });
  window.addEventListener('offline', function () { renderSyncStatus(); });
  setInterval(function () { syncNow(); }, SYNC_EVERY_MS);
  renderSyncStatus();
  syncNow();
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
  if (!session) { toast('سجّل دخول الأول'); return; }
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
  else { renderHome(); show('home'); }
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
    show('home');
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
  $('#btn-summary').addEventListener('click', openSummary);

  var pchips = $('#period-chips');
  if (pchips) {
    pchips.addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (!b) return;
      sumView = b.getAttribute('data-view') || 'week';
      renderSummaryCard();
    });
  }

  /* اقتراحات العملاء: داتاليست + شيبس للسابقين، وملء رقم الواتساب */
  var custEl = $('#f-customer');
  if (custEl) {
    custEl.addEventListener('input', function () { fillCustomerPhone(custEl.value); });
    custEl.addEventListener('change', function () { fillCustomerPhone(custEl.value); });
    custEl.addEventListener('focus', function () { renderCustomerHints(); });
    custEl.addEventListener('blur', function () {
      setTimeout(function () {
        var box = $('#customer-chips');
        if (box && !box.contains(document.activeElement)) box.hidden = true;
      }, 180);
    });
  }
  var custChips = $('#customer-chips');
  if (custChips) {
    custChips.addEventListener('mousedown', function (e) { e.preventDefault(); });
    custChips.addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (!b || !custEl) return;
      var name = b.getAttribute('data-name') || '';
      custEl.value = name;
      customerAutofill = '';
      fillCustomerPhone(name);
      var ph = $('#f-phone');
      if (ph && !ph.value.trim()) ph.focus();
    });
  }
  $('#btn-form-back').addEventListener('click', function () { renderHome(); show('home'); });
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
      renderHome(); show('home');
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
    sendImage(sumImg, 'ملخص-الأسبوع.png', S.summaryPhone, function () { renderHome(); show('home'); });
  });

  $('#btn-dl-sum').addEventListener('click', function () {
    if (!sumImg) return;
    download(sumImg, 'ملخص-الأسبوع.png');
    toast('الصورة اتحفظت في الموبايل');
  });

  $('#btn-settings').addEventListener('click', function () {
    $('#cfg-shop').value = S.shop;
    $('#cfg-phone').value = S.phone;
    renderSyncStatus();
    var acc = $('#account-line');
    if (acc) acc.textContent = sessionEmail() || 'مش مسجل دخول';
    $('#cfg-sum-phone').value = S.summaryPhone || '';
    $('#cfg-sellers').value = (S.sellers || []).join('، ');
    var wk = $('#cfg-week-txt');
    if (wk) {
      var wr = periodRange('week');
      var wi = invoicesIn(wr);
      wk.textContent = invCountTxt(wi.length) + ' · ' + money(sumOf(wi)) + ' · ' + wr.label;
    }
    $('#btn-install').hidden = !deferredPrompt;
    show('settings');
  });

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

  $('#btn-cfg-week').addEventListener('click', openSummary);

  $('#login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var email = $('#login-email').value.trim();
    var pass = $('#login-password').value;
    var errEl = $('#login-error');
    var btn = $('#login-submit');
    if (!email || !pass) { errEl.textContent = 'اكتب الإيميل والباسورد'; errEl.hidden = false; return; }
    errEl.hidden = true;
    btn.disabled = true;
    btn.textContent = 'بيدخل…';
    signIn(email, pass).then(function () {
      btn.disabled = false;
      btn.textContent = 'دخول';
      $('#login-password').value = '';
      bootApp();
      toast('أهلاً بيك 👋');
      syncNow();
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = 'دخول';
      var msg = String(err && err.message || '');
      if (/invalid|credential|grant/i.test(msg)) errEl.textContent = 'الإيميل أو الباسورد غلط. جرب تاني.';
      else if (!navigator.onLine) errEl.textContent = 'مفيش نت. أول دخول محتاج نت.';
      else errEl.textContent = 'مش قادر أسجل دخول دلوقتي. جرب تاني بعد شوية.';
      errEl.hidden = false;
    });
  });

  $('#btn-logout').addEventListener('click', function () {
    if (!window.confirm('هتخرج من الحساب. فواتيرك هتفضل على الموبايل، وهتظهر تاني لما تسجل دخول. متأكد؟')) return;
    session = null;
    saveSession(null);
    showLogin();
    toast('خرجت من الحساب');
  });

  $('#btn-sync').addEventListener('click', function () { syncNow(true); });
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
    navigator.serviceWorker.register('sw.js').catch(function () {});
  };
  // لو الصفحة خلصت تحميل قبل ما نوصل هنا، نسجل على طول بدل ما نستنى load اللي عدى
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go);
}

function init() {
  wire();
  askPersistentStorage();
  var hadLocal = false;
  try { hadLocal = !!localStorage.getItem(KEY); } catch (e) {}

  idbGet('state').then(function (v) {
    if (v && (!hadLocal || !S.shop)) {
      S = normalize(v);
      try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
    }
  }).catch(function () {}).then(function () {
    registerSW();
    if (!session) { showLogin(); return; }
    bootApp();
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
