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
var BATCH_SIZE = 5;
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
           invoices: [], batch: 0, seq: 0,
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
  var b = S.batch;
  var pct = Math.min(1, b / BATCH_SIZE);
  var circ = 2 * Math.PI * 27;
  var fg = $('#ring-fg');
  fg.setAttribute('stroke-dasharray', String(circ));
  fg.setAttribute('stroke-dashoffset', String(circ * (1 - pct)));
  $('#ring-txt').textContent = b + '/' + BATCH_SIZE;

  var dots = '';
  for (var i = 0; i < BATCH_SIZE; i++) dots += '<span class="dot' + (i < b ? ' on' : '') + '"></span>';
  $('#dots').innerHTML = dots;

  if (b === 0) {
    $('#batch-title').textContent = 'لسه مفيش فواتير في الملخص';
    $('#batch-sub').textContent = 'كل 5 فواتير بنجمعهم في ملخص واحد';
  } else if (b < BATCH_SIZE) {
    $('#batch-title').textContent = 'فاضل ' + (BATCH_SIZE - b) + ' فواتير على الملخص';
    $('#batch-sub').textContent = 'الملخص بيتبعت لوحده لما تكمل 5';
  } else {
    $('#batch-title').textContent = 'الملخص جاهز ✅';
    $('#batch-sub').textContent = '5 فواتير مستنيين يتبعتوا';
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
    inp.addEventListener('input', recalcTotal);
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

function openForm(inv) {
  if (inv && inv.id === undefined) inv = null;   // ignore a click event passed by mistake
  editing = inv ? inv.id : null;
  $('#items').innerHTML = '';
  itemCount = 0;
  $('#f-customer').value = inv ? inv.customer : '';
  $('#f-phone').value = inv ? inv.cphone : '';
  if (inv && inv.seller && (S.sellers || []).indexOf(inv.seller) !== -1) S.lastSeller = inv.seller;
  var lines = (inv && inv.items && inv.items.length) ? inv.items : [{ name: '', price: '', qty: 1 }];
  lines.forEach(function (it) { addItemRow(it); });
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
function renderSummary(invs) {
  var W = 540;
  var rows = invs.length;
  var H = 190 + rows * 62 + 170;
  var o = newCanvas(W, H, 2);
  var ctx = o.ctx;
  var L = 46, R = W - 46, CW = R - L;

  ctx.fillStyle = '#F1F5F4';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = brandGradient(ctx, 0, 0, W, 170);
  ctx.fillRect(0, 0, W, 170);
  txt(ctx, 'ملخص الفواتير', W / 2, 52, { weight: '800', size: 26, color: '#FFFFFF', align: 'center' });
  var sname = S.shop || '';
  txt(ctx, sname, W / 2, 86, { weight: '500', size: fitSize(ctx, sname, 440, [15, 13, 12], '500'), color: 'rgba(255,255,255,.86)', align: 'center', maxWidth: 452 });
  var d1 = shortDate(invs[0].ts), d2 = shortDate(invs[invs.length - 1].ts);
  var range = d1 === d2 ? d1 : d1 + ' — ' + d2;
  txt(ctx, rows + ' فواتير · ' + range, W / 2, 116,
    { weight: '500', size: 12.5, color: 'rgba(255,255,255,.78)', align: 'center', maxWidth: 474 });

  ctx.save();
  ctx.shadowColor = 'rgba(15,23,42,.13)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, 22, 140, W - 44, H - 166, 22);
  ctx.fill();
  ctx.restore();

  var y = 186;
  invs.forEach(function (inv, i) {
    if (i > 0) { ctx.fillStyle = '#F1F5F4'; ctx.fillRect(L, y - 31, CW, 1); }
    var names = inv.items.map(function (it) { return it.name; }).join(' + ');
    txt(ctx, inv.customer, R - 10, y - 8, { weight: '700', size: 16, color: '#0F172A', maxWidth: 300 });
    txt(ctx, names, R - 10, y + 16, { weight: '500', size: 12.5, color: '#94A3B8', maxWidth: 300 });
    txt(ctx, money(inv.total), L + 10, y + 4, { weight: '800', size: 16, color: '#0F172A', align: 'left' });
    y += 62;
  });

  var grand = invs.reduce(function (a, i) { return a + i.total; }, 0);
  var ty = y + 8;
  ctx.fillStyle = brandGradient(ctx, L, ty, CW, 96);
  roundRect(ctx, L, ty, CW, 96, 18);
  ctx.fill();
  txt(ctx, 'إجمالي الملخص', R - 22, ty + 34, { weight: '700', size: 14, color: 'rgba(255,255,255,.88)' });
  txt(ctx, rows + ' فواتير مجمعة', R - 22, ty + 60, { weight: '500', size: 12, color: 'rgba(255,255,255,.7)' });
  txt(ctx, money(grand), L + 22, ty + 48, { weight: '800', size: 28, color: '#FFFFFF', align: 'left' });

  txt(ctx, 'ملخص تلقائي · كل 5 فواتير', W / 2, H - 34, { weight: '500', size: 12, color: '#94A3B8', align: 'center' });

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
    S.batch = Math.min(BATCH_SIZE, S.batch + 1);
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
  else if (S.batch >= BATCH_SIZE && S.invoices.length) { renderHome(); openSummary(); }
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
  $('#btn-add-item').addEventListener('click', function () {
    var row = addItemRow({ name: '', price: '', qty: 1 });
    row.querySelector('.name').focus();
  });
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
      if (S.batch >= BATCH_SIZE) { openSummary(); return; }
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
    sendImage(sumImg, 'ملخص-الفواتير.png', S.summaryPhone, function () { resetBatch(); });
  });

  $('#btn-dl-sum').addEventListener('click', function () {
    if (!sumImg) return;
    download(sumImg, 'ملخص-الفواتير.png');
    toast('الصورة اتحفظت في الموبايل');
  });

  $('#btn-reset-batch').addEventListener('click', resetBatch);

  $('#btn-settings').addEventListener('click', function () {
    $('#cfg-shop').value = S.shop;
    $('#cfg-phone').value = S.phone;
    renderSyncStatus();
    var acc = $('#account-line');
    if (acc) acc.textContent = sessionEmail() || 'مش مسجل دخول';
    $('#cfg-sum-phone').value = S.summaryPhone || '';
    $('#cfg-sellers').value = (S.sellers || []).join('، ');
    $('#cfg-batch-txt').textContent = S.batch + ' من ' + BATCH_SIZE;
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

  $('#btn-cfg-reset').addEventListener('click', resetBatch);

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
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  });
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
