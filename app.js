/* فواتير المعرض — نسخة 2.1
   بناء من الأول: شاشة واحدة بس في الـ DOM في أي لحظة، ومكدس تنقّل حقيقي. */
'use strict';

var VERSION = '2.1';
var KEY = 'fawatery.v1';
var PTS_PER_100 = 5, PTS_TARGET = 500, AC_LIMIT = 6;
var CURRENCY = 'ج.م';
var DEFAULT_SELLERS = ['يوسف', 'أ. هاني', 'محمد'];
var DEFAULT_SUMMARY_PHONE = '01032183708';
var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
var DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
var PERIODS = [['day', 'اليوم'], ['week', 'الأسبوع'], ['month', 'الشهر'], ['year', 'السنة'], ['all', 'الكل']];

var S = null;            /* الحالة الوحيدة */
var route = { name: 'setup', params: {} };
var stack = [];          /* مكدس الرجوع */
var draft = null;        /* الفاتورة اللي بتتكتب دلوقتي */
var ui = { period: 'day', weekOffset: 0, q: '', ac: -1 };
var booted = false;

/* ---------------- أدوات ---------------- */
var nf;
try { nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }); }
catch (e) { nf = { format: function (n) { return String(n); } }; }

function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function num(n) { var v = Number(n); return isFinite(v) ? v : 0; }
function fmt(n) { return nf.format(Math.round(num(n) * 100) / 100); }
function money(n) { return fmt(n) + ' ' + CURRENCY; }
function roundPts(n) { return Math.round(num(n) * 10) / 10; }

function toNum(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  s = s.replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); });
  s = s.replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); });
  s = s.replace(/[,\u066C\s]/g, '').replace(/[^\d.\-]/g, '');
  var n = parseFloat(s);
  return isFinite(n) ? n : 0;
}
function digits(p) { return String(p == null ? '' : p).replace(/\D/g, ''); }
function normPhone(p) {
  var d = digits(p);
  if (d.indexOf('00') === 0) d = d.slice(2);
  if (d.indexOf('20') === 0 && d.length > 10) d = d.slice(2);
  if (d.charAt(0) === '0') d = d.slice(1);
  return d;
}
function waNumber(p) {
  var d = digits(p);
  if (!d) return '';
  if (d.indexOf('00') === 0) return d.slice(2);
  if (d.indexOf('20') === 0) return d;
  if (d.charAt(0) === '0') return '20' + d.slice(1);
  if (d.length === 10) return '20' + d;
  return d;
}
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
function uid() { return 'inv' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

/* ---------------- التواريخ ---------------- */
function startOfDay(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x; }
function weekStartFor(d) {
  var x = startOfDay(d);
  var diff = (x.getDay() + 1) % 7;   /* السبت = بداية الأسبوع */
  x.setDate(x.getDate() - diff);
  return x;
}
function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
function shortDate(ts) { var d = new Date(num(ts)); return d.getDate() + ' ' + MONTHS[d.getMonth()]; }
function timeStr(ts) {
  var d = new Date(num(ts)), h = d.getHours(), m = d.getMinutes();
  var ap = h < 12 ? 'ص' : 'م', hh = h % 12;
  if (hh === 0) hh = 12;
  return hh + ':' + (m < 10 ? '0' : '') + m + ' ' + ap;
}
function fullDate(ts) {
  var d = new Date(num(ts));
  return DAYS[(d.getDay() + 1) % 7] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
}
function invoicesWord(n) {
  if (n === 1) return 'فاتورة واحدة';
  if (n === 2) return 'فاتورتين';
  if (n >= 3 && n <= 10) return n + ' فواتير';
  return n + ' فاتورة';
}

/* ---------------- الحالة ---------------- */
function blankState() {
  return {
    shop: '', phone: '', summaryPhone: DEFAULT_SUMMARY_PHONE,
    sellers: DEFAULT_SELLERS.slice(), lastSeller: DEFAULT_SELLERS[0],
    invoices: [], batch: 0, seq: 0,
    redeemed: {}, alerted: {},
    sync: { lastSync: 0 }, queue: [], tombstones: {}
  };
}

function normalizeInvoice(v) {
  v = v || {};
  var items = Array.isArray(v.items) ? v.items.map(function (it) {
    return { name: String((it && it.name) || ''), price: num(it && it.price), qty: num(it && it.qty) || 1 };
  }) : [];
  return {
    id: String(v.id || uid()),
    no: num(v.no),
    customer: String(v.customer || ''),
    cphone: String(v.cphone || ''),
    items: items,
    total: num(v.total) || items.reduce(function (a, it) { return a + it.price * it.qty; }, 0),
    mfg: num(v.mfg),
    ts: num(v.ts) || Date.now(),
    seller: String(v.seller || ''),
    shop: String(v.shop || ''),
    sphone: String(v.sphone || ''),
    updated_at: num(v.updated_at) || num(v.ts) || Date.now()
  };
}

function normalize(d) {
  var s = blankState();
  if (!d || typeof d !== 'object') return s;
  if (typeof d.shop === 'string') s.shop = d.shop;
  if (typeof d.phone === 'string') s.phone = d.phone;
  if (typeof d.summaryPhone === 'string' && d.summaryPhone) s.summaryPhone = d.summaryPhone;
  if (Array.isArray(d.sellers) && d.sellers.length) {
    s.sellers = d.sellers.filter(function (x) { return typeof x === 'string' && x; });
    if (!s.sellers.length) s.sellers = DEFAULT_SELLERS.slice();
  }
  if (typeof d.lastSeller === 'string' && d.lastSeller) s.lastSeller = d.lastSeller;
  s.invoices = Array.isArray(d.invoices) ? d.invoices.map(normalizeInvoice) : [];
  s.batch = num(d.batch);
  s.seq = num(d.seq) || s.invoices.length;
  if (d.redeemed && typeof d.redeemed === 'object') s.redeemed = d.redeemed;
  if (d.alerted && typeof d.alerted === 'object') s.alerted = d.alerted;
  if (d.sync && typeof d.sync.lastSync === 'number') s.sync.lastSync = d.sync.lastSync;
  if (Array.isArray(d.queue)) s.queue = d.queue.filter(function (x) { return typeof x === 'string'; });
  if (d.tombstones && typeof d.tombstones === 'object') s.tombstones = d.tombstones;
  return s;
}

function readLocal() {
  try {
    var raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) { return null; }
}

function loadState() {
  var d = readLocal();
  return d ? normalize(d) : blankState();
}

function saveState() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('مش قادر يحفظ على الجهاز'); }
  idbSet('state', S);
}

/* نسخة احتياطية صغيرة في IndexedDB — بترجع البيانات لو الـ localStorage اتمسح */
var dbPromise = null;
function idbOpen() {
  if (dbPromise) return dbPromise;
  if (!window.indexedDB) return Promise.reject(new Error('no idb'));
  dbPromise = new Promise(function (res, rej) {
    var r = indexedDB.open('fawatery', 1);
    r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv'); };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error); };
  });
  return dbPromise;
}
function idbSet(k, v) {
  idbOpen().then(function (db) {
    var tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(v, k);
  }).catch(function () {});
}
function idbGet(k) {
  return idbOpen().then(function (db) {
    return new Promise(function (res, rej) {
      var r = db.transaction('kv', 'readonly').objectStore('kv').get(k);
      r.onsuccess = function () { res(r.result || null); };
      r.onerror = function () { rej(r.error); };
    });
  }).catch(function () { return null; });
}

/* ---------------- حساب الفاتورة ---------------- */
function mfgOf(inv) { return Math.max(0, num(inv && inv.mfg)); }
function grand(inv) { return num(inv && inv.total) + mfgOf(inv); }
function itemsTotal(inv) {
  return (inv.items || []).reduce(function (a, it) { return a + num(it.price) * num(it.qty); }, 0);
}
function custKey(inv) { return normPhone(inv && inv.cphone) || ('n:' + normName(inv && inv.customer)); }
function ptsOf(inv) { return grand(inv) / 100 * PTS_PER_100; }

function earnedPoints(key) {
  return S.invoices.reduce(function (a, inv) { return custKey(inv) === key ? a + ptsOf(inv) : a; }, 0);
}
function balancePoints(key) {
  return roundPts(earnedPoints(key) - num(S.redeemed && S.redeemed[key]));
}

/* العملاء: آخر اسم ورقم لكل عميل من الفواتير */
function customerIndex() {
  var map = {}, order = [];
  S.invoices.forEach(function (inv) {
    var name = String(inv.customer || '').trim();
    var k = custKey(inv);
    if (!k) return;
    var ts = num(inv.ts);
    var rec = map[k];
    if (!rec) {
      map[k] = { key: k, name: name, phone: String(inv.cphone || ''), ts: ts, count: 1, total: grand(inv) };
      order.push(k);
      return;
    }
    rec.count++;
    rec.total += grand(inv);
    if (ts >= rec.ts) { rec.ts = ts; rec.name = name; if (inv.cphone) rec.phone = String(inv.cphone); }
    else if (!rec.phone && inv.cphone) rec.phone = String(inv.cphone);
  });
  var out = order.map(function (k) { return map[k]; });
  out.sort(function (a, b) { return b.ts - a.ts; });
  return out;
}

/* ---------------- التنقّل: شاشة واحدة + مكدس رجوع ---------------- */
function sameParams(a, b) { return JSON.stringify(a || {}) === JSON.stringify(b || {}); }

function render() {
  var view = VIEWS[route.name] || VIEWS.setup;
  var html;
  try { html = view(route.params || {}); }
  catch (e) {
    html = '<div class="card"><h2>حصلت مشكلة في الشاشة دي</h2>' +
      '<p class="muted">ارجع وحاول تاني.</p>' +
      '<button class="btn primary" data-act="root">رجوع</button></div>';
  }
  document.getElementById('app').innerHTML =
    '<div class="view" data-view="' + esc(route.name) + '">' + html + '</div>';
  ui.ac = -1;
  var after = AFTER[route.name];
  if (after) { try { after(route.params || {}); } catch (e) {} }
  window.scrollTo(0, 0);
}

/* فتح شاشة جديدة: بيسجّل اللي إحنا فيه في المكدس */
function nav(name, params) {
  var next = { name: name, params: params || {} };
  if (next.name === route.name && sameParams(next.params, route.params)) return;
  stack.push({ name: route.name, params: route.params });
  route = next;
  render();
  try { history.pushState({ nav: stack.length }, ''); } catch (e) {}
}

/* رجوع: بيرجع للشاشة اللي جه منها فعلًا */
function back() {
  var prev = stack.length ? stack.pop() : null;
  if (!prev) prev = { name: S.shop ? 'home' : 'setup', params: {} };
  route = prev;
  render();
  try { history.replaceState({ nav: stack.length }, ''); } catch (e) {}
}

/* استبدال الشاشة الحالية من غير ما نضيف للمكدس (بعد الحفظ مثلًا) */
function swap(name, params) {
  route = { name: name, params: params || {} };
  render();
  try { history.replaceState({ nav: stack.length }, ''); } catch (e) {}
}

/* استبدال الشاشة الحالية من غير ما نضيف للمكدس (للجذر) */
function reset(name, params) {
  stack = [];
  route = { name: name, params: params || {} };
  render();
  try { history.replaceState({ nav: 0 }, ''); } catch (e) {}
}

function root() { reset(S.shop ? 'home' : 'setup', {}); }

function toast(msg) {
  var box = document.getElementById('toast');
  if (!box) return;
  box.textContent = msg;
  box.className = 'show';
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { box.className = ''; }, 2800);
}
/* ---------------- الشاشات ---------------- */
var VIEWS = {};
var AFTER = {};

function topbarHTML() {
  var back = stack.length > 0
    ? '<button class="icon-btn" data-act="back" aria-label="رجوع">→</button>' : '';
  return '<div class="topbar">' + back +
    '<div class="brand"><div class="logo">ف</div><div>' +
    '<h1>فواتير المعرض</h1><small>' + esc(S.shop || S.phone || 'على جهازك') + '</small>' +
    '</div></div>' +
    '<button class="icon-btn" data-act="nav-settings" aria-label="الإعدادات">⚙</button>' +
    '</div>';
}

function headHTML(title, backAct, cls) {
  return '<div class="head' + (cls ? ' ' + cls : '') + '">' +
    '<button class="icon-btn" data-act="' + (backAct || 'back') + '" aria-label="رجوع">→</button>' +
    '<b>' + esc(title) + '</b>' +
    '</div>';
}

/* ---------------- 1) البداية ---------------- */
VIEWS.setup = function () {
  var shop = S.shop || 'الهداية للأدوات الصحية وفلاتر المياه';
  return '<div class="card" style="text-align:center;padding:26px 18px">' +
    '<div class="logo" style="margin:0 auto 12px;width:52px;height:52px;border-radius:16px;font-size:22px">ف</div>' +
    '<h2 style="margin-bottom:6px">فواتير المعرض</h2>' +
    '<p class="muted" style="margin:0">اعمل فاتورة في ثانية، وابعتها صورة على واتساب.</p>' +
    '</div>' +
    '<div class="card">' +
    '<h2>بياناتك مرة واحدة بس</h2>' +
    '<p class="muted" style="margin:0 0 14px">هتتحفظ على الموبايل وتظهر في كل فاتورة.</p>' +
    '<div class="stack">' +
    '<div class="field"><label for="set-shop">اسم المحل أو اسمك</label>' +
    '<input id="set-shop" data-f="shop" autocomplete="organization" value="' + esc(shop) + '"></div>' +
    '<div class="field"><label for="set-phone">رقم واتساب بتاعك</label>' +
    '<input id="set-phone" data-f="phone" inputmode="tel" placeholder="01xxxxxxxxx" autocomplete="tel" value="' + esc(S.phone) + '"></div>' +
    '<button class="btn primary" data-act="setup-save">يلا نبدأ</button>' +
    '</div></div>' +
    '<p class="hint">مش بنسألك على إيميل ولا باسورد. بياناتك على جهازك بس.</p>';
};

/* ---------------- 2) الرئيسية ---------------- */
function batchInvoices() {
  var n = Math.min(Math.max(0, num(S.batch)), S.invoices.length);
  return n ? S.invoices.slice(S.invoices.length - n) : [];
}

function invoiceRowHTML(inv) {
  var first = (inv.items && inv.items[0] && inv.items[0].name) || 'فاتورة';
  var extra = inv.items && inv.items.length > 1 ? ' +' + (inv.items.length - 1) : '';
  return '<div class="inv" data-act="open-inv" data-id="' + esc(inv.id) + '">' +
    '<div class="no">' + (inv.no || '') + '</div>' +
    '<div class="who"><b>' + esc(inv.customer || 'بدون اسم') + '</b>' +
    '<small>' + esc(first) + extra + ' · ' + esc(timeStr(inv.ts)) + '</small></div>' +
    '<div class="amt">' + esc(money(grand(inv))) + '</div></div>';
}

function invoiceListHTML(q) {
  var nq = normName(q);
  var list = S.invoices.slice().reverse().filter(function (inv) {
    if (!nq) return true;
    if (normName(inv.customer).indexOf(nq) !== -1) return true;
    if (digits(inv.cphone).indexOf(digits(q)) !== -1 && digits(q)) return true;
    return (inv.items || []).some(function (it) { return normName(it.name).indexOf(nq) !== -1; });
  });
  if (!list.length) {
    return '<div class="empty">' + (nq ? 'مفيش فواتير بالاسم ده.' : 'لسه مفيش فواتير. اضغط "فاتورة جديدة" وابدأ.') + '</div>';
  }
  return '<div class="list">' + list.slice(0, 60).map(invoiceRowHTML).join('') + '</div>';
}

VIEWS.home = function () {
  var b = Math.min(num(S.batch), S.invoices.length);
  var circ = 2 * Math.PI * 27;
  var batchTotal = batchInvoices().reduce(function (a, i) { return a + grand(i); }, 0);
  var dash = b ? circ * (1 - Math.min(1, b / 10)) : circ;
  var html = topbarHTML();
  html += '<div class="card"><div class="counter">' +
    '<div class="ring"><svg width="64" height="64" viewBox="0 0 64 64">' +
    '<circle cx="32" cy="32" r="27" fill="none" stroke="#E8EDF2" stroke-width="7"></circle>' +
    '<circle cx="32" cy="32" r="27" fill="none" stroke="#1D4ED8" stroke-width="7" stroke-linecap="round" ' +
    'stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + dash.toFixed(1) + '"></circle></svg>' +
    '<b>' + b + '</b></div>' +
    '<div class="txt"><b>' + (b ? invoicesWord(b) + ' في الملخص' : 'لسه مفيش ملخص') + '</b>' +
    '<span>' + (b ? 'إجمالي الملخص ' + esc(money(batchTotal)) : 'الملخص بيلم الفواتير اللي بتختارها') + '</span></div>' +
    '</div></div>';
  html += '<button class="btn primary" data-act="nav-form" style="padding:19px"><span class="big">＋</span> فاتورة جديدة</button>';
  html += '<div class="row2">' +
    '<button class="btn ghost" data-act="nav-week">الأسبوع</button>' +
    '<button class="btn ghost" data-act="nav-stats">الإحصائيات</button></div>';
  html += '<div class="row2">' +
    '<button class="btn ghost" data-act="nav-cust">العملاء والنقط</button>' +
    (b >= 2 ? '<button class="btn outline" data-act="nav-summary">ملخص ' + b + '</button>'
            : '<button class="btn ghost" data-act="nav-settings">الإعدادات</button>') + '</div>';
  html += '<div class="field" style="margin-top:4px">' +
    '<input data-f="q" placeholder="ابحث باسم العميل أو الصنف" autocomplete="off" value="' + esc(ui.q) + '"></div>';
  html += '<div id="invlist">' + invoiceListHTML(ui.q) + '</div>';
  html += '<p class="hint">' + (S.invoices.length ? 'اضغط على أي فاتورة تفتحها وتعدلها أو تبعتها.' : 'كل حاجة محفوظة على الموبايل.') + '</p>';
  return html;
};

/* ---------------- 3) الفاتورة (جديدة / تعديل) ---------------- */
function blankDraft() {
  return { id: null, no: 0, ts: 0, customer: '', cphone: '', seller: S.lastSeller || S.sellers[0] || '',
           mfg: '', items: [{ name: '', qty: '1', price: '' }] };
}

function draftFrom(inv) {
  return {
    id: inv.id, no: inv.no, ts: inv.ts, customer: inv.customer, cphone: inv.cphone,
    seller: inv.seller || S.lastSeller || '',
    mfg: mfgOf(inv) ? String(mfgOf(inv)) : '',
    items: (inv.items || []).map(function (it) {
      return { name: it.name || '', qty: String(it.qty || 1), price: it.price ? String(it.price) : '' };
    })
  };
}

function rowHTML(i, it) {
  return '<div class="irow">' +
    '<input class="iname" data-row="' + i + '" data-k="name" value="' + esc(it.name) + '" placeholder="اسم الصنف" autocomplete="off">' +
    '<input data-row="' + i + '" data-k="qty" inputmode="decimal" value="' + esc(it.qty) + '" aria-label="الكمية">' +
    '<input data-row="' + i + '" data-k="price" inputmode="decimal" value="' + esc(it.price) + '" placeholder="السعر" aria-label="السعر">' +
    '<button class="del" type="button" data-act="row-del" data-row="' + i + '" aria-label="امسح السطر">✕</button>' +
    '</div>';
}

function itemRowsHTML() {
  var rows = draft.items.map(function (it, i) { return rowHTML(i, it); }).join('');
  return '<div class="irow-lbl"><span>الصنف</span><span>الكمية</span><span>السعر</span><span></span></div>' +
    '<div class="irows" id="irows">' + rows + '</div>';
}

function sellerChipsHTML() {
  return '<div class="chips">' + (S.sellers || []).map(function (s) {
    return '<button type="button" class="chip' + (s === draft.seller ? ' on' : '') + '" data-act="pick-seller" data-name="' + esc(s) + '">' + esc(s) + '</button>';
  }).join('') + '</div>';
}

VIEWS.form = function () {
  if (!draft) draft = blankDraft();
  var editing = !!draft.id;
  var html = headHTML(editing ? 'تعديل فاتورة رقم ' + draft.no : 'فاتورة جديدة');
  html += '<form id="inv-form" class="card stack" novalidate>';
  html += '<div class="field"><label for="f-cust">اسم العميل</label>' +
    '<input id="f-cust" data-f="customer" value="' + esc(draft.customer) + '" placeholder="اسم العميل" autocomplete="off">' +
    '<div class="ac" id="ac" hidden></div></div>';
  html += '<div class="field"><label for="f-phone">واتساب العميل</label>' +
    '<input id="f-phone" data-f="cphone" inputmode="tel" value="' + esc(draft.cphone) + '" placeholder="01xxxxxxxxx" autocomplete="off"></div>';
  html += '<div class="pts" id="pts" hidden>' +
    '<div class="pts-top"><span id="pts-name">نقط العميل</span><b id="pts-val">0 من ' + PTS_TARGET + '</b></div>' +
    '<div class="bar"><i id="pts-bar" style="width:0%"></i></div>' +
    '<div class="pts-sub" id="pts-sub"></div></div>';
  html += '<div><div class="items-head"><b>مين الباع؟</b></div>' + sellerChipsHTML() + '</div>';
  html += '<div><div class="items-head"><b>الأصناف</b><span class="muted" style="font-size:11.5px">سطر جديد بييجي لوحده</span></div>' +
    itemRowsHTML() + '</div>';
  html += '<div class="field"><label for="f-mfg">مصنعية (اختياري)</label>' +
    '<input id="f-mfg" data-f="mfg" inputmode="decimal" value="' + esc(draft.mfg) + '" placeholder="سيبها فاضية لو مفيش"></div>';
  html += '<div class="totals">' +
    '<div class="trow"><span>إجمالي البضاعة</span><b id="t-sub">0 ' + CURRENCY + '</b></div>' +
    '<div class="trow" id="t-mfg-row" hidden><span>المصنعية</span><b id="t-mfg">0 ' + CURRENCY + '</b></div>' +
    '<div class="tdiv"></div>' +
    '<div class="tgrand"><span>الإجمالي المطلوب</span><b id="t-grand">0 ' + CURRENCY + '</b></div></div>';
  html += '<button class="btn primary" type="submit" id="f-save">' + (editing ? 'حفظ التعديل' : 'اعمل الفاتورة') + '</button>';
  html += '</form>';
  html += '<p class="hint">السعر والكمية أرقام بس. الإجمالي بيتحسب لوحده.</p>';
  return html;
};

AFTER.form = function () {
  updateTotals();
  updatePts();
};

/* ---------------- 4) معاينة الفاتورة ---------------- */
VIEWS.invoice = function (p) {
  var inv = findInvoice(p.id);
  if (!inv) return '<div class="card"><h2>الفاتورة مش موجودة</h2>' +
    '<button class="btn primary" data-act="back">رجوع</button></div>';
  return headHTML('الفاتورة جاهزة') +
    '<div class="shot"><img id="inv-img" alt="الفاتورة"></div>' +
    '<div class="stack">' +
    '<button class="btn wa" data-act="share-inv" data-id="' + esc(inv.id) + '">ابعتها على واتساب</button>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="edit-inv" data-id="' + esc(inv.id) + '">عدّل الفاتورة</button>' +
    '<button class="btn danger" data-act="del-inv" data-id="' + esc(inv.id) + '">امسح الفاتورة</button></div>' +
    '<button class="btn ghost" data-act="dl-inv" data-id="' + esc(inv.id) + '">⬇ نزّل الصورة</button>' +
    '</div>' +
    '<p class="hint">واتساب هيفتح على شات العميل. الصورة اتنسخت، دوس في خانة الكتابة واختار "لصق" وبعدين إرسال.</p>';
};

AFTER.invoice = function (p) {
  var inv = findInvoice(p.id);
  var img = document.getElementById('inv-img');
  if (!inv || !img) return;
  img.src = invoiceImage(inv);
};

/* ---------------- 5) ملخص الفواتير ---------------- */
VIEWS.summary = function () {
  var invs = batchInvoices();
  if (invs.length < 1) return headHTML('ملخص الفواتير') +
    '<div class="empty">مفيش فواتير في الملخص.</div>';
  var total = invs.reduce(function (a, i) { return a + grand(i); }, 0);
  return headHTML('ملخص الفواتير') +
    '<div class="card between"><div><b style="font-size:15px">' + esc(invoicesWord(invs.length)) + '</b>' +
    '<div class="muted">إجمالي ' + esc(money(total)) + '</div></div>' +
    '<span class="badge">جاهز للإرسال</span></div>' +
    '<div class="shot"><img id="sum-img" alt="ملخص الفواتير"></div>' +
    '<div class="stack">' +
    '<button class="btn wa" data-act="share-sum">ابعت على واتساب</button>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="dl-sum">⬇ نزّل الصورة</button>' +
    '<button class="btn ghost" data-act="print-batch">🖨 طباعة / PDF</button></div>' +
    '<button class="btn ghost" data-act="reset-batch">ابدأ ملخص جديد</button>' +
    '</div>' +
    '<p class="hint">بعد ما تبعته، "ابدأ ملخص جديد" بيرجّع العداد من الأول.</p>';
};

AFTER.summary = function () {
  var img = document.getElementById('sum-img');
  if (!img) return;
  img.src = summaryImage(batchInvoices());
};
/* ---------------- 6) ملخص الأسبوع ---------------- */
function findInvoice(id) {
  for (var i = 0; i < S.invoices.length; i++) if (S.invoices[i].id === id) return S.invoices[i];
  return null;
}

function sumGrand(list) { return list.reduce(function (a, i) { return a + grand(i); }, 0); }

VIEWS.week = function () {
  var start = addDays(weekStartFor(new Date()), ui.weekOffset * 7);
  var end = addDays(start, 7);
  var invs = S.invoices.filter(function (inv) { return num(inv.ts) >= +start && num(inv.ts) < +end; });
  var total = sumGrand(invs);
  var rows = '';
  for (var i = 0; i < 7; i++) {
    var d = addDays(start, i), ds = +d, de = +addDays(d, 1);
    var dayInvs = invs.filter(function (inv) { return num(inv.ts) >= ds && num(inv.ts) < de; });
    var dt = sumGrand(dayInvs);
    rows += '<div class="day-row' + (dayInvs.length ? '' : ' zero') + '">' +
      '<span>' + DAYS[i] + ' ' + d.getDate() + '</span>' +
      '<span class="cnt">' + (dayInvs.length ? invoicesWord(dayInvs.length) : '—') + '</span>' +
      '<b>' + esc(dt ? money(dt) : '0') + '</b></div>';
  }
  var label = ui.weekOffset === 0 ? 'الأسبوع الحالي' : (ui.weekOffset === -1 ? 'الأسبوع اللي فات' : 'أسبوع ' + shortDate(+start));
  return headHTML('ملخص الأسبوع') +
    '<div class="card">' +
    '<div class="wk-top"><b>' + esc(label) + '</b><span class="muted" style="font-size:12px">' +
    esc(shortDate(+start) + ' — ' + shortDate(+end - 1)) + '</span></div>' +
    '<div class="wk-hero"><b>' + esc(money(total)) + '</b><span>' +
    esc(invs.length ? invoicesWord(invs.length) : 'مفيش فواتير الأسبوع ده') + '</span></div>' +
    '<div class="day-list">' + rows + '</div>' +
    '<div class="row2"><button class="btn ghost sm" data-act="week-prev">الأسبوع اللي فات</button>' +
    '<button class="btn ghost sm" data-act="week-next">الأسبوع الجاي</button></div>' +
    '</div>' +
    '<button class="btn primary" data-act="nav-form" style="padding:19px"><span class="big">＋</span> فاتورة جديدة</button>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="nav-home">الفواتير</button>' +
    '<button class="btn ghost" data-act="nav-stats">الإحصائيات</button></div>' +
    '<p class="hint">الأسبوع من السبت للجمعة.</p>';
};

/* ---------------- 7) الإحصائيات ---------------- */
function periodBounds(p) {
  var now = new Date(), start, end;
  if (p === 'day') { start = startOfDay(now); end = addDays(start, 1); }
  else if (p === 'week') { start = weekStartFor(now); end = addDays(start, 7); }
  else if (p === 'month') { start = new Date(now.getFullYear(), now.getMonth(), 1); end = new Date(now.getFullYear(), now.getMonth() + 1, 1); }
  else if (p === 'year') { start = new Date(now.getFullYear(), 0, 1); end = new Date(now.getFullYear() + 1, 0, 1); }
  else { start = new Date(2000, 0, 1); end = addDays(startOfDay(now), 1); }
  return { start: +start, end: +end };
}

function periodInvoices(p) {
  var b = periodBounds(p);
  return S.invoices.filter(function (inv) { return num(inv.ts) >= b.start && num(inv.ts) < b.end; });
}

function bucketsFor(p, b) {
  var out = [], i, d, n;
  if (p === 'day') {
    var labs = ['12ص', '4ص', '8ص', '12م', '4م', '8م'];
    for (i = 0; i < 6; i++) out.push({ from: b.start + i * 14400000, to: b.start + (i + 1) * 14400000, label: labs[i] });
  } else if (p === 'week') {
    for (i = 0; i < 7; i++) {
      d = addDays(new Date(b.start), i);
      out.push({ from: +d, to: +addDays(d, 1), label: DAYS[i] });
    }
  } else if (p === 'month') {
    d = new Date(b.start);
    n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    for (i = 1; i <= n; i++) out.push({ from: +new Date(d.getFullYear(), d.getMonth(), i), to: +new Date(d.getFullYear(), d.getMonth(), i + 1), label: (i === 1 || (i - 1) % 5 === 0) ? String(i) : '' });
  } else if (p === 'year') {
    for (i = 0; i < 12; i++) out.push({ from: +new Date(new Date(b.start).getFullYear(), i, 1), to: +new Date(new Date(b.start).getFullYear(), i + 1, 1), label: MONTHS[i].slice(0, 3) });
  } else {
    var ys = {}, minY = new Date().getFullYear();
    S.invoices.forEach(function (inv) {
      var y = new Date(num(inv.ts)).getFullYear();
      ys[y] = 1;
      if (y < minY) minY = y;
    });
    for (i = minY; i <= new Date().getFullYear(); i++) {
      out.push({ from: +new Date(i, 0, 1), to: +new Date(i + 1, 0, 1), label: String(i).slice(2) });
    }
  }
  return out;
}

VIEWS.stats = function () {
  var p = ui.period;
  var b = periodBounds(p);
  var invs = periodInvoices(p);
  var total = sumGrand(invs);
  var prevTotal = 0;
  if (p !== 'all') {
    var span = b.end - b.start;
    prevTotal = sumGrand(S.invoices.filter(function (inv) { return num(inv.ts) >= b.start - span && num(inv.ts) < b.start; }));
  }
  var avg = invs.length ? total / invs.length : 0;
  var title = { day: 'مبيعات اليوم', week: 'مبيعات الأسبوع', month: 'مبيعات الشهر', year: 'مبيعات السنة', all: 'إجمالي كل الفواتير' }[p];

  var delta = '';
  if (p !== 'all' && prevTotal > 0) {
    var pct = Math.round((total - prevTotal) / prevTotal * 100);
    delta = '<span class="delta ' + (pct >= 0 ? 'up' : 'down') + '">' + (pct >= 0 ? '▲ ' : '▼ ') + Math.abs(pct) + '% عن الفترة اللي فاتت</span>';
  }

  var bk = bucketsFor(p, b);
  bk.forEach(function (x) {
    x.value = invs.reduce(function (a, inv) { var t = num(inv.ts); return (t >= x.from && t < x.to) ? a + grand(inv) : a; }, 0);
  });
  var max = bk.reduce(function (m, x) { return Math.max(m, x.value); }, 0);

  var chart = bk.map(function (x) {
    var h = max ? Math.max(3, Math.round(x.value / max * 100)) : 3;
    return '<div class="cb"><i class="' + (x.value ? 'on' : '') + '" style="height:' + h + '%"></i></div>';
  }).join('');
  var chartX = bk.map(function (x) { return '<span>' + esc(x.label) + '</span>'; }).join('');

  var prods = {};
  invs.forEach(function (inv) {
    (inv.items || []).forEach(function (it) {
      var nm = String(it.name || '').trim();
      if (!nm) return;
      var k = normName(nm);
      if (!prods[k]) prods[k] = { name: nm, amount: 0, qty: 0 };
      prods[k].amount += num(it.price) * num(it.qty);
      prods[k].qty += num(it.qty);
    });
  });
  var tops = Object.keys(prods).map(function (k) { return prods[k]; })
    .sort(function (a, c) { return c.amount - a.amount; }).slice(0, 3);
  var topsHTML = tops.length ? tops.map(function (t) {
    return '<div class="top-row"><span class="tn">' + esc(t.name) + '</span><b>' + esc(money(t.amount)) + '</b></div>';
  }).join('') : '<p class="muted" style="margin:6px 0 0">مفيش أصناف في الفترة دي.</p>';

  return headHTML('الإحصائيات') +
    '<div class="st-hero"><div class="lbl">' + esc(title) + '</div>' +
    '<div class="val">' + esc(money(total)) + '</div>' + delta +
    '<div class="sub"><span><b>' + invs.length + '</b> فاتورة</span>' +
    '<span>متوسط الفاتورة <b>' + esc(money(avg)) + '</b></span></div></div>' +
    '<div class="chips tight">' + PERIODS.map(function (x) {
      return '<button class="chip' + (x[0] === p ? ' on' : '') + '" data-act="pick-period" data-p="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>' +
    '<div class="card"><div class="between"><b style="font-size:14px">التوزيع</b>' +
    '<span class="muted" style="font-size:11.5px">أعلى ' + esc(money(max)) + '</span></div>' +
    '<div class="chart">' + chart + '</div><div class="chart-x">' + chartX + '</div></div>' +
    '<div class="card"><b style="font-size:14px">الأكثر مبيعًا</b>' + topsHTML + '</div>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="print-period">🖨 طباعة / PDF</button>' +
    '<button class="btn ghost" data-act="nav-home">الفواتير</button></div>';
};

/* ---------------- 8) العملاء والنقط ---------------- */
VIEWS.cust = function () {
  var list = customerIndex().map(function (c) {
    c.points = balancePoints(c.key);
    return c;
  }).sort(function (a, b) { return b.points - a.points || b.ts - a.ts; });

  var html = headHTML('العملاء والنقط');
  if (!list.length) {
    return html + '<div class="empty">لسه مفيش عملاء. أول فاتورة بتضيف العميل هنا لوحده.</div>' +
      '<p class="hint">5 نقط لكل 100 ج.م. لما العميل يوصل ' + PTS_TARGET + ' نقطة بيظهر تنبيه إنه يستاهل مكافأة.</p>';
  }
  html += '<div class="cust">' + list.map(function (c) {
    var pct = Math.min(100, c.points / PTS_TARGET * 100);
    var hit = c.points >= PTS_TARGET;
    return '<div class="cust-row">' +
      '<div class="cust-top"><span class="cust-name">' + esc(c.name || 'بدون اسم') +
      (hit ? '<span class="badge">مكافأة جاهزة</span>' : '') + '</span>' +
      '<span class="cust-pts"><b>' + esc(fmt(roundPts(c.points))) + '</b> من ' + PTS_TARGET + '</span></div>' +
      '<div class="cust-meta">' + esc(c.phone || 'مفيش رقم') + ' · ' + esc(invoicesWord(c.count)) + ' · ' + esc(money(c.total)) + '</div>' +
      '<div class="bar"><i style="width:' + pct.toFixed(0) + '%"></i></div>' +
      '<div class="cust-actions"><button class="btn ghost sm" data-act="reset-pts" data-key="' + esc(c.key) + '" data-name="' + esc(c.name) + '">صفّر النقط</button></div>' +
      '</div>';
  }).join('') + '</div>';
  html += '<p class="hint">5 نقط لكل 100 ج.م. لما العميل يوصل ' + PTS_TARGET + ' نقطة بيظهر تنبيه إنه يستاهل مكافأة، وبعد ما تصرفها اضغط "صفّر النقط".</p>';
  return html;
};

/* ---------------- 9) الإعدادات ---------------- */
VIEWS.settings = function () {
  var b = Math.min(num(S.batch), S.invoices.length);
  return headHTML('الإعدادات') +
    '<div class="card stack">' +
    '<div class="field"><label for="cfg-shop">اسم المحل</label><input id="cfg-shop" data-f="cfg-shop" value="' + esc(S.shop) + '"></div>' +
    '<div class="field"><label for="cfg-phone">رقم واتساب</label><input id="cfg-phone" data-f="cfg-phone" inputmode="tel" value="' + esc(S.phone) + '"></div>' +
    '<div class="field"><label for="cfg-sum">رقم واتساب اللي بيستقبل الملخص</label><input id="cfg-sum" data-f="cfg-sum" inputmode="tel" value="' + esc(S.summaryPhone) + '" placeholder="01xxxxxxxxx"></div>' +
    '<div class="field"><label for="cfg-sellers">أسماء الباعين (افصل بينهم بفاصلة)</label><input id="cfg-sellers" data-f="cfg-sellers" value="' + esc((S.sellers || []).join('، ')) + '"></div>' +
    '<button class="btn primary" data-act="save-cfg">حفظ</button></div>' +
    '<div class="card between"><div><b style="font-size:14px">الملخص الحالي</b>' +
    '<div class="muted">' + (b ? invoicesWord(b) + ' · ' + esc(money(sumGrand(batchInvoices()))) : 'فاضي') + '</div></div>' +
    '<button class="btn ghost sm" data-act="reset-batch">ابدأ ملخص جديد</button></div>' +
    '<div class="card stack"><b style="font-size:14px">تثبيت التطبيق</b>' +
    '<p class="muted" style="margin:0">لو مش مثبّت: من قائمة المتصفح (الثلاث نقط) اختار "تثبيت التطبيق" أو "إضافة للشاشة الرئيسية".</p>' +
    '<button class="btn ghost sm" data-act="install" id="btn-install" hidden>ثبّت التطبيق</button></div>' +
    '<div class="card stack"><b style="font-size:14px">نسخة احتياطية</b>' +
    '<p class="muted" style="margin:0">نزّل ملف فيه كل الفواتير، وترجعه في أي وقت.</p>' +
    '<button class="btn ghost" data-act="backup">نسخة احتياطية</button>' +
    '<button class="btn ghost" data-act="restore">استرجاع نسخة</button>' +
    '<input type="file" id="restore-file" accept="application/json,.json" hidden></div>' +
    '<div class="note">كل حاجة محفوظة على الموبايل ده، ومفيش حسابات ولا إنترنت. خد نسخة احتياطية كل فترة.</div>' +
    '<button class="btn danger" data-act="wipe">مسح كل البيانات</button>' +
    '<p class="foot">فواتير المعرض · نسخة ' + VERSION + '</p>';
};

AFTER.settings = function () {
  var btn = document.getElementById('btn-install');
  if (btn && window.__installPrompt) btn.hidden = false;
};

/* ---------------- 10) الطباعة ---------------- */
function printRowsHTML(invs, withTotal) {
  var rows = invs.map(function (inv) {
    var names = (inv.items || []).map(function (it) { return it.name; }).filter(Boolean).join(' + ');
    return '<tr><td>' + esc(shortDate(inv.ts)) + '</td><td class="c">' + esc(inv.customer) + '</td>' +
      '<td class="i">' + esc(names) + '</td><td class="a">' + esc(money(grand(inv))) + '</td></tr>';
  }).join('');
  return '<table class="pr-tbl"><thead><tr><th>التاريخ</th><th>العميل</th><th>الأصناف</th><th style="text-align:left">الإجمالي</th></tr></thead>' +
    '<tbody>' + rows + '</tbody></table>' +
    (withTotal ? '<div class="pr-grand"><span>الإجمالي</span><b>' + esc(money(sumGrand(invs))) + '</b></div>' : '');
}

VIEWS.print = function (p) {
  var kind = p.kind || 'period';
  var invs, title, sub;
  if (kind === 'batch') {
    invs = batchInvoices().slice().sort(function (a, b) { return num(a.ts) - num(b.ts); });
    title = 'ملخص الفواتير';
    sub = invoicesWord(invs.length) + ' · ' + money(sumGrand(invs));
  } else {
    invs = periodInvoices(p.p || ui.period).slice().sort(function (a, b) { return num(a.ts) - num(b.ts); });
    title = 'ملخص ' + ({ day: 'اليوم', week: 'الأسبوع', month: 'الشهر', year: 'السنة', all: 'كل الفترات' }[p.p || ui.period]);
    sub = invoicesWord(invs.length) + ' · ' + money(sumGrand(invs));
  }
  return headHTML('ملخص للطباعة', 'back', 'no-print') +
    '<button class="btn primary no-print" data-act="print-go">🖨 اطبع / احفظ PDF</button>' +
    '<p class="hint no-print">من نافذة الطباعة اختار "حفظ كـ PDF".</p>' +
    '<div class="card">' +
    '<div class="pr-head"><b>' + esc(title) + '</b>' +
    (S.shop ? '<span>' + esc(S.shop) + '</span>' : '') +
    '<small>' + esc(sub) + '</small></div>' +
    (invs.length ? printRowsHTML(invs, true) : '<p class="muted" style="text-align:center">مفيش فواتير في الفترة دي.</p>') +
    '</div>';
};
/* ---------------- رسم صور الفواتير (Canvas) ---------------- */
var FONT = 'system-ui,-apple-system,"Noto Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif';

function newCanvas(w, h, scale) {
  var c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  var ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'middle';
  return { c: c, ctx: ctx };
}

function roundRect(ctx, x, y, w, h, r) {
  var rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function setFont(ctx, weight, size) { ctx.font = weight + ' ' + size + 'px ' + FONT; }

function fitText(ctx, s, maxW) {
  s = String(s == null ? '' : s);
  if (!maxW || ctx.measureText(s).width <= maxW) return s;
  var t = s;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function txt(ctx, s, x, y, o) {
  o = o || {};
  ctx.save();
  ctx.direction = o.ltr ? 'ltr' : 'rtl';
  setFont(ctx, o.weight || '600', o.size || 14);
  ctx.fillStyle = o.color || '#0F172A';
  ctx.textAlign = o.align || 'right';
  ctx.fillText(fitText(ctx, s, o.maxWidth), x, y);
  ctx.restore();
}

function grad(ctx, x, y, w, h) {
  var g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#0B1220');
  g.addColorStop(1, '#1E3A8A');
  return g;
}

/* ---------- صورة الفاتورة ---------- */
function invoiceImage(inv) {
  var W = 540, CARD = 18, PAD = 44;
  var L = CARD + PAD, R = W - CARD - PAD, CW = R - L;
  var n = Math.max(1, (inv.items || []).length);
  var mfg = mfgOf(inv), total = num(inv.total), grandT = total + mfg;
  var HEAD = 132;
  var yCust = CARD + HEAD + 30;
  var yTable = yCust + 86;
  var yRows = yTable + 34;
  var yTotals = yRows + n * 46 + 18;
  var boxH = 58 + (mfg > 0 ? 30 : 0) + 54;
  var yFoot = yTotals + boxH + 48;
  var H = yFoot + 76;

  var o = newCanvas(W, H, 2), ctx = o.ctx;

  ctx.fillStyle = '#EDF0F7';
  ctx.fillRect(0, 0, W, H);

  /* الكارت */
  roundRect(ctx, CARD, CARD, W - CARD * 2, H - CARD * 2, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.save();
  roundRect(ctx, CARD, CARD, W - CARD * 2, H - CARD * 2, 22);
  ctx.clip();
  ctx.fillStyle = grad(ctx, CARD, CARD, W - CARD * 2, HEAD);
  ctx.fillRect(CARD, CARD, W - CARD * 2, HEAD);
  ctx.restore();
  roundRect(ctx, CARD, CARD, W - CARD * 2, H - CARD * 2, 22);
  ctx.strokeStyle = '#E1E5EE';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  /* الهيدر */
  var shop = inv.shop || S.shop || 'فاتورة';
  var shopSize = 21;
  setFont(ctx, '800', shopSize);
  while (shopSize > 13 && ctx.measureText(shop).width > 330) { shopSize -= 1; setFont(ctx, '800', shopSize); }
  txt(ctx, shop, R, CARD + 54, { weight: '800', size: shopSize, color: '#FFFFFF', maxWidth: 330 });
  txt(ctx, 'فاتورة رقم ' + inv.no + ' · ' + shortDate(inv.ts) + ' · ' + timeStr(inv.ts), R, CARD + 88,
    { weight: '500', size: 12, color: 'rgba(255,255,255,.78)', maxWidth: 330 });
  ctx.fillStyle = 'rgba(255,255,255,.16)';
  ctx.beginPath(); ctx.arc(L + 20, CARD + 66, 20, 0, Math.PI * 2); ctx.fill();
  txt(ctx, 'ف', L + 20, CARD + 66, { weight: '800', size: 18, color: '#FFFFFF', align: 'center' });

  /* العميل */
  txt(ctx, 'العميل', R, yCust, { weight: '600', size: 11.5, color: '#8A93A6' });
  txt(ctx, inv.customer || '', R, yCust + 25, { weight: '800', size: 19, color: '#0F172A', maxWidth: 270 });
  txt(ctx, 'واتساب', L, yCust, { weight: '600', size: 11.5, color: '#8A93A6', align: 'left' });
  txt(ctx, inv.cphone || '', L, yCust + 25, { weight: '600', size: 14, color: '#3B4761', align: 'left', maxWidth: 165, ltr: true });

  if (inv.seller) {
    var sTxt = 'الباع: ' + inv.seller;
    setFont(ctx, '700', 12.5);
    var sW = ctx.measureText(sTxt).width + 26;
    ctx.fillStyle = '#EEF2FF';
    roundRect(ctx, R - sW, yCust + 40, sW, 28, 14);
    ctx.fill();
    txt(ctx, sTxt, R - 13, yCust + 54, { weight: '700', size: 12.5, color: '#16308F' });
  }

  /* رأس الجدول */
  ctx.fillStyle = '#F4F6FB';
  roundRect(ctx, L, yTable, CW, 34, 10);
  ctx.fill();
  var cQty = R - CW * 0.62;
  txt(ctx, 'الصنف', R - 12, yTable + 17, { weight: '700', size: 11.5, color: '#6B7488' });
  txt(ctx, 'الكمية', cQty, yTable + 17, { weight: '700', size: 11.5, color: '#6B7488', align: 'center' });
  txt(ctx, 'الإجمالي', L + 12, yTable + 17, { weight: '700', size: 11.5, color: '#6B7488', align: 'left' });

  /* الصفوف */
  var y = yRows;
  (inv.items || []).forEach(function (it, i) {
    if (i % 2 === 1) { ctx.fillStyle = '#FAFBFE'; ctx.fillRect(L, y, CW, 46); }
    txt(ctx, it.name, R - 12, y + 17, { weight: '700', size: 14.5, color: '#0F172A', maxWidth: CW * 0.5 });
    txt(ctx, fmt(it.price) + ' للوحدة', R - 12, y + 32, { weight: '500', size: 11, color: '#8A93A6', maxWidth: CW * 0.5 });
    txt(ctx, fmt(it.qty), cQty, y + 23, { weight: '600', size: 13.5, color: '#5B6478', align: 'center' });
    txt(ctx, fmt(num(it.price) * num(it.qty)), L + 12, y + 23, { weight: '700', size: 14.5, color: '#0F172A', align: 'left' });
    ctx.fillStyle = '#EDF0F6';
    ctx.fillRect(L, y + 45, CW, 1);
    y += 46;
  });

  /* الإجماليات */
  ctx.fillStyle = '#F6F8FC';
  roundRect(ctx, L, yTotals, CW, boxH, 16);
  ctx.fill();
  var line = yTotals + 30;
  txt(ctx, 'إجمالي البضاعة', R - 16, line, { weight: '600', size: 13, color: '#5B6478' });
  txt(ctx, money(total), L + 16, line, { weight: '700', size: 14, color: '#0F172A', align: 'left' });
  if (mfg > 0) {
    line += 30;
    txt(ctx, 'المصنعية', R - 16, line, { weight: '600', size: 13, color: '#5B6478' });
    txt(ctx, money(mfg), L + 16, line, { weight: '700', size: 14, color: '#0F172A', align: 'left' });
  }
  var dY = line + 18;
  ctx.fillStyle = '#DFE4EF';
  ctx.fillRect(L + 16, dY, CW - 32, 1);
  txt(ctx, 'الإجمالي المطلوب', R - 16, dY + 30, { weight: '800', size: 15, color: '#0F172A' });
  txt(ctx, money(grandT), L + 16, dY + 30, { weight: '800', size: 23, color: '#1D4ED8', align: 'left' });

  /* الفوتر */
  ctx.fillStyle = '#E9EDF4';
  ctx.fillRect(L, yFoot - 30, CW, 1);
  txt(ctx, 'شكراً لتعاملكم', W / 2, yFoot, { weight: '700', size: 14, color: '#3B4761', align: 'center' });
  var sub = (inv.shop || S.shop || '');
  var ph = inv.sphone || S.phone;
  if (ph) sub += (sub ? ' · ' : '') + ph;
  txt(ctx, sub, W / 2, yFoot + 22, { weight: '500', size: 11.5, color: '#8A93A6', align: 'center', maxWidth: CW });
  txt(ctx, 'فاتورة رقم ' + inv.no, W / 2, yFoot + 42, { weight: '600', size: 10.5, color: '#B4BAC8', align: 'center' });

  return o.c.toDataURL('image/png');
}

/* ---------- صورة الملخص ---------- */
function groupByWeek(invs) {
  var map = {}, keys = [];
  (invs || []).forEach(function (inv) {
    var k = +weekStartFor(new Date(num(inv.ts)));
    if (!map[k]) { map[k] = { start: k, invoices: [] }; keys.push(k); }
    map[k].invoices.push(inv);
  });
  keys.sort(function (a, b) { return b - a; });
  return keys.map(function (k) {
    var g = map[k];
    g.invoices.sort(function (a, b) { return num(b.ts) - num(a.ts); });
    g.total = sumGrand(g.invoices);
    g.end = +addDays(new Date(k), 6);
    return g;
  });
}

function summaryImage(invs) {
  var groups = groupByWeek(invs);
  var W = 540, L = 44, R = W - 44, CW = R - L;
  var HEAD = 124, BAND = 54, ROW = 52, GAP = 16;
  var bodyH = groups.reduce(function (a, g) { return a + BAND + 8 + g.invoices.length * ROW + GAP; }, 0);
  var H = HEAD + 34 + bodyH + 96;
  var o = newCanvas(W, H, 2), ctx = o.ctx;

  ctx.fillStyle = '#EDF0F7';
  ctx.fillRect(0, 0, W, H);

  /* هيدر */
  ctx.save();
  roundRect(ctx, 0, 0, W, HEAD + 26, 0);
  ctx.clip();
  ctx.fillStyle = grad(ctx, 0, 0, W, HEAD);
  ctx.fillRect(0, 0, W, HEAD + 26);
  ctx.restore();
  txt(ctx, 'ملخص الفواتير', R, 44, { weight: '800', size: 22, color: '#FFFFFF', maxWidth: CW });
  txt(ctx, (S.shop || 'فواتير المعرض'), R, 74, { weight: '500', size: 12.5, color: 'rgba(255,255,255,.78)', maxWidth: CW });
  txt(ctx, invoicesWord((invs || []).length) + ' · ' + shortDate(Date.now()), L, 44,
    { weight: '600', size: 12, color: 'rgba(255,255,255,.7)', align: 'left' });
  txt(ctx, money(sumGrand(invs || [])), L, 78, { weight: '800', size: 19, color: '#FFFFFF', align: 'left' });

  var y = HEAD + 34;
  groups.forEach(function (g) {
    ctx.fillStyle = '#F2F5FC';
    roundRect(ctx, L, y, CW, BAND, 12);
    ctx.fill();
    txt(ctx, shortDate(g.start) + ' — ' + shortDate(g.end), R - 14, y + 20, { weight: '800', size: 13, color: '#16308F', maxWidth: CW * 0.5 });
    txt(ctx, invoicesWord(g.invoices.length), R - 14, y + 38, { weight: '500', size: 11, color: '#5B6478' });
    txt(ctx, money(g.total), L + 14, y + 27, { weight: '800', size: 15, color: '#0F172A', align: 'left' });
    y += BAND + 8;

    g.invoices.forEach(function (inv, i) {
      if (i % 2 === 1) { ctx.fillStyle = '#FAFBFE'; ctx.fillRect(L, y, CW, ROW); }
      txt(ctx, inv.customer || 'بدون اسم', R - 12, y + 18, { weight: '700', size: 13.5, color: '#0F172A', maxWidth: CW * 0.52 });
      var names = (inv.items || []).map(function (it) { return it.name; }).filter(Boolean).join(' + ');
      txt(ctx, names, R - 12, y + 35, { weight: '500', size: 10.5, color: '#8A93A6', maxWidth: CW * 0.62 });
      txt(ctx, money(grand(inv)), L + 12, y + 26, { weight: '700', size: 13, color: '#0F172A', align: 'left' });
      ctx.fillStyle = '#EDF0F6';
      ctx.fillRect(L, y + ROW - 1, CW, 1);
      y += ROW;
    });
    y += GAP;
  });

  /* الإجمالي */
  ctx.fillStyle = '#0B1220';
  roundRect(ctx, L, H - 82, CW, 54, 14);
  ctx.fill();
  txt(ctx, 'الإجمالي', R - 16, H - 55, { weight: '800', size: 14, color: '#FFFFFF' });
  txt(ctx, money(sumGrand(invs || [])), L + 16, H - 55, { weight: '800', size: 20, color: '#FFFFFF', align: 'left' });

  return o.c.toDataURL('image/png');
}
/* ---------------- الأفعال ---------------- */
function setVal(id, v) { var el = document.getElementById(id); if (el) el.value = v; }
function focusEl(id) { var el = document.getElementById(id); if (el) { try { el.focus(); } catch (e) {} } }

/* ---------- الفورم ---------- */
function updateTotals() {
  var sub = 0;
  (draft.items || []).forEach(function (it) { sub += toNum(it.price) * (toNum(it.qty) || 1); });
  var mfg = Math.max(0, toNum(draft.mfg));
  var g = sub + mfg;
  var a = document.getElementById('t-sub');
  if (a) a.textContent = money(sub);
  var row = document.getElementById('t-mfg-row');
  if (row) row.hidden = !(mfg > 0);
  var b = document.getElementById('t-mfg');
  if (b) b.textContent = money(mfg);
  var c = document.getElementById('t-grand');
  if (c) c.textContent = money(g);
}

function appendRow() {
  var i = draft.items.length;
  draft.items.push({ name: '', qty: '1', price: '' });
  var box = document.getElementById('irows');
  if (!box) return;
  var div = document.createElement('div');
  div.innerHTML = rowHTML(i, draft.items[i]);
  var row = div.firstChild;
  box.appendChild(row);
}

function renumberRows() {
  var box = document.getElementById('irows');
  if (!box) return;
  box.innerHTML = draft.items.map(function (it, i) { return rowHTML(i, it); }).join('');
}

function rowInput(el) {
  var i = parseInt(el.getAttribute('data-row'), 10);
  var k = el.getAttribute('data-k');
  if (!draft.items[i] || !k) return;
  draft.items[i][k] = el.value;
  var last = draft.items.length - 1;
  if (i === last) {
    var it = draft.items[i];
    if (String(it.name || '').trim() || toNum(it.price) > 0) appendRow();
  }
  updateTotals();
  if (k === 'name' || k === 'price') updatePts();
}

function rowDelete(i) {
  if (draft.items.length <= 1) { draft.items = [{ name: '', qty: '1', price: '' }]; }
  else { draft.items.splice(i, 1); }
  renumberRows();
  updateTotals();
}

function updatePts() {
  var box = document.getElementById('pts');
  if (!box) return;
  var name = String(draft.customer || '').trim();
  var phone = String(draft.cphone || '').trim();
  if (!name && !phone) { box.hidden = true; return; }
  var key = normPhone(phone) || ('n:' + normName(name));
  var bal = balancePoints(key);
  var sub = 0;
  (draft.items || []).forEach(function (it) { sub += toNum(it.price) * (toNum(it.qty) || 1); });
  var add = (sub + Math.max(0, toNum(draft.mfg))) / 100 * PTS_PER_100;
  var pct = Math.min(100, (bal + add) / PTS_TARGET * 100);
  box.hidden = false;
  var nm = document.getElementById('pts-name');
  if (nm) nm.textContent = 'نقط ' + (name || 'العميل');
  var vl = document.getElementById('pts-val');
  if (vl) vl.textContent = fmt(roundPts(bal + add)) + ' من ' + PTS_TARGET;
  var bar = document.getElementById('pts-bar');
  if (bar) bar.style.width = pct.toFixed(0) + '%';
  var sb = document.getElementById('pts-sub');
  if (sb) {
    sb.textContent = (bal + add) >= PTS_TARGET
      ? 'وصل لحد المكافأة — يستاهل مكافأة 🎉'
      : 'فاضل ' + fmt(roundPts(PTS_TARGET - bal - add)) + ' نقطة للمكافأة';
  }
}

function hideAC() {
  var p = document.getElementById('ac');
  if (p) { p.hidden = true; p.innerHTML = ''; }
  ui.ac = -1;
  ui.acList = [];
}

function customerMatches(q) {
  var all = customerIndex(), nq = normName(q);
  if (!nq) return [];
  var starts = [], inside = [];
  all.forEach(function (c) {
    var n = normName(c.name);
    if (n.indexOf(nq) === 0) starts.push(c);
    else if (n.indexOf(nq) !== -1) inside.push(c);
  });
  return starts.concat(inside).slice(0, AC_LIMIT);
}

function renderAC(q) {
  var panel = document.getElementById('ac');
  if (!panel) return;
  var list = customerMatches(q);
  ui.acList = list;
  ui.ac = -1;
  if (!list.length) { panel.hidden = true; panel.innerHTML = ''; return; }
  panel.innerHTML = list.map(function (c, i) {
    return '<div class="ac-item" data-act="ac-pick" data-i="' + i + '">' +
      '<span class="an">' + esc(c.name) + '</span>' +
      '<span class="ap">' + esc(c.phone || '') + '</span></div>';
  }).join('');
  panel.hidden = false;
}

function pickCustomer(i) {
  var c = (ui.acList || [])[i];
  if (!c) return;
  draft.customer = c.name;
  draft.cphone = c.phone || '';
  setVal('f-cust', draft.customer);
  setVal('f-phone', draft.cphone);
  hideAC();
  updatePts();
  focusEl('f-cust');
}

function saveDraft() {
  var cust = String(draft.customer || '').trim();
  var phone = String(draft.cphone || '').trim();
  if (!cust) { toast('اكتب اسم العميل'); focusEl('f-cust'); return; }
  if (digits(phone).length < 8) { toast('اكتب رقم واتساب صحيح'); focusEl('f-phone'); return; }

  var items = draft.items.map(function (it) {
    return { name: String(it.name || '').trim(), price: toNum(it.price), qty: toNum(it.qty) || 1 };
  }).filter(function (it) { return it.name || it.price > 0; });
  if (!items.length) { toast('زوّد صنف واحد على الأقل'); return; }
  items.forEach(function (it) { if (!it.name) it.name = 'صنف'; });

  var total = items.reduce(function (a, it) { return a + it.price * it.qty; }, 0);
  var mfg = Math.max(0, toNum(draft.mfg));
  var now = Date.now();
  var inv = draft.id ? findInvoice(draft.id) : null;

  if (inv) {
    inv.customer = cust; inv.cphone = phone; inv.items = items;
    inv.total = total; inv.mfg = mfg; inv.seller = draft.seller || ''; inv.updated_at = now;
  } else {
    var maxNo = S.invoices.reduce(function (m, x) { return Math.max(m, num(x.no)); }, 0);
    inv = {
      id: uid(), no: maxNo + 1, customer: cust, cphone: phone, items: items,
      total: total, mfg: mfg, ts: now, seller: draft.seller || '',
      shop: S.shop, sphone: S.phone, updated_at: now
    };
    S.invoices.push(inv);
    S.seq = inv.no;
    S.batch = Math.min(S.invoices.length, num(S.batch) + 1);
  }
  if (draft.seller) S.lastSeller = draft.seller;
  saveState();

  var key = custKey(inv), bal = balancePoints(key);
  if (bal >= PTS_TARGET && !(S.alerted && S.alerted[key])) {
    S.alerted = S.alerted || {};
    S.alerted[key] = true;
    saveState();
    toast('🎉 ' + cust + ' وصل ' + fmt(bal) + ' نقطة — يستاهل مكافأة');
  } else {
    toast(inv.no ? 'الفاتورة اتحفظت' : 'اتحفظ');
  }
  var wasEdit = !!draft.id;
  draft = null;
  if (wasEdit && stack.length) {
    var top = stack[stack.length - 1];
    if (top && top.name === 'invoice' && top.params && top.params.id === inv.id) stack.pop();
  }
  swap('invoice', { id: inv.id });
}

/* ---------- الصور ---------- */
function dataURLtoBlob(d) {
  var parts = String(d).split(',');
  var mime = (/:(.*?);/.exec(parts[0]) || [])[1] || 'image/png';
  var bin = atob(parts[1]);
  var u8 = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: mime });
}

function downloadDataUrl(d, name) {
  var a = document.createElement('a');
  a.href = d; a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 800);
}

function downloadBlob(blob, name) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 1200);
}

function openWa(phone, text) {
  var n = waNumber(phone);
  var url = n ? ('https://wa.me/' + n) : 'https://wa.me/';
  if (text) url += '?text=' + encodeURIComponent(text);
  window.open(url, '_blank');
}

function shareImage(dataUrl, filename, phone, caption) {
  var blob = dataURLtoBlob(dataUrl);
  if (navigator.clipboard && window.ClipboardItem && navigator.clipboard.write) {
    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () {
      toast('الصورة اتنسخت — الصقها في واتساب');
      openWa(phone, caption);
    }).catch(function () {
      downloadDataUrl(dataUrl, filename);
      toast('نزّلنا الصورة — ابعتها من الاستوديو');
      openWa(phone, caption);
    });
    return;
  }
  downloadDataUrl(dataUrl, filename);
  toast('نزّلنا الصورة — ابعتها من الاستوديو');
  openWa(phone, caption);
}

/* ---------- إجراءات الشاشات ---------- */
var ACTIONS = {
  'back': function () { back(); },
  'root': function () { root(); },
  'nav-home': function () { nav('home'); },
  'nav-form': function () { draft = blankDraft(); nav('form'); },
  'nav-week': function () { ui.weekOffset = 0; nav('week'); },
  'nav-stats': function () { nav('stats'); },
  'nav-cust': function () { nav('cust'); },
  'nav-settings': function () { nav('settings'); },
  'nav-summary': function () { nav('summary'); },
  'open-inv': function (el) { nav('invoice', { id: el.getAttribute('data-id') }); },

  'setup-save': function () {
    var shop = String((document.getElementById('set-shop') || {}).value || '').trim();
    var phone = String((document.getElementById('set-phone') || {}).value || '').trim();
    if (!shop) { toast('اكتب اسم المحل'); focusEl('set-shop'); return; }
    S.shop = shop;
    S.phone = phone;
    saveState();
    reset('home');
    toast('تمام، يلا نبدأ');
  },

  'pick-seller': function (el) {
    draft.seller = el.getAttribute('data-name') || '';
    $$('.chip[data-act="pick-seller"]').forEach(function (c) {
      c.className = 'chip' + (c.getAttribute('data-name') === draft.seller ? ' on' : '');
    });
  },

  'row-del': function (el) {
    rowDelete(parseInt(el.getAttribute('data-row'), 10) || 0);
  },

  'ac-pick': function (el) {
    pickCustomer(parseInt(el.getAttribute('data-i'), 10) || 0);
  },

  'edit-inv': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv) { toast('الفاتورة مش موجودة'); return; }
    draft = draftFrom(inv);
    nav('form');
  },

  'del-inv': function (el) {
    var id = el.getAttribute('data-id');
    var inv = findInvoice(id);
    if (!inv) return;
    if (!window.confirm('تمسح فاتورة رقم ' + inv.no + ' بتاعة ' + (inv.customer || '') + '؟')) return;
    S.invoices = S.invoices.filter(function (x) { return x.id !== id; });
    S.batch = Math.min(num(S.batch), S.invoices.length);
    saveState();
    toast('الفاتورة اتمسحت');
    back();
  },

  'share-inv': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv) return;
    shareImage(invoiceImage(inv), 'فاتورة-' + inv.no + '.png', inv.cphone,
      'فاتورة رقم ' + inv.no + ' — ' + money(grand(inv)) + (S.shop ? '\n' + S.shop : ''));
  },

  'dl-inv': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv) return;
    downloadDataUrl(invoiceImage(inv), 'فاتورة-' + inv.no + '.png');
    toast('نزلت الصورة');
  },

  'share-sum': function () {
    var invs = batchInvoices();
    if (!invs.length) { toast('مفيش فواتير في الملخص'); return; }
    shareImage(summaryImage(invs), 'ملخص-الفواتير.png', S.summaryPhone,
      'ملخص ' + invoicesWord(invs.length) + ' — ' + money(sumGrand(invs)));
  },

  'dl-sum': function () {
    var invs = batchInvoices();
    if (!invs.length) return;
    downloadDataUrl(summaryImage(invs), 'ملخص-الفواتير.png');
    toast('نزلت الصورة');
  },

  'reset-batch': function () {
    if (!num(S.batch)) { toast('الملخص فاضي أصلًا'); return; }
    if (!window.confirm('تبدأ ملخص جديد؟ العداد هيرجع من الأول والفواتير بتفضل محفوظة.')) return;
    S.batch = 0;
    saveState();
    toast('بدأنا ملخص جديد');
    if (route.name === 'summary' || route.name === 'print') back(); else render();
  },

  'pick-period': function (el) {
    ui.period = el.getAttribute('data-p') || 'day';
    render();
  },

  'week-prev': function () { ui.weekOffset -= 1; render(); },
  'week-next': function () { ui.weekOffset += 1; render(); },

  'reset-pts': function (el) {
    var key = el.getAttribute('data-key');
    var name = el.getAttribute('data-name') || 'العميل';
    if (!window.confirm('تصفّر نقط ' + name + '؟')) return;
    S.redeemed = S.redeemed || {};
    S.redeemed[key] = roundPts(earnedPoints(key));
    if (S.alerted) delete S.alerted[key];
    saveState();
    render();
    toast('نقط ' + name + ' اتصفّرت');
  },

  'save-cfg': function () {
    var shop = String((document.getElementById('cfg-shop') || {}).value || '').trim();
    var phone = String((document.getElementById('cfg-phone') || {}).value || '').trim();
    var sum = String((document.getElementById('cfg-sum') || {}).value || '').trim();
    var sellers = String((document.getElementById('cfg-sellers') || {}).value || '')
      .split(/[،,]/).map(function (s) { return s.trim(); }).filter(Boolean);
    S.shop = shop;
    S.phone = phone;
    S.summaryPhone = sum || DEFAULT_SUMMARY_PHONE;
    if (sellers.length) S.sellers = sellers;
    saveState();
    toast('الإعدادات اتحفظت');
    render();
  },

  'backup': function () {
    var payload = { app: 'fawatery', version: VERSION, exportedAt: new Date().toISOString(), data: S };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      'نسخة-فواتير-' + new Date().toISOString().slice(0, 10) + '.json');
    toast('نزلت النسخة الاحتياطية');
  },

  'restore': function () {
    var f = document.getElementById('restore-file');
    if (f) f.click();
  },

  'install': function () {
    if (window.__installPrompt) {
      window.__installPrompt.prompt();
      window.__installPrompt = null;
      var b = document.getElementById('btn-install');
      if (b) b.hidden = true;
    } else {
      toast('من قائمة المتصفح اختار "تثبيت التطبيق"');
    }
  },

  'wipe': function () {
    if (!window.confirm('هتمسح كل الفواتير والإعدادات من الجهاز. متأكد؟')) return;
    if (!window.confirm('آخر تأكيد: مسح كل البيانات نهائي.')) return;
    try { localStorage.removeItem(KEY); } catch (e) {}
    S = blankState();
    saveState();
    draft = null;
    reset('setup');
    toast('اتمسح كله');
  },

  'print-period': function () { nav('print', { kind: 'period', p: ui.period }); },
  'print-batch': function () { nav('print', { kind: 'batch' }); },
  'print-go': function () { window.print(); }
};

/* ---------------- الأحداث ---------------- */
function onDocClick(e) {
  var t = e.target;
  var el = t && t.closest ? t.closest('[data-act]') : null;
  if (!el) {
    if (!(t && t.closest && t.closest('#ac'))) hideAC();
    return;
  }
  var act = el.getAttribute('data-act');
  var fn = ACTIONS[act];
  if (!fn) return;
  e.preventDefault();
  fn(el, e);
}

function onFieldInput(el) {
  var f = el.getAttribute('data-f');
  if (!f) return;
  if (f === 'q') {
    ui.q = el.value;
    var box = document.getElementById('invlist');
    if (box) box.innerHTML = invoiceListHTML(ui.q);
    return;
  }
  if (!draft) return;
  if (f === 'customer') { draft.customer = el.value; renderAC(el.value); updatePts(); }
  else if (f === 'cphone') { draft.cphone = el.value; updatePts(); }
  else if (f === 'mfg') { draft.mfg = el.value; updateTotals(); updatePts(); }
}

function onDocInput(e) {
  var el = e.target;
  if (!el || !el.getAttribute) return;
  if (el.getAttribute('data-row') !== null && el.getAttribute('data-k')) { rowInput(el); return; }
  onFieldInput(el);
}

function onDocSubmit(e) {
  var f = e.target;
  if (f && f.id === 'inv-form') { e.preventDefault(); saveDraft(); }
}

function onDocKey(e) {
  if (e.key === 'Escape') { hideAC(); return; }
  if (e.key !== 'Enter') return;
  var panel = document.getElementById('ac');
  if (panel && !panel.hidden) {
    var items = $$('#ac .ac-item');
    if (items.length) { e.preventDefault(); pickCustomer(0); }
  }
}

function onDocChange(e) {
  var el = e.target;
  if (!el || el.id !== 'restore-file') return;
  var file = el.files && el.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var raw = JSON.parse(String(reader.result));
      var data = raw && raw.data ? raw.data : raw;
      var next = normalize(data);
      if (!next.invoices.length && !next.shop) { toast('الملف مفيهوش بيانات فواتير'); return; }
      S = next;
      saveState();
      reset('home');
      toast('اترجعت ' + invoicesWord(S.invoices.length));
   بناء من الأول: شاشة واحدة بس في الـ DOM في أي لحظة، ومكدس تنقّل حقيقي. */
'use strict';

var VERSION = '2.1';
var KEY = 'fawatery.v1';
var PTS_PER_100 = 5, PTS_TARGET = 500, AC_LIMIT = 6;
var CURRENCY = 'ج.م';
var DEFAULT_SELLERS = ['يوسف', 'أ. هاني', 'محمد'];
var DEFAULT_SUMMARY_PHONE = '01032183708';
var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
var DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
var PERIODS = [['day', 'اليوم'], ['week', 'الأسبوع'], ['month', 'الشهر'], ['year', 'السنة'], ['all', 'الكل']];

var S = null;            /* الحالة الوحيدة */
var route = { name: 'setup', params: {} };
var stack = [];          /* مكدس الرجوع */
var draft = null;        /* الفاتورة اللي بتتكتب دلوقتي */
var ui = { period: 'day', weekOffset: 0, q: '', ac: -1 };
var booted = false;

/* ---------------- أدوات ---------------- */
var nf;
try { nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }); }
catch (e) { nf = { format: function (n) { return String(n); } }; }

function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function num(n) { var v = Number(n); return isFinite(v) ? v : 0; }
function fmt(n) { return nf.format(Math.round(num(n) * 100) / 100); }
function money(n) { return fmt(n) + ' ' + CURRENCY; }
function roundPts(n) { return Math.round(num(n) * 10) / 10; }

function toNum(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  s = s.replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); });
  s = s.replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); });
  s = s.replace(/[,\u066C\s]/g, '').replace(/[^\d.\-]/g, '');
  var n = parseFloat(s);
  return isFinite(n) ? n : 0;
}
function digits(p) { return String(p == null ? '' : p).replace(/\D/g, ''); }
function normPhone(p) {
  var d = digits(p);
  if (d.indexOf('00') === 0) d = d.slice(2);
  if (d.indexOf('20') === 0 && d.length > 10) d = d.slice(2);
  if (d.charAt(0) === '0') d = d.slice(1);
  return d;
}
function waNumber(p) {
  var d = digits(p);
  if (!d) return '';
  if (d.indexOf('00') === 0) return d.slice(2);
  if (d.indexOf('20') === 0) return d;
  if (d.charAt(0) === '0') return '20' + d.slice(1);
  if (d.length === 10) return '20' + d;
  return d;
}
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
function uid() { return 'inv' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

/* ---------------- التواريخ ---------------- */
function startOfDay(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x; }
function weekStartFor(d) {
  var x = startOfDay(d);
  var diff = (x.getDay() + 1) % 7;   /* السبت = بداية الأسبوع */
  x.setDate(x.getDate() - diff);
  return x;
}
function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
function shortDate(ts) { var d = new Date(num(ts)); return d.getDate() + ' ' + MONTHS[d.getMonth()]; }
function timeStr(ts) {
  var d = new Date(num(ts)), h = d.getHours(), m = d.getMinutes();
  var ap = h < 12 ? 'ص' : 'م', hh = h % 12;
  if (hh === 0) hh = 12;
  return hh + ':' + (m < 10 ? '0' : '') + m + ' ' + ap;
}
function fullDate(ts) {
  var d = new Date(num(ts));
  return DAYS[(d.getDay() + 1) % 7] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
}
function invoicesWord(n) {
  if (n === 1) return 'فاتورة واحدة';
  if (n === 2) return 'فاتورتين';
  if (n >= 3 && n <= 10) return n + ' فواتير';
  return n + ' فاتورة';
}

/* ---------------- الحالة ---------------- */
function blankState() {
  return {
    shop: '', phone: '', summaryPhone: DEFAULT_SUMMARY_PHONE,
    sellers: DEFAULT_SELLERS.slice(), lastSeller: DEFAULT_SELLERS[0],
    invoices: [], batch: 0, seq: 0,
    redeemed: {}, alerted: {},
    sync: { lastSync: 0 }, queue: [], tombstones: {}
  };
}

function normalizeInvoice(v) {
  v = v || {};
  var items = Array.isArray(v.items) ? v.items.map(function (it) {
    return { name: String((it && it.name) || ''), price: num(it && it.price), qty: num(it && it.qty) || 1 };
  }) : [];
  return {
    id: String(v.id || uid()),
    no: num(v.no),
    customer: String(v.customer || ''),
    cphone: String(v.cphone || ''),
    items: items,
    total: num(v.total) || items.reduce(function (a, it) { return a + it.price * it.qty; }, 0),
    mfg: num(v.mfg),
    ts: num(v.ts) || Date.now(),
    seller: String(v.seller || ''),
    shop: String(v.shop || ''),
    sphone: String(v.sphone || ''),
    updated_at: num(v.updated_at) || num(v.ts) || Date.now()
  };
}

function normalize(d) {
  var s = blankState();
  if (!d || typeof d !== 'object') return s;
  if (typeof d.shop === 'string') s.shop = d.shop;
  if (typeof d.phone === 'string') s.phone = d.phone;
  if (typeof d.summaryPhone === 'string' && d.summaryPhone) s.summaryPhone = d.summaryPhone;
  if (Array.isArray(d.sellers) && d.sellers.length) {
    s.sellers = d.sellers.filter(function (x) { return typeof x === 'string' && x; });
    if (!s.sellers.length) s.sellers = DEFAULT_SELLERS.slice();
  }
  if (typeof d.lastSeller === 'string' && d.lastSeller) s.lastSeller = d.lastSeller;
  s.invoices = Array.isArray(d.invoices) ? d.invoices.map(normalizeInvoice) : [];
  s.batch = num(d.batch);
  s.seq = num(d.seq) || s.invoices.length;
  if (d.redeemed && typeof d.redeemed === 'object') s.redeemed = d.redeemed;
  if (d.alerted && typeof d.alerted === 'object') s.alerted = d.alerted;
  if (d.sync && typeof d.sync.lastSync === 'number') s.sync.lastSync = d.sync.lastSync;
  if (Array.isArray(d.queue)) s.queue = d.queue.filter(function (x) { return typeof x === 'string'; });
  if (d.tombstones && typeof d.tombstones === 'object') s.tombstones = d.tombstones;
  return s;
}

function readLocal() {
  try {
    var raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) { return null; }
}

function loadState() {
  var d = readLocal();
  return d ? normalize(d) : blankState();
}

function saveState() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('مش قادر يحفظ على الجهاز'); }
  idbSet('state', S);
}

/* نسخة احتياطية صغيرة في IndexedDB — بترجع البيانات لو الـ localStorage اتمسح */
var dbPromise = null;
function idbOpen() {
  if (dbPromise) return dbPromise;
  if (!window.indexedDB) return Promise.reject(new Error('no idb'));
  dbPromise = new Promise(function (res, rej) {
    var r = indexedDB.open('fawatery', 1);
    r.onupgradeneeded = function () { if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv'); };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error); };
  });
  return dbPromise;
}
function idbSet(k, v) {
  idbOpen().then(function (db) {
    var tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(v, k);
  }).catch(function () {});
}
function idbGet(k) {
  return idbOpen().then(function (db) {
    return new Promise(function (res, rej) {
      var r = db.transaction('kv', 'readonly').objectStore('kv').get(k);
      r.onsuccess = function () { res(r.result || null); };
      r.onerror = function () { rej(r.error); };
    });
  }).catch(function () { return null; });
}

/* ---------------- حساب الفاتورة ---------------- */
function mfgOf(inv) { return Math.max(0, num(inv && inv.mfg)); }
function grand(inv) { return num(inv && inv.total) + mfgOf(inv); }
function itemsTotal(inv) {
  return (inv.items || []).reduce(function (a, it) { return a + num(it.price) * num(it.qty); }, 0);
}
function custKey(inv) { return normPhone(inv && inv.cphone) || ('n:' + normName(inv && inv.customer)); }
function ptsOf(inv) { return grand(inv) / 100 * PTS_PER_100; }

function earnedPoints(key) {
  return S.invoices.reduce(function (a, inv) { return custKey(inv) === key ? a + ptsOf(inv) : a; }, 0);
}
function balancePoints(key) {
  return roundPts(earnedPoints(key) - num(S.redeemed && S.redeemed[key]));
}

/* العملاء: آخر اسم ورقم لكل عميل من الفواتير */
function customerIndex() {
  var map = {}, order = [];
  S.invoices.forEach(function (inv) {
    var name = String(inv.customer || '').trim();
    var k = custKey(inv);
    if (!k) return;
    var ts = num(inv.ts);
    var rec = map[k];
    if (!rec) {
      map[k] = { key: k, name: name, phone: String(inv.cphone || ''), ts: ts, count: 1, total: grand(inv) };
      order.push(k);
      return;
    }
    rec.count++;
    rec.total += grand(inv);
    if (ts >= rec.ts) { rec.ts = ts; rec.name = name; if (inv.cphone) rec.phone = String(inv.cphone); }
    else if (!rec.phone && inv.cphone) rec.phone = String(inv.cphone);
  });
  var out = order.map(function (k) { return map[k]; });
  out.sort(function (a, b) { return b.ts - a.ts; });
  return out;
}

/* ---------------- التنقّل: شاشة واحدة + مكدس رجوع ---------------- */
function sameParams(a, b) { return JSON.stringify(a || {}) === JSON.stringify(b || {}); }

function render() {
  var view = VIEWS[route.name] || VIEWS.setup;
  var html;
  try { html = view(route.params || {}); }
  catch (e) {
    html = '<div class="card"><h2>حصلت مشكلة في الشاشة دي</h2>' +
      '<p class="muted">ارجع وحاول تاني.</p>' +
      '<button class="btn primary" data-act="root">رجوع</button></div>';
  }
  document.getElementById('app').innerHTML =
    '<div class="view" data-view="' + esc(route.name) + '">' + html + '</div>';
  ui.ac = -1;
  var after = AFTER[route.name];
  if (after) { try { after(route.params || {}); } catch (e) {} }
  window.scrollTo(0, 0);
}

/* فتح شاشة جديدة: بيسجّل اللي إحنا فيه في المكدس */
function nav(name, params) {
  var next = { name: name, params: params || {} };
  if (next.name === route.name && sameParams(next.params, route.params)) return;
  stack.push({ name: route.name, params: route.params });
  route = next;
  render();
  try { history.pushState({ nav: stack.length }, ''); } catch (e) {}
}

/* رجوع: بيرجع للشاشة اللي جه منها فعلًا */
function back() {
  var prev = stack.length ? stack.pop() : null;
  if (!prev) prev = { name: S.shop ? 'home' : 'setup', params: {} };
  route = prev;
  render();
  try { history.replaceState({ nav: stack.length }, ''); } catch (e) {}
}

/* استبدال الشاشة الحالية من غير ما نضيف للمكدس (بعد الحفظ مثلًا) */
function swap(name, params) {
  route = { name: name, params: params || {} };
  render();
  try { history.replaceState({ nav: stack.length }, ''); } catch (e) {}
}

/* استبدال الشاشة الحالية من غير ما نضيف للمكدس (للجذر) */
function reset(name, params) {
  stack = [];
  route = { name: name, params: params || {} };
  render();
  try { history.replaceState({ nav: 0 }, ''); } catch (e) {}
}

function root() { reset(S.shop ? 'home' : 'setup', {}); }

function toast(msg) {
  var box = document.getElementById('toast');
  if (!box) return;
  box.textContent = msg;
  box.className = 'show';
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { box.className = ''; }, 2800);
}
/* ---------------- الشاشات ---------------- */
var VIEWS = {};
var AFTER = {};

function topbarHTML() {
  var back = stack.length > 0
    ? '<button class="icon-btn" data-act="back" aria-label="رجوع">→</button>' : '';
  return '<div class="topbar">' + back +
    '<div class="brand"><div class="logo">ف</div><div>' +
    '<h1>فواتير المعرض</h1><small>' + esc(S.shop || S.phone || 'على جهازك') + '</small>' +
    '</div></div>' +
    '<button class="icon-btn" data-act="nav-settings" aria-label="الإعدادات">⚙</button>' +
    '</div>';
}

function headHTML(title, backAct, cls) {
  return '<div class="head' + (cls ? ' ' + cls : '') + '">' +
    '<button class="icon-btn" data-act="' + (backAct || 'back') + '" aria-label="رجوع">→</button>' +
    '<b>' + esc(title) + '</b>' +
    '</div>';
}

/* ---------------- 1) البداية ---------------- */
VIEWS.setup = function () {
  var shop = S.shop || 'الهداية للأدوات الصحية وفلاتر المياه';
  return '<div class="card" style="text-align:center;padding:26px 18px">' +
    '<div class="logo" style="margin:0 auto 12px;width:52px;height:52px;border-radius:16px;font-size:22px">ف</div>' +
    '<h2 style="margin-bottom:6px">فواتير المعرض</h2>' +
    '<p class="muted" style="margin:0">اعمل فاتورة في ثانية، وابعتها صورة على واتساب.</p>' +
    '</div>' +
    '<div class="card">' +
    '<h2>بياناتك مرة واحدة بس</h2>' +
    '<p class="muted" style="margin:0 0 14px">هتتحفظ على الموبايل وتظهر في كل فاتورة.</p>' +
    '<div class="stack">' +
    '<div class="field"><label for="set-shop">اسم المحل أو اسمك</label>' +
    '<input id="set-shop" data-f="shop" autocomplete="organization" value="' + esc(shop) + '"></div>' +
    '<div class="field"><label for="set-phone">رقم واتساب بتاعك</label>' +
    '<input id="set-phone" data-f="phone" inputmode="tel" placeholder="01xxxxxxxxx" autocomplete="tel" value="' + esc(S.phone) + '"></div>' +
    '<button class="btn primary" data-act="setup-save">يلا نبدأ</button>' +
    '</div></div>' +
    '<p class="hint">مش بنسألك على إيميل ولا باسورد. بياناتك على جهازك بس.</p>';
};

/* ---------------- 2) الرئيسية ---------------- */
function batchInvoices() {
  var n = Math.min(Math.max(0, num(S.batch)), S.invoices.length);
  return n ? S.invoices.slice(S.invoices.length - n) : [];
}

function invoiceRowHTML(inv) {
  var first = (inv.items && inv.items[0] && inv.items[0].name) || 'فاتورة';
  var extra = inv.items && inv.items.length > 1 ? ' +' + (inv.items.length - 1) : '';
  return '<div class="inv" data-act="open-inv" data-id="' + esc(inv.id) + '">' +
    '<div class="no">' + (inv.no || '') + '</div>' +
    '<div class="who"><b>' + esc(inv.customer || 'بدون اسم') + '</b>' +
    '<small>' + esc(first) + extra + ' · ' + esc(timeStr(inv.ts)) + '</small></div>' +
    '<div class="amt">' + esc(money(grand(inv))) + '</div></div>';
}

function invoiceListHTML(q) {
  var nq = normName(q);
  var list = S.invoices.slice().reverse().filter(function (inv) {
    if (!nq) return true;
    if (normName(inv.customer).indexOf(nq) !== -1) return true;
    if (digits(inv.cphone).indexOf(digits(q)) !== -1 && digits(q)) return true;
    return (inv.items || []).some(function (it) { return normName(it.name).indexOf(nq) !== -1; });
  });
  if (!list.length) {
    return '<div class="empty">' + (nq ? 'مفيش فواتير بالاسم ده.' : 'لسه مفيش فواتير. اضغط "فاتورة جديدة" وابدأ.') + '</div>';
  }
  return '<div class="list">' + list.slice(0, 60).map(invoiceRowHTML).join('') + '</div>';
}

VIEWS.home = function () {
  var b = Math.min(num(S.batch), S.invoices.length);
  var circ = 2 * Math.PI * 27;
  var batchTotal = batchInvoices().reduce(function (a, i) { return a + grand(i); }, 0);
  var dash = b ? circ * (1 - Math.min(1, b / 10)) : circ;
  var html = topbarHTML();
  html += '<div class="card"><div class="counter">' +
    '<div class="ring"><svg width="64" height="64" viewBox="0 0 64 64">' +
    '<circle cx="32" cy="32" r="27" fill="none" stroke="#E8EDF2" stroke-width="7"></circle>' +
    '<circle cx="32" cy="32" r="27" fill="none" stroke="#1D4ED8" stroke-width="7" stroke-linecap="round" ' +
    'stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + dash.toFixed(1) + '"></circle></svg>' +
    '<b>' + b + '</b></div>' +
    '<div class="txt"><b>' + (b ? invoicesWord(b) + ' في الملخص' : 'لسه مفيش ملخص') + '</b>' +
    '<span>' + (b ? 'إجمالي الملخص ' + esc(money(batchTotal)) : 'الملخص بيلم الفواتير اللي بتختارها') + '</span></div>' +
    '</div></div>';
  html += '<button class="btn primary" data-act="nav-form" style="padding:19px"><span class="big">＋</span> فاتورة جديدة</button>';
  html += '<div class="row2">' +
    '<button class="btn ghost" data-act="nav-week">الأسبوع</button>' +
    '<button class="btn ghost" data-act="nav-stats">الإحصائيات</button></div>';
  html += '<div class="row2">' +
    '<button class="btn ghost" data-act="nav-cust">العملاء والنقط</button>' +
    (b >= 2 ? '<button class="btn outline" data-act="nav-summary">ملخص ' + b + '</button>'
            : '<button class="btn ghost" data-act="nav-settings">الإعدادات</button>') + '</div>';
  html += '<div class="field" style="margin-top:4px">' +
    '<input data-f="q" placeholder="ابحث باسم العميل أو الصنف" autocomplete="off" value="' + esc(ui.q) + '"></div>';
  html += '<div id="invlist">' + invoiceListHTML(ui.q) + '</div>';
  html += '<p class="hint">' + (S.invoices.length ? 'اضغط على أي فاتورة تفتحها وتعدلها أو تبعتها.' : 'كل حاجة محفوظة على الموبايل.') + '</p>';
  return html;
};

/* ---------------- 3) الفاتورة (جديدة / تعديل) ---------------- */
function blankDraft() {
  return { id: null, no: 0, ts: 0, customer: '', cphone: '', seller: S.lastSeller || S.sellers[0] || '',
           mfg: '', items: [{ name: '', qty: '1', price: '' }] };
}

function draftFrom(inv) {
  return {
    id: inv.id, no: inv.no, ts: inv.ts, customer: inv.customer, cphone: inv.cphone,
    seller: inv.seller || S.lastSeller || '',
    mfg: mfgOf(inv) ? String(mfgOf(inv)) : '',
    items: (inv.items || []).map(function (it) {
      return { name: it.name || '', qty: String(it.qty || 1), price: it.price ? String(it.price) : '' };
    })
  };
}

function rowHTML(i, it) {
  return '<div class="irow">' +
    '<input class="iname" data-row="' + i + '" data-k="name" value="' + esc(it.name) + '" placeholder="اسم الصنف" autocomplete="off">' +
    '<input data-row="' + i + '" data-k="qty" inputmode="decimal" value="' + esc(it.qty) + '" aria-label="الكمية">' +
    '<input data-row="' + i + '" data-k="price" inputmode="decimal" value="' + esc(it.price) + '" placeholder="السعر" aria-label="السعر">' +
    '<button class="del" type="button" data-act="row-del" data-row="' + i + '" aria-label="امسح السطر">✕</button>' +
    '</div>';
}

function itemRowsHTML() {
  var rows = draft.items.map(function (it, i) { return rowHTML(i, it); }).join('');
  return '<div class="irow-lbl"><span>الصنف</span><span>الكمية</span><span>السعر</span><span></span></div>' +
    '<div class="irows" id="irows">' + rows + '</div>';
}

function sellerChipsHTML() {
  return '<div class="chips">' + (S.sellers || []).map(function (s) {
    return '<button type="button" class="chip' + (s === draft.seller ? ' on' : '') + '" data-act="pick-seller" data-name="' + esc(s) + '">' + esc(s) + '</button>';
  }).join('') + '</div>';
}

VIEWS.form = function () {
  if (!draft) draft = blankDraft();
  var editing = !!draft.id;
  var html = headHTML(editing ? 'تعديل فاتورة رقم ' + draft.no : 'فاتورة جديدة');
  html += '<form id="inv-form" class="card stack" novalidate>';
  html += '<div class="field"><label for="f-cust">اسم العميل</label>' +
    '<input id="f-cust" data-f="customer" value="' + esc(draft.customer) + '" placeholder="اسم العميل" autocomplete="off">' +
    '<div class="ac" id="ac" hidden></div></div>';
  html += '<div class="field"><label for="f-phone">واتساب العميل</label>' +
    '<input id="f-phone" data-f="cphone" inputmode="tel" value="' + esc(draft.cphone) + '" placeholder="01xxxxxxxxx" autocomplete="off"></div>';
  html += '<div class="pts" id="pts" hidden>' +
    '<div class="pts-top"><span id="pts-name">نقط العميل</span><b id="pts-val">0 من ' + PTS_TARGET + '</b></div>' +
    '<div class="bar"><i id="pts-bar" style="width:0%"></i></div>' +
    '<div class="pts-sub" id="pts-sub"></div></div>';
  html += '<div><div class="items-head"><b>مين الباع؟</b></div>' + sellerChipsHTML() + '</div>';
  html += '<div><div class="items-head"><b>الأصناف</b><span class="muted" style="font-size:11.5px">سطر جديد بييجي لوحده</span></div>' +
    itemRowsHTML() + '</div>';
  html += '<div class="field"><label for="f-mfg">مصنعية (اختياري)</label>' +
    '<input id="f-mfg" data-f="mfg" inputmode="decimal" value="' + esc(draft.mfg) + '" placeholder="سيبها فاضية لو مفيش"></div>';
  html += '<div class="totals">' +
    '<div class="trow"><span>إجمالي البضاعة</span><b id="t-sub">0 ' + CURRENCY + '</b></div>' +
    '<div class="trow" id="t-mfg-row" hidden><span>المصنعية</span><b id="t-mfg">0 ' + CURRENCY + '</b></div>' +
    '<div class="tdiv"></div>' +
    '<div class="tgrand"><span>الإجمالي المطلوب</span><b id="t-grand">0 ' + CURRENCY + '</b></div></div>';
  html += '<button class="btn primary" type="submit" id="f-save">' + (editing ? 'حفظ التعديل' : 'اعمل الفاتورة') + '</button>';
  html += '</form>';
  html += '<p class="hint">السعر والكمية أرقام بس. الإجمالي بيتحسب لوحده.</p>';
  return html;
};

AFTER.form = function () {
  updateTotals();
  updatePts();
};

/* ---------------- 4) معاينة الفاتورة ---------------- */
VIEWS.invoice = function (p) {
  var inv = findInvoice(p.id);
  if (!inv) return '<div class="card"><h2>الفاتورة مش موجودة</h2>' +
    '<button class="btn primary" data-act="back">رجوع</button></div>';
  return headHTML('الفاتورة جاهزة') +
    '<div class="shot"><img id="inv-img" alt="الفاتورة"></div>' +
    '<div class="stack">' +
    '<button class="btn wa" data-act="share-inv" data-id="' + esc(inv.id) + '">ابعتها على واتساب</button>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="edit-inv" data-id="' + esc(inv.id) + '">عدّل الفاتورة</button>' +
    '<button class="btn danger" data-act="del-inv" data-id="' + esc(inv.id) + '">امسح الفاتورة</button></div>' +
    '<button class="btn ghost" data-act="dl-inv" data-id="' + esc(inv.id) + '">⬇ نزّل الصورة</button>' +
    '</div>' +
    '<p class="hint">واتساب هيفتح على شات العميل. الصورة اتنسخت، دوس في خانة الكتابة واختار "لصق" وبعدين إرسال.</p>';
};

AFTER.invoice = function (p) {
  var inv = findInvoice(p.id);
  var img = document.getElementById('inv-img');
  if (!inv || !img) return;
  img.src = invoiceImage(inv);
};

/* ---------------- 5) ملخص الفواتير ---------------- */
VIEWS.summary = function () {
  var invs = batchInvoices();
  if (invs.length < 1) return headHTML('ملخص الفواتير') +
    '<div class="empty">مفيش فواتير في الملخص.</div>';
  var total = invs.reduce(function (a, i) { return a + grand(i); }, 0);
  return headHTML('ملخص الفواتير') +
    '<div class="card between"><div><b style="font-size:15px">' + esc(invoicesWord(invs.length)) + '</b>' +
    '<div class="muted">إجمالي ' + esc(money(total)) + '</div></div>' +
    '<span class="badge">جاهز للإرسال</span></div>' +
    '<div class="shot"><img id="sum-img" alt="ملخص الفواتير"></div>' +
    '<div class="stack">' +
    '<button class="btn wa" data-act="share-sum">ابعت على واتساب</button>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="dl-sum">⬇ نزّل الصورة</button>' +
    '<button class="btn ghost" data-act="print-batch">🖨 طباعة / PDF</button></div>' +
    '<button class="btn ghost" data-act="reset-batch">ابدأ ملخص جديد</button>' +
    '</div>' +
    '<p class="hint">بعد ما تبعته، "ابدأ ملخص جديد" بيرجّع العداد من الأول.</p>';
};

AFTER.summary = function () {
  var img = document.getElementById('sum-img');
  if (!img) return;
  img.src = summaryImage(batchInvoices());
};
/* ---------------- 6) ملخص الأسبوع ---------------- */
function findInvoice(id) {
  for (var i = 0; i < S.invoices.length; i++) if (S.invoices[i].id === id) return S.invoices[i];
  return null;
}

function sumGrand(list) { return list.reduce(function (a, i) { return a + grand(i); }, 0); }

VIEWS.week = function () {
  var start = addDays(weekStartFor(new Date()), ui.weekOffset * 7);
  var end = addDays(start, 7);
  var invs = S.invoices.filter(function (inv) { return num(inv.ts) >= +start && num(inv.ts) < +end; });
  var total = sumGrand(invs);
  var rows = '';
  for (var i = 0; i < 7; i++) {
    var d = addDays(start, i), ds = +d, de = +addDays(d, 1);
    var dayInvs = invs.filter(function (inv) { return num(inv.ts) >= ds && num(inv.ts) < de; });
    var dt = sumGrand(dayInvs);
    rows += '<div class="day-row' + (dayInvs.length ? '' : ' zero') + '">' +
      '<span>' + DAYS[i] + ' ' + d.getDate() + '</span>' +
      '<span class="cnt">' + (dayInvs.length ? invoicesWord(dayInvs.length) : '—') + '</span>' +
      '<b>' + esc(dt ? money(dt) : '0') + '</b></div>';
  }
  var label = ui.weekOffset === 0 ? 'الأسبوع الحالي' : (ui.weekOffset === -1 ? 'الأسبوع اللي فات' : 'أسبوع ' + shortDate(+start));
  return headHTML('ملخص الأسبوع') +
    '<div class="card">' +
    '<div class="wk-top"><b>' + esc(label) + '</b><span class="muted" style="font-size:12px">' +
    esc(shortDate(+start) + ' — ' + shortDate(+end - 1)) + '</span></div>' +
    '<div class="wk-hero"><b>' + esc(money(total)) + '</b><span>' +
    esc(invs.length ? invoicesWord(invs.length) : 'مفيش فواتير الأسبوع ده') + '</span></div>' +
    '<div class="day-list">' + rows + '</div>' +
    '<div class="row2"><button class="btn ghost sm" data-act="week-prev">الأسبوع اللي فات</button>' +
    '<button class="btn ghost sm" data-act="week-next">الأسبوع الجاي</button></div>' +
    '</div>' +
    '<button class="btn primary" data-act="nav-form" style="padding:19px"><span class="big">＋</span> فاتورة جديدة</button>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="nav-home">الفواتير</button>' +
    '<button class="btn ghost" data-act="nav-stats">الإحصائيات</button></div>' +
    '<p class="hint">الأسبوع من السبت للجمعة.</p>';
};

/* ---------------- 7) الإحصائيات ---------------- */
function periodBounds(p) {
  var now = new Date(), start, end;
  if (p === 'day') { start = startOfDay(now); end = addDays(start, 1); }
  else if (p === 'week') { start = weekStartFor(now); end = addDays(start, 7); }
  else if (p === 'month') { start = new Date(now.getFullYear(), now.getMonth(), 1); end = new Date(now.getFullYear(), now.getMonth() + 1, 1); }
  else if (p === 'year') { start = new Date(now.getFullYear(), 0, 1); end = new Date(now.getFullYear() + 1, 0, 1); }
  else { start = new Date(2000, 0, 1); end = addDays(startOfDay(now), 1); }
  return { start: +start, end: +end };
}

function periodInvoices(p) {
  var b = periodBounds(p);
  return S.invoices.filter(function (inv) { return num(inv.ts) >= b.start && num(inv.ts) < b.end; });
}

function bucketsFor(p, b) {
  var out = [], i, d, n;
  if (p === 'day') {
    var labs = ['12ص', '4ص', '8ص', '12م', '4م', '8م'];
    for (i = 0; i < 6; i++) out.push({ from: b.start + i * 14400000, to: b.start + (i + 1) * 14400000, label: labs[i] });
  } else if (p === 'week') {
    for (i = 0; i < 7; i++) {
      d = addDays(new Date(b.start), i);
      out.push({ from: +d, to: +addDays(d, 1), label: DAYS[i] });
    }
  } else if (p === 'month') {
    d = new Date(b.start);
    n = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    for (i = 1; i <= n; i++) out.push({ from: +new Date(d.getFullYear(), d.getMonth(), i), to: +new Date(d.getFullYear(), d.getMonth(), i + 1), label: (i === 1 || (i - 1) % 5 === 0) ? String(i) : '' });
  } else if (p === 'year') {
    for (i = 0; i < 12; i++) out.push({ from: +new Date(new Date(b.start).getFullYear(), i, 1), to: +new Date(new Date(b.start).getFullYear(), i + 1, 1), label: MONTHS[i].slice(0, 3) });
  } else {
    var ys = {}, minY = new Date().getFullYear();
    S.invoices.forEach(function (inv) {
      var y = new Date(num(inv.ts)).getFullYear();
      ys[y] = 1;
      if (y < minY) minY = y;
    });
    for (i = minY; i <= new Date().getFullYear(); i++) {
      out.push({ from: +new Date(i, 0, 1), to: +new Date(i + 1, 0, 1), label: String(i).slice(2) });
    }
  }
  return out;
}

VIEWS.stats = function () {
  var p = ui.period;
  var b = periodBounds(p);
  var invs = periodInvoices(p);
  var total = sumGrand(invs);
  var prevTotal = 0;
  if (p !== 'all') {
    var span = b.end - b.start;
    prevTotal = sumGrand(S.invoices.filter(function (inv) { return num(inv.ts) >= b.start - span && num(inv.ts) < b.start; }));
  }
  var avg = invs.length ? total / invs.length : 0;
  var title = { day: 'مبيعات اليوم', week: 'مبيعات الأسبوع', month: 'مبيعات الشهر', year: 'مبيعات السنة', all: 'إجمالي كل الفواتير' }[p];

  var delta = '';
  if (p !== 'all' && prevTotal > 0) {
    var pct = Math.round((total - prevTotal) / prevTotal * 100);
    delta = '<span class="delta ' + (pct >= 0 ? 'up' : 'down') + '">' + (pct >= 0 ? '▲ ' : '▼ ') + Math.abs(pct) + '% عن الفترة اللي فاتت</span>';
  }

  var bk = bucketsFor(p, b);
  bk.forEach(function (x) {
    x.value = invs.reduce(function (a, inv) { var t = num(inv.ts); return (t >= x.from && t < x.to) ? a + grand(inv) : a; }, 0);
  });
  var max = bk.reduce(function (m, x) { return Math.max(m, x.value); }, 0);

  var chart = bk.map(function (x) {
    var h = max ? Math.max(3, Math.round(x.value / max * 100)) : 3;
    return '<div class="cb"><i class="' + (x.value ? 'on' : '') + '" style="height:' + h + '%"></i></div>';
  }).join('');
  var chartX = bk.map(function (x) { return '<span>' + esc(x.label) + '</span>'; }).join('');

  var prods = {};
  invs.forEach(function (inv) {
    (inv.items || []).forEach(function (it) {
      var nm = String(it.name || '').trim();
      if (!nm) return;
      var k = normName(nm);
      if (!prods[k]) prods[k] = { name: nm, amount: 0, qty: 0 };
      prods[k].amount += num(it.price) * num(it.qty);
      prods[k].qty += num(it.qty);
    });
  });
  var tops = Object.keys(prods).map(function (k) { return prods[k]; })
    .sort(function (a, c) { return c.amount - a.amount; }).slice(0, 3);
  var topsHTML = tops.length ? tops.map(function (t) {
    return '<div class="top-row"><span class="tn">' + esc(t.name) + '</span><b>' + esc(money(t.amount)) + '</b></div>';
  }).join('') : '<p class="muted" style="margin:6px 0 0">مفيش أصناف في الفترة دي.</p>';

  return headHTML('الإحصائيات') +
    '<div class="st-hero"><div class="lbl">' + esc(title) + '</div>' +
    '<div class="val">' + esc(money(total)) + '</div>' + delta +
    '<div class="sub"><span><b>' + invs.length + '</b> فاتورة</span>' +
    '<span>متوسط الفاتورة <b>' + esc(money(avg)) + '</b></span></div></div>' +
    '<div class="chips tight">' + PERIODS.map(function (x) {
      return '<button class="chip' + (x[0] === p ? ' on' : '') + '" data-act="pick-period" data-p="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>' +
    '<div class="card"><div class="between"><b style="font-size:14px">التوزيع</b>' +
    '<span class="muted" style="font-size:11.5px">أعلى ' + esc(money(max)) + '</span></div>' +
    '<div class="chart">' + chart + '</div><div class="chart-x">' + chartX + '</div></div>' +
    '<div class="card"><b style="font-size:14px">الأكثر مبيعًا</b>' + topsHTML + '</div>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="print-period">🖨 طباعة / PDF</button>' +
    '<button class="btn ghost" data-act="nav-home">الفواتير</button></div>';
};

/* ---------------- 8) العملاء والنقط ---------------- */
VIEWS.cust = function () {
  var list = customerIndex().map(function (c) {
    c.points = balancePoints(c.key);
    return c;
  }).sort(function (a, b) { return b.points - a.points || b.ts - a.ts; });

  var html = headHTML('العملاء والنقط');
  if (!list.length) {
    return html + '<div class="empty">لسه مفيش عملاء. أول فاتورة بتضيف العميل هنا لوحده.</div>' +
      '<p class="hint">5 نقط لكل 100 ج.م. لما العميل يوصل ' + PTS_TARGET + ' نقطة بيظهر تنبيه إنه يستاهل مكافأة.</p>';
  }
  html += '<div class="cust">' + list.map(function (c) {
    var pct = Math.min(100, c.points / PTS_TARGET * 100);
    var hit = c.points >= PTS_TARGET;
    return '<div class="cust-row">' +
      '<div class="cust-top"><span class="cust-name">' + esc(c.name || 'بدون اسم') +
      (hit ? '<span class="badge">مكافأة جاهزة</span>' : '') + '</span>' +
      '<span class="cust-pts"><b>' + esc(fmt(roundPts(c.points))) + '</b> من ' + PTS_TARGET + '</span></div>' +
      '<div class="cust-meta">' + esc(c.phone || 'مفيش رقم') + ' · ' + esc(invoicesWord(c.count)) + ' · ' + esc(money(c.total)) + '</div>' +
      '<div class="bar"><i style="width:' + pct.toFixed(0) + '%"></i></div>' +
      '<div class="cust-actions"><button class="btn ghost sm" data-act="reset-pts" data-key="' + esc(c.key) + '" data-name="' + esc(c.name) + '">صفّر النقط</button></div>' +
      '</div>';
  }).join('') + '</div>';
  html += '<p class="hint">5 نقط لكل 100 ج.م. لما العميل يوصل ' + PTS_TARGET + ' نقطة بيظهر تنبيه إنه يستاهل مكافأة، وبعد ما تصرفها اضغط "صفّر النقط".</p>';
  return html;
};

/* ---------------- 9) الإعدادات ---------------- */
VIEWS.settings = function () {
  var b = Math.min(num(S.batch), S.invoices.length);
  return headHTML('الإعدادات') +
    '<div class="card stack">' +
    '<div class="field"><label for="cfg-shop">اسم المحل</label><input id="cfg-shop" data-f="cfg-shop" value="' + esc(S.shop) + '"></div>' +
    '<div class="field"><label for="cfg-phone">رقم واتساب</label><input id="cfg-phone" data-f="cfg-phone" inputmode="tel" value="' + esc(S.phone) + '"></div>' +
    '<div class="field"><label for="cfg-sum">رقم واتساب اللي بيستقبل الملخص</label><input id="cfg-sum" data-f="cfg-sum" inputmode="tel" value="' + esc(S.summaryPhone) + '" placeholder="01xxxxxxxxx"></div>' +
    '<div class="field"><label for="cfg-sellers">أسماء الباعين (افصل بينهم بفاصلة)</label><input id="cfg-sellers" data-f="cfg-sellers" value="' + esc((S.sellers || []).join('، ')) + '"></div>' +
    '<button class="btn primary" data-act="save-cfg">حفظ</button></div>' +
    '<div class="card between"><div><b style="font-size:14px">الملخص الحالي</b>' +
    '<div class="muted">' + (b ? invoicesWord(b) + ' · ' + esc(money(sumGrand(batchInvoices()))) : 'فاضي') + '</div></div>' +
    '<button class="btn ghost sm" data-act="reset-batch">ابدأ ملخص جديد</button></div>' +
    '<div class="card stack"><b style="font-size:14px">تثبيت التطبيق</b>' +
    '<p class="muted" style="margin:0">لو مش مثبّت: من قائمة المتصفح (الثلاث نقط) اختار "تثبيت التطبيق" أو "إضافة للشاشة الرئيسية".</p>' +
    '<button class="btn ghost sm" data-act="install" id="btn-install" hidden>ثبّت التطبيق</button></div>' +
    '<div class="card stack"><b style="font-size:14px">نسخة احتياطية</b>' +
    '<p class="muted" style="margin:0">نزّل ملف فيه كل الفواتير، وترجعه في أي وقت.</p>' +
    '<button class="btn ghost" data-act="backup">نسخة احتياطية</button>' +
    '<button class="btn ghost" data-act="restore">استرجاع نسخة</button>' +
    '<input type="file" id="restore-file" accept="application/json,.json" hidden></div>' +
    '<div class="note">كل حاجة محفوظة على الموبايل ده، ومفيش حسابات ولا إنترنت. خد نسخة احتياطية كل فترة.</div>' +
    '<button class="btn danger" data-act="wipe">مسح كل البيانات</button>' +
    '<p class="foot">فواتير المعرض · نسخة ' + VERSION + '</p>';
};

AFTER.settings = function () {
  var btn = document.getElementById('btn-install');
  if (btn && window.__installPrompt) btn.hidden = false;
};

/* ---------------- 10) الطباعة ---------------- */
function printRowsHTML(invs, withTotal) {
  var rows = invs.map(function (inv) {
    var names = (inv.items || []).map(function (it) { return it.name; }).filter(Boolean).join(' + ');
    return '<tr><td>' + esc(shortDate(inv.ts)) + '</td><td class="c">' + esc(inv.customer) + '</td>' +
      '<td class="i">' + esc(names) + '</td><td class="a">' + esc(money(grand(inv))) + '</td></tr>';
  }).join('');
  return '<table class="pr-tbl"><thead><tr><th>التاريخ</th><th>العميل</th><th>الأصناف</th><th style="text-align:left">الإجمالي</th></tr></thead>' +
    '<tbody>' + rows + '</tbody></table>' +
    (withTotal ? '<div class="pr-grand"><span>الإجمالي</span><b>' + esc(money(sumGrand(invs))) + '</b></div>' : '');
}

VIEWS.print = function (p) {
  var kind = p.kind || 'period';
  var invs, title, sub;
  if (kind === 'batch') {
    invs = batchInvoices().slice().sort(function (a, b) { return num(a.ts) - num(b.ts); });
    title = 'ملخص الفواتير';
    sub = invoicesWord(invs.length) + ' · ' + money(sumGrand(invs));
  } else {
    invs = periodInvoices(p.p || ui.period).slice().sort(function (a, b) { return num(a.ts) - num(b.ts); });
    title = 'ملخص ' + ({ day: 'اليوم', week: 'الأسبوع', month: 'الشهر', year: 'السنة', all: 'كل الفترات' }[p.p || ui.period]);
    sub = invoicesWord(invs.length) + ' · ' + money(sumGrand(invs));
  }
  return headHTML('ملخص للطباعة', 'back', 'no-print') +
    '<button class="btn primary no-print" data-act="print-go">🖨 اطبع / احفظ PDF</button>' +
    '<p class="hint no-print">من نافذة الطباعة اختار "حفظ كـ PDF".</p>' +
    '<div class="card">' +
    '<div class="pr-head"><b>' + esc(title) + '</b>' +
    (S.shop ? '<span>' + esc(S.shop) + '</span>' : '') +
    '<small>' + esc(sub) + '</small></div>' +
    (invs.length ? printRowsHTML(invs, true) : '<p class="muted" style="text-align:center">مفيش فواتير في الفترة دي.</p>') +
    '</div>';
};
/* ---------------- رسم صور الفواتير (Canvas) ---------------- */
var FONT = 'system-ui,-apple-system,"Noto Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif';

function newCanvas(w, h, scale) {
  var c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  var ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'middle';
  return { c: c, ctx: ctx };
}

function roundRect(ctx, x, y, w, h, r) {
  var rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function setFont(ctx, weight, size) { ctx.font = weight + ' ' + size + 'px ' + FONT; }

function fitText(ctx, s, maxW) {
  s = String(s == null ? '' : s);
  if (!maxW || ctx.measureText(s).width <= maxW) return s;
  var t = s;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function txt(ctx, s, x, y, o) {
  o = o || {};
  ctx.save();
  ctx.direction = o.ltr ? 'ltr' : 'rtl';
  setFont(ctx, o.weight || '600', o.size || 14);
  ctx.fillStyle = o.color || '#0F172A';
  ctx.textAlign = o.align || 'right';
  ctx.fillText(fitText(ctx, s, o.maxWidth), x, y);
  ctx.restore();
}

function grad(ctx, x, y, w, h) {
  var g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#0B1220');
  g.addColorStop(1, '#1E3A8A');
  return g;
}

/* ---------- صورة الفاتورة ---------- */
function invoiceImage(inv) {
  var W = 540, CARD = 18, PAD = 44;
  var L = CARD + PAD, R = W - CARD - PAD, CW = R - L;
  var n = Math.max(1, (inv.items || []).length);
  var mfg = mfgOf(inv), total = num(inv.total), grandT = total + mfg;
  var HEAD = 132;
  var yCust = CARD + HEAD + 30;
  var yTable = yCust + 86;
  var yRows = yTable + 34;
  var yTotals = yRows + n * 46 + 18;
  var boxH = 58 + (mfg > 0 ? 30 : 0) + 54;
  var yFoot = yTotals + boxH + 48;
  var H = yFoot + 76;

  var o = newCanvas(W, H, 2), ctx = o.ctx;

  ctx.fillStyle = '#EDF0F7';
  ctx.fillRect(0, 0, W, H);

  /* الكارت */
  roundRect(ctx, CARD, CARD, W - CARD * 2, H - CARD * 2, 22);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.save();
  roundRect(ctx, CARD, CARD, W - CARD * 2, H - CARD * 2, 22);
  ctx.clip();
  ctx.fillStyle = grad(ctx, CARD, CARD, W - CARD * 2, HEAD);
  ctx.fillRect(CARD, CARD, W - CARD * 2, HEAD);
  ctx.restore();
  roundRect(ctx, CARD, CARD, W - CARD * 2, H - CARD * 2, 22);
  ctx.strokeStyle = '#E1E5EE';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  /* الهيدر */
  var shop = inv.shop || S.shop || 'فاتورة';
  var shopSize = 21;
  setFont(ctx, '800', shopSize);
  while (shopSize > 13 && ctx.measureText(shop).width > 330) { shopSize -= 1; setFont(ctx, '800', shopSize); }
  txt(ctx, shop, R, CARD + 54, { weight: '800', size: shopSize, color: '#FFFFFF', maxWidth: 330 });
  txt(ctx, 'فاتورة رقم ' + inv.no + ' · ' + shortDate(inv.ts) + ' · ' + timeStr(inv.ts), R, CARD + 88,
    { weight: '500', size: 12, color: 'rgba(255,255,255,.78)', maxWidth: 330 });
  ctx.fillStyle = 'rgba(255,255,255,.16)';
  ctx.beginPath(); ctx.arc(L + 20, CARD + 66, 20, 0, Math.PI * 2); ctx.fill();
  txt(ctx, 'ف', L + 20, CARD + 66, { weight: '800', size: 18, color: '#FFFFFF', align: 'center' });

  /* العميل */
  txt(ctx, 'العميل', R, yCust, { weight: '600', size: 11.5, color: '#8A93A6' });
  txt(ctx, inv.customer || '', R, yCust + 25, { weight: '800', size: 19, color: '#0F172A', maxWidth: 270 });
  txt(ctx, 'واتساب', L, yCust, { weight: '600', size: 11.5, color: '#8A93A6', align: 'left' });
  txt(ctx, inv.cphone || '', L, yCust + 25, { weight: '600', size: 14, color: '#3B4761', align: 'left', maxWidth: 165, ltr: true });

  if (inv.seller) {
    var sTxt = 'الباع: ' + inv.seller;
    setFont(ctx, '700', 12.5);
    var sW = ctx.measureText(sTxt).width + 26;
    ctx.fillStyle = '#EEF2FF';
    roundRect(ctx, R - sW, yCust + 40, sW, 28, 14);
    ctx.fill();
    txt(ctx, sTxt, R - 13, yCust + 54, { weight: '700', size: 12.5, color: '#16308F' });
  }

  /* رأس الجدول */
  ctx.fillStyle = '#F4F6FB';
  roundRect(ctx, L, yTable, CW, 34, 10);
  ctx.fill();
  var cQty = R - CW * 0.62;
  txt(ctx, 'الصنف', R - 12, yTable + 17, { weight: '700', size: 11.5, color: '#6B7488' });
  txt(ctx, 'الكمية', cQty, yTable + 17, { weight: '700', size: 11.5, color: '#6B7488', align: 'center' });
  txt(ctx, 'الإجمالي', L + 12, yTable + 17, { weight: '700', size: 11.5, color: '#6B7488', align: 'left' });

  /* الصفوف */
  var y = yRows;
  (inv.items || []).forEach(function (it, i) {
    if (i % 2 === 1) { ctx.fillStyle = '#FAFBFE'; ctx.fillRect(L, y, CW, 46); }
    txt(ctx, it.name, R - 12, y + 17, { weight: '700', size: 14.5, color: '#0F172A', maxWidth: CW * 0.5 });
    txt(ctx, fmt(it.price) + ' للوحدة', R - 12, y + 32, { weight: '500', size: 11, color: '#8A93A6', maxWidth: CW * 0.5 });
    txt(ctx, fmt(it.qty), cQty, y + 23, { weight: '600', size: 13.5, color: '#5B6478', align: 'center' });
    txt(ctx, fmt(num(it.price) * num(it.qty)), L + 12, y + 23, { weight: '700', size: 14.5, color: '#0F172A', align: 'left' });
    ctx.fillStyle = '#EDF0F6';
    ctx.fillRect(L, y + 45, CW, 1);
    y += 46;
  });

  /* الإجماليات */
  ctx.fillStyle = '#F6F8FC';
  roundRect(ctx, L, yTotals, CW, boxH, 16);
  ctx.fill();
  var line = yTotals + 30;
  txt(ctx, 'إجمالي البضاعة', R - 16, line, { weight: '600', size: 13, color: '#5B6478' });
  txt(ctx, money(total), L + 16, line, { weight: '700', size: 14, color: '#0F172A', align: 'left' });
  if (mfg > 0) {
    line += 30;
    txt(ctx, 'المصنعية', R - 16, line, { weight: '600', size: 13, color: '#5B6478' });
    txt(ctx, money(mfg), L + 16, line, { weight: '700', size: 14, color: '#0F172A', align: 'left' });
  }
  var dY = line + 18;
  ctx.fillStyle = '#DFE4EF';
  ctx.fillRect(L + 16, dY, CW - 32, 1);
  txt(ctx, 'الإجمالي المطلوب', R - 16, dY + 30, { weight: '800', size: 15, color: '#0F172A' });
  txt(ctx, money(grandT), L + 16, dY + 30, { weight: '800', size: 23, color: '#1D4ED8', align: 'left' });

  /* الفوتر */
  ctx.fillStyle = '#E9EDF4';
  ctx.fillRect(L, yFoot - 30, CW, 1);
  txt(ctx, 'شكراً لتعاملكم', W / 2, yFoot, { weight: '700', size: 14, color: '#3B4761', align: 'center' });
  var sub = (inv.shop || S.shop || '');
  var ph = inv.sphone || S.phone;
  if (ph) sub += (sub ? ' · ' : '') + ph;
  txt(ctx, sub, W / 2, yFoot + 22, { weight: '500', size: 11.5, color: '#8A93A6', align: 'center', maxWidth: CW });
  txt(ctx, 'فاتورة رقم ' + inv.no, W / 2, yFoot + 42, { weight: '600', size: 10.5, color: '#B4BAC8', align: 'center' });

  return o.c.toDataURL('image/png');
}

/* ---------- صورة الملخص ---------- */
function groupByWeek(invs) {
  var map = {}, keys = [];
  (invs || []).forEach(function (inv) {
    var k = +weekStartFor(new Date(num(inv.ts)));
    if (!map[k]) { map[k] = { start: k, invoices: [] }; keys.push(k); }
    map[k].invoices.push(inv);
  });
  keys.sort(function (a, b) { return b - a; });
  return keys.map(function (k) {
    var g = map[k];
    g.invoices.sort(function (a, b) { return num(b.ts) - num(a.ts); });
    g.total = sumGrand(g.invoices);
    g.end = +addDays(new Date(k), 6);
    return g;
  });
}

function summaryImage(invs) {
  var groups = groupByWeek(invs);
  var W = 540, L = 44, R = W - 44, CW = R - L;
  var HEAD = 124, BAND = 54, ROW = 52, GAP = 16;
  var bodyH = groups.reduce(function (a, g) { return a + BAND + 8 + g.invoices.length * ROW + GAP; }, 0);
  var H = HEAD + 34 + bodyH + 96;
  var o = newCanvas(W, H, 2), ctx = o.ctx;

  ctx.fillStyle = '#EDF0F7';
  ctx.fillRect(0, 0, W, H);

  /* هيدر */
  ctx.save();
  roundRect(ctx, 0, 0, W, HEAD + 26, 0);
  ctx.clip();
  ctx.fillStyle = grad(ctx, 0, 0, W, HEAD);
  ctx.fillRect(0, 0, W, HEAD + 26);
  ctx.restore();
  txt(ctx, 'ملخص الفواتير', R, 44, { weight: '800', size: 22, color: '#FFFFFF', maxWidth: CW });
  txt(ctx, (S.shop || 'فواتير المعرض'), R, 74, { weight: '500', size: 12.5, color: 'rgba(255,255,255,.78)', maxWidth: CW });
  txt(ctx, invoicesWord((invs || []).length) + ' · ' + shortDate(Date.now()), L, 44,
    { weight: '600', size: 12, color: 'rgba(255,255,255,.7)', align: 'left' });
  txt(ctx, money(sumGrand(invs || [])), L, 78, { weight: '800', size: 19, color: '#FFFFFF', align: 'left' });

  var y = HEAD + 34;
  groups.forEach(function (g) {
    ctx.fillStyle = '#F2F5FC';
    roundRect(ctx, L, y, CW, BAND, 12);
    ctx.fill();
    txt(ctx, shortDate(g.start) + ' — ' + shortDate(g.end), R - 14, y + 20, { weight: '800', size: 13, color: '#16308F', maxWidth: CW * 0.5 });
    txt(ctx, invoicesWord(g.invoices.length), R - 14, y + 38, { weight: '500', size: 11, color: '#5B6478' });
    txt(ctx, money(g.total), L + 14, y + 27, { weight: '800', size: 15, color: '#0F172A', align: 'left' });
    y += BAND + 8;

    g.invoices.forEach(function (inv, i) {
      if (i % 2 === 1) { ctx.fillStyle = '#FAFBFE'; ctx.fillRect(L, y, CW, ROW); }
      txt(ctx, inv.customer || 'بدون اسم', R - 12, y + 18, { weight: '700', size: 13.5, color: '#0F172A', maxWidth: CW * 0.52 });
      var names = (inv.items || []).map(function (it) { return it.name; }).filter(Boolean).join(' + ');
      txt(ctx, names, R - 12, y + 35, { weight: '500', size: 10.5, color: '#8A93A6', maxWidth: CW * 0.62 });
      txt(ctx, money(grand(inv)), L + 12, y + 26, { weight: '700', size: 13, color: '#0F172A', align: 'left' });
      ctx.fillStyle = '#EDF0F6';
      ctx.fillRect(L, y + ROW - 1, CW, 1);
      y += ROW;
    });
    y += GAP;
  });

  /* الإجمالي */
  ctx.fillStyle = '#0B1220';
  roundRect(ctx, L, H - 82, CW, 54, 14);
  ctx.fill();
  txt(ctx, 'الإجمالي', R - 16, H - 55, { weight: '800', size: 14, color: '#FFFFFF' });
  txt(ctx, money(sumGrand(invs || [])), L + 16, H - 55, { weight: '800', size: 20, color: '#FFFFFF', align: 'left' });

  return o.c.toDataURL('image/png');
}
/* ---------------- الأفعال ---------------- */
function setVal(id, v) { var el = document.getElementById(id); if (el) el.value = v; }
function focusEl(id) { var el = document.getElementById(id); if (el) { try { el.focus(); } catch (e) {} } }

/* ---------- الفورم ---------- */
function updateTotals() {
  var sub = 0;
  (draft.items || []).forEach(function (it) { sub += toNum(it.price) * (toNum(it.qty) || 1); });
  var mfg = Math.max(0, toNum(draft.mfg));
  var g = sub + mfg;
  var a = document.getElementById('t-sub');
  if (a) a.textContent = money(sub);
  var row = document.getElementById('t-mfg-row');
  if (row) row.hidden = !(mfg > 0);
  var b = document.getElementById('t-mfg');
  if (b) b.textContent = money(mfg);
  var c = document.getElementById('t-grand');
  if (c) c.textContent = money(g);
}

function appendRow() {
  var i = draft.items.length;
  draft.items.push({ name: '', qty: '1', price: '' });
  var box = document.getElementById('irows');
  if (!box) return;
  var div = document.createElement('div');
  div.innerHTML = rowHTML(i, draft.items[i]);
  var row = div.firstChild;
  box.appendChild(row);
}

function renumberRows() {
  var box = document.getElementById('irows');
  if (!box) return;
  box.innerHTML = draft.items.map(function (it, i) { return rowHTML(i, it); }).join('');
}

function rowInput(el) {
  var i = parseInt(el.getAttribute('data-row'), 10);
  var k = el.getAttribute('data-k');
  if (!draft.items[i] || !k) return;
  draft.items[i][k] = el.value;
  var last = draft.items.length - 1;
  if (i === last) {
    var it = draft.items[i];
    if (String(it.name || '').trim() || toNum(it.price) > 0) appendRow();
  }
  updateTotals();
  if (k === 'name' || k === 'price') updatePts();
}

function rowDelete(i) {
  if (draft.items.length <= 1) { draft.items = [{ name: '', qty: '1', price: '' }]; }
  else { draft.items.splice(i, 1); }
  renumberRows();
  updateTotals();
}

function updatePts() {
  var box = document.getElementById('pts');
  if (!box) return;
  var name = String(draft.customer || '').trim();
  var phone = String(draft.cphone || '').trim();
  if (!name && !phone) { box.hidden = true; return; }
  var key = normPhone(phone) || ('n:' + normName(name));
  var bal = balancePoints(key);
  var sub = 0;
  (draft.items || []).forEach(function (it) { sub += toNum(it.price) * (toNum(it.qty) || 1); });
  var add = (sub + Math.max(0, toNum(draft.mfg))) / 100 * PTS_PER_100;
  var pct = Math.min(100, (bal + add) / PTS_TARGET * 100);
  box.hidden = false;
  var nm = document.getElementById('pts-name');
  if (nm) nm.textContent = 'نقط ' + (name || 'العميل');
  var vl = document.getElementById('pts-val');
  if (vl) vl.textContent = fmt(roundPts(bal + add)) + ' من ' + PTS_TARGET;
  var bar = document.getElementById('pts-bar');
  if (bar) bar.style.width = pct.toFixed(0) + '%';
  var sb = document.getElementById('pts-sub');
  if (sb) {
    sb.textContent = (bal + add) >= PTS_TARGET
      ? 'وصل لحد المكافأة — يستاهل مكافأة 🎉'
      : 'فاضل ' + fmt(roundPts(PTS_TARGET - bal - add)) + ' نقطة للمكافأة';
  }
}

function hideAC() {
  var p = document.getElementById('ac');
  if (p) { p.hidden = true; p.innerHTML = ''; }
  ui.ac = -1;
  ui.acList = [];
}

function customerMatches(q) {
  var all = customerIndex(), nq = normName(q);
  if (!nq) return [];
  var starts = [], inside = [];
  all.forEach(function (c) {
    var n = normName(c.name);
    if (n.indexOf(nq) === 0) starts.push(c);
    else if (n.indexOf(nq) !== -1) inside.push(c);
  });
  return starts.concat(inside).slice(0, AC_LIMIT);
}

function renderAC(q) {
  var panel = document.getElementById('ac');
  if (!panel) return;
  var list = customerMatches(q);
  ui.acList = list;
  ui.ac = -1;
  if (!list.length) { panel.hidden = true; panel.innerHTML = ''; return; }
  panel.innerHTML = list.map(function (c, i) {
    return '<div class="ac-item" data-act="ac-pick" data-i="' + i + '">' +
      '<span class="an">' + esc(c.name) + '</span>' +
      '<span class="ap">' + esc(c.phone || '') + '</span></div>';
  }).join('');
  panel.hidden = false;
}

function pickCustomer(i) {
  var c = (ui.acList || [])[i];
  if (!c) return;
  draft.customer = c.name;
  draft.cphone = c.phone || '';
  setVal('f-cust', draft.customer);
  setVal('f-phone', draft.cphone);
  hideAC();
  updatePts();
  focusEl('f-cust');
}

function saveDraft() {
  var cust = String(draft.customer || '').trim();
  var phone = String(draft.cphone || '').trim();
  if (!cust) { toast('اكتب اسم العميل'); focusEl('f-cust'); return; }
  if (digits(phone).length < 8) { toast('اكتب رقم واتساب صحيح'); focusEl('f-phone'); return; }

  var items = draft.items.map(function (it) {
    return { name: String(it.name || '').trim(), price: toNum(it.price), qty: toNum(it.qty) || 1 };
  }).filter(function (it) { return it.name || it.price > 0; });
  if (!items.length) { toast('زوّد صنف واحد على الأقل'); return; }
  items.forEach(function (it) { if (!it.name) it.name = 'صنف'; });

  var total = items.reduce(function (a, it) { return a + it.price * it.qty; }, 0);
  var mfg = Math.max(0, toNum(draft.mfg));
  var now = Date.now();
  var inv = draft.id ? findInvoice(draft.id) : null;

  if (inv) {
    inv.customer = cust; inv.cphone = phone; inv.items = items;
    inv.total = total; inv.mfg = mfg; inv.seller = draft.seller || ''; inv.updated_at = now;
  } else {
    var maxNo = S.invoices.reduce(function (m, x) { return Math.max(m, num(x.no)); }, 0);
    inv = {
      id: uid(), no: maxNo + 1, customer: cust, cphone: phone, items: items,
      total: total, mfg: mfg, ts: now, seller: draft.seller || '',
      shop: S.shop, sphone: S.phone, updated_at: now
    };
    S.invoices.push(inv);
    S.seq = inv.no;
    S.batch = Math.min(S.invoices.length, num(S.batch) + 1);
  }
  if (draft.seller) S.lastSeller = draft.seller;
  saveState();

  var key = custKey(inv), bal = balancePoints(key);
  if (bal >= PTS_TARGET && !(S.alerted && S.alerted[key])) {
    S.alerted = S.alerted || {};
    S.alerted[key] = true;
    saveState();
    toast('🎉 ' + cust + ' وصل ' + fmt(bal) + ' نقطة — يستاهل مكافأة');
  } else {
    toast(inv.no ? 'الفاتورة اتحفظت' : 'اتحفظ');
  }
  var wasEdit = !!draft.id;
  draft = null;
  if (wasEdit && stack.length) {
    var top = stack[stack.length - 1];
    if (top && top.name === 'invoice' && top.params && top.params.id === inv.id) stack.pop();
  }
  swap('invoice', { id: inv.id });
}

/* ---------- الصور ---------- */
function dataURLtoBlob(d) {
  var parts = String(d).split(',');
  var mime = (/:(.*?);/.exec(parts[0]) || [])[1] || 'image/png';
  var bin = atob(parts[1]);
  var u8 = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: mime });
}

function downloadDataUrl(d, name) {
  var a = document.createElement('a');
  a.href = d; a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 800);
}

function downloadBlob(blob, name) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 1200);
}

function openWa(phone, text) {
  var n = waNumber(phone);
  var url = n ? ('https://wa.me/' + n) : 'https://wa.me/';
  if (text) url += '?text=' + encodeURIComponent(text);
  window.open(url, '_blank');
}

function shareImage(dataUrl, filename, phone, caption) {
  var blob = dataURLtoBlob(dataUrl);
  if (navigator.clipboard && window.ClipboardItem && navigator.clipboard.write) {
    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () {
      toast('الصورة اتنسخت — الصقها في واتساب');
      openWa(phone, caption);
    }).catch(function () {
      downloadDataUrl(dataUrl, filename);
      toast('نزّلنا الصورة — ابعتها من الاستوديو');
      openWa(phone, caption);
    });
    return;
  }
  downloadDataUrl(dataUrl, filename);
  toast('نزّلنا الصورة — ابعتها من الاستوديو');
  openWa(phone, caption);
}

/* ---------- إجراءات الشاشات ---------- */
var ACTIONS = {
  'back': function () { back(); },
  'root': function () { root(); },
  'nav-home': function () { nav('home'); },
  'nav-form': function () { draft = blankDraft(); nav('form'); },
  'nav-week': function () { ui.weekOffset = 0; nav('week'); },
  'nav-stats': function () { nav('stats'); },
  'nav-cust': function () { nav('cust'); },
  'nav-settings': function () { nav('settings'); },
  'nav-summary': function () { nav('summary'); },
  'open-inv': function (el) { nav('invoice', { id: el.getAttribute('data-id') }); },

  'setup-save': function () {
    var shop = String((document.getElementById('set-shop') || {}).value || '').trim();
    var phone = String((document.getElementById('set-phone') || {}).value || '').trim();
    if (!shop) { toast('اكتب اسم المحل'); focusEl('set-shop'); return; }
    S.shop = shop;
    S.phone = phone;
    saveState();
    reset('home');
    toast('تمام، يلا نبدأ');
  },

  'pick-seller': function (el) {
    draft.seller = el.getAttribute('data-name') || '';
    $$('.chip[data-act="pick-seller"]').forEach(function (c) {
      c.className = 'chip' + (c.getAttribute('data-name') === draft.seller ? ' on' : '');
    });
  },

  'row-del': function (el) {
    rowDelete(parseInt(el.getAttribute('data-row'), 10) || 0);
  },

  'ac-pick': function (el) {
    pickCustomer(parseInt(el.getAttribute('data-i'), 10) || 0);
  },

  'edit-inv': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv) { toast('الفاتورة مش موجودة'); return; }
    draft = draftFrom(inv);
    nav('form');
  },

  'del-inv': function (el) {
    var id = el.getAttribute('data-id');
    var inv = findInvoice(id);
    if (!inv) return;
    if (!window.confirm('تمسح فاتورة رقم ' + inv.no + ' بتاعة ' + (inv.customer || '') + '؟')) return;
    S.invoices = S.invoices.filter(function (x) { return x.id !== id; });
    S.batch = Math.min(num(S.batch), S.invoices.length);
    saveState();
    toast('الفاتورة اتمسحت');
    back();
  },

  'share-inv': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv) return;
    shareImage(invoiceImage(inv), 'فاتورة-' + inv.no + '.png', inv.cphone,
      'فاتورة رقم ' + inv.no + ' — ' + money(grand(inv)) + (S.shop ? '\n' + S.shop : ''));
  },

  'dl-inv': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv) return;
    downloadDataUrl(invoiceImage(inv), 'فاتورة-' + inv.no + '.png');
    toast('نزلت الصورة');
  },

  'share-sum': function () {
    var invs = batchInvoices();
    if (!invs.length) { toast('مفيش فواتير في الملخص'); return; }
    shareImage(summaryImage(invs), 'ملخص-الفواتير.png', S.summaryPhone,
      'ملخص ' + invoicesWord(invs.length) + ' — ' + money(sumGrand(invs)));
  },

  'dl-sum': function () {
    var invs = batchInvoices();
    if (!invs.length) return;
    downloadDataUrl(summaryImage(invs), 'ملخص-الفواتير.png');
    toast('نزلت الصورة');
  },

  'reset-batch': function () {
    if (!num(S.batch)) { toast('الملخص فاضي أصلًا'); return; }
    if (!window.confirm('تبدأ ملخص جديد؟ العداد هيرجع من الأول والفواتير بتفضل محفوظة.')) return;
    S.batch = 0;
    saveState();
    toast('بدأنا ملخص جديد');
    if (route.name === 'summary' || route.name === 'print') back(); else render();
  },

  'pick-period': function (el) {
    ui.period = el.getAttribute('data-p') || 'day';
    render();
  },

  'week-prev': function () { ui.weekOffset -= 1; render(); },
  'week-next': function () { ui.weekOffset += 1; render(); },

  'reset-pts': function (el) {
    var key = el.getAttribute('data-key');
    var name = el.getAttribute('data-name') || 'العميل';
    if (!window.confirm('تصفّر نقط ' + name + '؟')) return;
    S.redeemed = S.redeemed || {};
    S.redeemed[key] = roundPts(earnedPoints(key));
    if (S.alerted) delete S.alerted[key];
    saveState();
    render();
    toast('نقط ' + name + ' اتصفّرت');
  },

  'save-cfg': function () {
    var shop = String((document.getElementById('cfg-shop') || {}).value || '').trim();
    var phone = String((document.getElementById('cfg-phone') || {}).value || '').trim();
    var sum = String((document.getElementById('cfg-sum') || {}).value || '').trim();
    var sellers = String((document.getElementById('cfg-sellers') || {}).value || '')
      .split(/[،,]/).map(function (s) { return s.trim(); }).filter(Boolean);
    S.shop = shop;
    S.phone = phone;
    S.summaryPhone = sum || DEFAULT_SUMMARY_PHONE;
    if (sellers.length) S.sellers = sellers;
    saveState();
    toast('الإعدادات اتحفظت');
    render();
  },

  'backup': function () {
    var payload = { app: 'fawatery', version: VERSION, exportedAt: new Date().toISOString(), data: S };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      'نسخة-فواتير-' + new Date().toISOString().slice(0, 10) + '.json');
    toast('نزلت النسخة الاحتياطية');
  },

  'restore': function () {
    var f = document.getElementById('restore-file');
    if (f) f.click();
  },

  'install': function () {
    if (window.__installPrompt) {
      window.__installPrompt.prompt();
      window.__installPrompt = null;
      var b = document.getElementById('btn-install');
      if (b) b.hidden = true;
    } else {
      toast('من قائمة المتصفح اختار "تثبيت التطبيق"');
    }
  },

  'wipe': function () {
    if (!window.confirm('هتمسح كل الفواتير والإعدادات من الجهاز. متأكد؟')) return;
    if (!window.confirm('آخر تأكيد: مسح كل البيانات نهائي.')) return;
    try { localStorage.removeItem(KEY); } catch (e) {}
    S = blankState();
    saveState();
    draft = null;
    reset('setup');
    toast('اتمسح كله');
  },

  'print-period': function () { nav('print', { kind: 'period', p: ui.period }); },
  'print-batch': function () { nav('print', { kind: 'batch' }); },
  'print-go': function () { window.print(); }
};

/* ---------------- الأحداث ---------------- */
function onDocClick(e) {
  var t = e.target;
  var el = t && t.closest ? t.closest('[data-act]') : null;
  if (!el) {
    if (!(t && t.closest && t.closest('#ac'))) hideAC();
    return;
  }
  var act = el.getAttribute('data-act');
  var fn = ACTIONS[act];
  if (!fn) return;
  e.preventDefault();
  fn(el, e);
}

function onFieldInput(el) {
  var f = el.getAttribute('data-f');
  if (!f) return;
  if (f === 'q') {
    ui.q = el.value;
    var box = document.getElementById('invlist');
    if (box) box.innerHTML = invoiceListHTML(ui.q);
    return;
  }
  if (!draft) return;
  if (f === 'customer') { draft.customer = el.value; renderAC(el.value); updatePts(); }
  else if (f === 'cphone') { draft.cphone = el.value; updatePts(); }
  else if (f === 'mfg') { draft.mfg = el.value; updateTotals(); updatePts(); }
}

function onDocInput(e) {
  var el = e.target;
  if (!el || !el.getAttribute) return;
  if (el.getAttribute('data-row') !== null && el.getAttribute('data-k')) { rowInput(el); return; }
  onFieldInput(el);
}

function onDocSubmit(e) {
  var f = e.target;
  if (f && f.id === 'inv-form') { e.preventDefault(); saveDraft(); }
}

function onDocKey(e) {
  if (e.key === 'Escape') { hideAC(); return; }
  if (e.key !== 'Enter') return;
  var panel = document.getElementById('ac');
  if (panel && !panel.hidden) {
    var items = $$('#ac .ac-item');
    if (items.length) { e.preventDefault(); pickCustomer(0); }
  }
}

function onDocChange(e) {
  var el = e.target;
  if (!el || el.id !== 'restore-file') return;
  var file = el.files && el.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var raw = JSON.parse(String(reader.result));
      var data = raw && raw.data ? raw.data : raw;
      var next = normalize(data);
      if (!next.invoices.length && !next.shop) { toast('الملف مفيهوش بيانات فواتير'); return; }
      S = next;
      saveState();
      reset('home');
      toast('اترجعت ' + invoicesWord(S.invoices.length));
    } catch (err) { toast('الملف مش صالح'); }
  };
  reader.readAsText(file);
  el.value = '';
}

/* ---------------- التشغيل ---------------- */
function boot() {
  if (booted) return;
  booted = true;
  S = loadState();

  if (!readLocal()) {
    idbGet('state').then(function (v) {
      if (!v) return;
      var next = normalize(v);
      if (!next.invoices.length && !next.shop) return;
      S = next;
      saveState();
      render();
      toast('رجّعنا فواتيرك من النسخة المحفوظة');
    }).catch(function () {});
  }

  document.addEventListener('click', onDocClick);
  document.addEventListener('input', onDocInput);
  document.addEventListener('submit', onDocSubmit);
  document.addEventListener('keydown', onDocKey);
  document.addEventListener('change', onDocChange);

  window.addEventListener('popstate', function () {
    if (stack.length) { route = stack.pop(); render(); }
  });

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    window.__installPrompt = e;
    var b = document.getElementById('btn-install');
    if (b) b.hidden = false;
  });

  route = { name: S.shop ? 'home' : 'setup', params: {} };
  stack = [];
  render();

  if ('serviceWorker' in navigator) {
    try {
      navigator.serviceWorker.register('sw.js?v=' + VERSION).then(function (reg) {
        if (reg && reg.update) reg.update();
      }).catch(function () {});
    } catch (e) {}
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
