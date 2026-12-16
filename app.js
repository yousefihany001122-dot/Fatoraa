/* فواتير المعرض — نسخة 2.8
   بناء من الأول: شاشة واحدة بس في الـ DOM في أي لحظة، ومكدس تنقّل حقيقي. */
'use strict';

var VERSION = '2.9';
var KEY = 'fawatery.v1';
var LOY_NEED = 5, LOY_PCT = 10, LOY_CAP = 500, AC_LIMIT = 6;
var CURRENCY = 'ج.م';
var DEFAULT_SELLERS = ['يوسف', 'أ. هاني', 'محمد'];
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
    shop: '', phone: '',
    sellers: DEFAULT_SELLERS.slice(), lastSeller: DEFAULT_SELLERS[0],
    invoices: [], seq: 0,
    filters: [], fqueue: [], ftombs: {},
    sync: { lastSync: 0, settingsTs: 0, settingsDirty: false }, queue: [], tombstones: {}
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
    disc: Math.max(0, num(v.disc)),
    ts: num(v.ts) || Date.now(),
    seller: String(v.seller || ''),
    pay: v.pay === 'credit' ? 'credit' : 'cash',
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
  if (Array.isArray(d.sellers) && d.sellers.length) {
    s.sellers = d.sellers.filter(function (x) { return typeof x === 'string' && x; });
    if (!s.sellers.length) s.sellers = DEFAULT_SELLERS.slice();
  }
  if (typeof d.lastSeller === 'string' && d.lastSeller) s.lastSeller = d.lastSeller;
  s.invoices = Array.isArray(d.invoices) ? d.invoices.map(normalizeInvoice) : [];
  s.seq = num(d.seq) || s.invoices.length;
  if (d.sync && typeof d.sync.lastSync === 'number') s.sync.lastSync = d.sync.lastSync;
  if (d.sync && typeof d.sync.settingsTs === 'number') s.sync.settingsTs = d.sync.settingsTs;
  if (d.sync && d.sync.settingsDirty) s.sync.settingsDirty = true;
  if (Array.isArray(d.queue)) s.queue = d.queue.filter(function (x) { return typeof x === 'string'; });
  if (d.tombstones && typeof d.tombstones === 'object') s.tombstones = d.tombstones;
  if (Array.isArray(d.filters)) s.filters = d.filters.map(normalizeFilter);
  if (Array.isArray(d.fqueue)) s.fqueue = d.fqueue.filter(function (x) { return typeof x === 'string'; });
  if (d.ftombs && typeof d.ftombs === 'object') s.ftombs = d.ftombs;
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
function discOf(inv) { return Math.max(0, num(inv && inv.disc)); }
function grossOf(inv) { return num(inv && inv.total) + mfgOf(inv); }
function grand(inv) { return Math.max(0, grossOf(inv) - discOf(inv)); }
function itemsTotal(inv) {
  return (inv.items || []).reduce(function (a, it) { return a + num(it.price) * num(it.qty); }, 0);
}
function custKey(inv) { return normPhone(inv && inv.cphone) || ('n:' + normName(inv && inv.customer)); }
/* ---------- الولاء: كل 5 فواتير مدفوعة = خصم 10% بحد أقصى 500 ---------- */

/* بيع نقدي/زبون عابر: مش عميل ومش بيدخل في حساب الخصم */
var WALKIN_NAME = 'نقدي';
function isWalkin(name) {
  var s = normName(name);
  return s === 'نقدي' || s === 'نقديه' || s === 'نقدا' || s === 'كاش' || s === 'cash' ||
    s === 'عميل نقدي' || s === 'عميل كاش' || s === 'عميل نقدى';
}
/* إجمالي البيع النقدي — بيتعرض في سطر واحد بس في شاشة العملاء */
function walkinStats() {
  var n = 0, total = 0;
  S.invoices.forEach(function (inv) {
    if (isWalkin(inv.customer)) { n++; total += grand(inv); }
  });
  return { count: n, total: total };
}
/* نفس العميل؟ بالرقم لو الاتنين عندهم رقم، وإلا بالاسم بالظبط */
function sameCustomer(inv, name, phone) {
  var p = normPhone(phone), ip = normPhone(inv && inv.cphone);
  if (p && ip) return p === ip;
  var n = normName(name), iname = normName(inv && inv.customer);
  return !!n && n === iname;
}
/* أي فاتورة مش آجل بتتحسب مدفوعة — حتى الفواتير القديمة اللي ملهاش علامة دفع */
function isPaid(inv) {
  var p = String((inv && inv.pay) || '');
  return p !== 'credit' && p !== 'آجل';
}

/* عداد العميل = الفواتير المدفوعة بعد آخر فاتورة اتاخد عليها خصم */
function paidCountFor(name, phone) {
  if (isWalkin(name)) return 0;
  if (!normName(name) && !normPhone(phone)) return 0;
  var last = 0;
  S.invoices.forEach(function (inv) {
    if (sameCustomer(inv, name, phone) && discOf(inv) > 0) last = Math.max(last, num(inv.ts));
  });
  return S.invoices.filter(function (inv) {
    return sameCustomer(inv, name, phone) && isPaid(inv) && num(inv.ts) > last && !isWalkin(inv.customer);
  }).length;
}
/* هل العميل ده مستحق خصم دلوقتي؟ (البيع النقدي مستثنى) */
function dueFor(name, phone) {
  return !isWalkin(name) && paidCountFor(name, phone) >= LOY_NEED;
}
function discFor(gross) { return Math.min(LOY_CAP, Math.round(num(gross) * LOY_PCT) / 100); }
function loyWords(n) {
  var left = LOY_NEED - num(n);
  if (left <= 0) return 'العميل ده كمل ' + LOY_NEED + ' فواتير — خصم 10% لحد 500 جنيه';
  if (left === 1) return 'فاضلك فاتورة واحدة وتاخد خصم 10%';
  if (left === 2) return 'فاضلك فاتورتين وتاخد خصم 10%';
  return 'فاضلك ' + left + ' فواتير وتاخد خصم 10%';
}

/* العملاء: آخر اسم ورقم لكل عميل من الفواتير (نفس منطق مطابقة الولاء) */
function customerIndex() {
  var groups = [];
  S.invoices.forEach(function (inv) {
    var name = String(inv.customer || '').trim();
    if (isWalkin(name)) return;
    var ts = num(inv.ts);
    var g = null;
    for (var i = 0; i < groups.length; i++) {
      if (sameCustomer(inv, groups[i].name, groups[i].phone)) { g = groups[i]; break; }
    }
    if (!g) {
      groups.push({ key: custKey(inv), name: name, phone: String(inv.cphone || ''), ts: ts, count: 1, total: grand(inv) });
      return;
    }
    g.count++;
    g.total += grand(inv);
    if (ts >= g.ts) { g.ts = ts; g.name = name; if (inv.cphone) g.phone = String(inv.cphone); }
    else if (!g.phone && inv.cphone) g.phone = String(inv.cphone);
  });
  groups.sort(function (a, b) { return b.ts - a.ts; });
  return groups;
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
  var tabs = (typeof TAB_VIEWS !== 'undefined' && TAB_VIEWS.indexOf(route.name) !== -1)
    ? tabbarHTML(route.name) : '';
  document.getElementById('app').innerHTML =
    '<div class="view' + (tabs ? ' has-tabs' : '') + '" data-view="' + esc(route.name) + '">' +
    html + tabs + '</div>';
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
    '<p class="hint">بياناتك بتتحفظ على جهازك. ولو عايز تتزامن على موبايل تاني، سجّل دخولك من الإعدادات.</p>';
};

/* ---------------- 2) الرئيسية ---------------- */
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

/* ---------------- 2) الرئيسية (الواجهة الداكنة) ---------------- */
var SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
var HICONS = {
  'new': SVG_OPEN +
    '<path d="M6.5 3.5h7L18 8v12.5H6.5z"/><path d="M13.2 3.5V8h4.6"/>' +
    '<path d="M9 11.5h6M9 14.5h3.5"/>' +
    '<circle cx="16.6" cy="16.6" r="4.4" fill="#0D1626"/>' +
    '<path d="M16.6 14.6v4M14.6 16.6h4"/></svg>',
  'old': SVG_OPEN +
    '<path d="M9 3.5h6.2L19 7.3V16H9z"/><path d="M15.2 3.5v3.8H19"/>' +
    '<path d="M6 6.5v13.5h8.5"/>' +
    '<circle cx="16.4" cy="16.4" r="3.7" fill="#0D1626"/>' +
    '<path d="M16.4 14.7v1.9l1.4.9"/></svg>',
  'stats': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4.5 20h15"/><path d="M8 20v-5.5M12 20v-10M16 20v-14"/></svg>',
  'week': SVG_OPEN +
    '<rect x="3.8" y="5.6" width="16.4" height="14.6" rx="3"/>' +
    '<path d="M8 3.4v3.6M16 3.4v3.6M3.8 10.2h16.4"/>' +
    '<path d="M8.2 13.6h1.6M13.2 13.6h1.6M8.2 16.6h1.6"/></svg>',
  'cust': SVG_OPEN +
    '<circle cx="9.4" cy="8.8" r="3.3"/>' +
    '<path d="M3.9 19.6c0-3 2.5-5.5 5.5-5.5s5.5 2.5 5.5 5.5"/>' +
    '<path d="M16.4 6.2a3.3 3.3 0 0 1 0 5.9"/>' +
    '<path d="M17.9 14.6c1.6.8 2.6 2.4 2.6 4.2"/></svg>',
  'set': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="3.1"/>' +
    '<path d="M19.1 14.6a1.6 1.6 0 0 0 .3 1.8l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.2a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a1.9 1.9 0 1 1 0-3.8h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a1.9 1.9 0 1 1 3.8 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a1.9 1.9 0 1 1 0 3.8h-.2a1.6 1.6 0 0 0-1.5 1z"/></svg>',
  'money': SVG_OPEN +
    '<rect x="3.2" y="6.6" width="17.6" height="10.8" rx="2.6"/>' +
    '<circle cx="12" cy="12" r="2.9"/>' +
    '<path d="M6.4 10.2v3.6M17.6 10.2v3.6"/></svg>',
  'doc': SVG_OPEN +
    '<path d="M6.5 3.5h7L18 8v12.5H6.5z"/><path d="M13.2 3.5V8h4.6"/>' +
    '<path d="M9 11.5h6M9 14.5h6M9 17.5h3.5"/></svg>',
  'home': SVG_OPEN +
    '<path d="M3.6 10.4 12 3.6l8.4 6.8v9.2a1.4 1.4 0 0 1-1.4 1.4H5a1.4 1.4 0 0 1-1.4-1.4z"/>' +
    '<path d="M9.6 20.6v-6.4h4.8v6.4"/></svg>',
  'more': '<svg viewBox="0 0 24 24" fill="currentColor">' +
    '<circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/></svg>'
};

/* الكروت الستة: الفعل، العنوان، تحت العنوان، الأيقونة، اللون */
var HCARDS = [
  ['nav-form', 'فاتورة جديدة', 'اعمل فاتورة وابعتاها', 'new', '#3B82F6', 'rgba(59,130,246,.22)'],
  ['nav-invoices', 'الفواتير القديمة', 'شوف الفواتير وعدّلها', 'old', '#A78BFA', 'rgba(167,139,250,.22)'],
  ['nav-week', 'الأسبوع', 'مبيعات الأسبوع', 'week', '#FBBF24', 'rgba(251,191,36,.20)'],
  ['nav-stats', 'الإحصائيات', 'أرقام وتقارير', 'stats', '#34D399', 'rgba(52,211,153,.20)'],
  ['nav-cust', 'العملاء', 'عملاءك وخصوماتهم', 'cust', '#38BDF8', 'rgba(56,189,248,.20)'],
  ['nav-settings', 'الإعدادات', 'بيانات المحل والنسخ الاحتياطي', 'set', '#C084FC', 'rgba(192,132,252,.20)']
];

var HTABS = [
  ['home', 'nav-home', 'الرئيسية', 'home'],
  ['invoices', 'nav-invoices', 'الفواتير', 'doc'],
  ['cust', 'nav-cust', 'العملاء', 'cust'],
  ['stats', 'nav-stats', 'التقارير', 'stats'],
  ['settings', 'nav-settings', 'المزيد', 'more']
];
var TAB_VIEWS = ['home', 'invoices', 'cust', 'stats', 'settings'];

var HCHEV = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6.5 9 12l5.5 5.5"/></svg>';

var HWAVE_TOP = '<svg class="home-wave top" viewBox="0 0 390 190" preserveAspectRatio="none" aria-hidden="true">' +
  '<path d="M0 0h390v96c-58 26-104 38-158 34-56-4-96-20-150-52C56 62 28 44 0 30z" fill="rgba(23,54,110,.55)"/>' +
  '<path d="M0 0h390v58c-52 22-96 30-146 26-52-4-88-18-138-46C70 22 34 10 0 2z" fill="rgba(29,78,216,.26)"/>' +
  '<path d="M0 0h390v58c-52 22-96 30-146 26-52-4-88-18-138-46C70 22 34 10 0 2" fill="none" stroke="rgba(96,165,250,.5)" stroke-width="1.6"/>' +
  '</svg>';

var HWAVE_BOT = '<svg class="home-wave bot" viewBox="0 0 390 150" preserveAspectRatio="none" aria-hidden="true">' +
  '<path d="M0 150h390V54c-52-18-98-22-150-10-52 12-92 34-140 52C70 112 34 128 0 138z" fill="rgba(23,54,110,.5)"/>' +
  '<path d="M0 150h390V92c-46-14-88-16-134-6-46 10-84 28-128 44C90 140 46 146 0 148z" fill="rgba(29,78,216,.22)"/>' +
  '<path d="M0 150h390V92c-46-14-88-16-134-6-46 10-84 28-128 44C90 140 46 146 0 148" fill="none" stroke="rgba(96,165,250,.4)" stroke-width="1.4"/>' +
  '</svg>';

var HMARK = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#FFFFFF" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M7 3.5h7L18.5 8v12.5h-11z"/><path d="M13.6 3.5V8h4.9"/>' +
  '<path d="M9.6 12h5.4M9.6 15h3.2"/>' +
  '<circle cx="17.2" cy="17.2" r="4.3" fill="#16308F"/>' +
  '<path d="M15.3 17.2l1.4 1.4 2.3-2.6"/></svg>';

var HBANNER_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4.5 20h15"/><path d="M8 20v-4.5M12 20v-8M16 20v-11.5"/></svg>';

function hstatHTML(act, icon, color, soft, value, unit, label) {
  return '<button type="button" class="hstat" data-act="' + act + '"' +
    ' style="--glow:' + color + ';--glow-soft:' + soft + '">' +
    '<span class="hstat-ic">' + HICONS[icon] + '</span>' +
    '<span class="hstat-val">' + esc(value) + (unit ? '<i>' + esc(unit) + '</i>' : '') + '</span>' +
    '<span class="hstat-lbl">' + esc(label) + '</span></button>';
}

function tabbarHTML(active) {
  var items = HTABS.map(function (t) {
    return '<button type="button" class="tab' + (t[0] === active ? ' on' : '') + '" data-act="' + t[1] + '">' +
      '<span class="tab-ic">' + HICONS[t[3]] + '</span><span class="tab-lb">' + esc(t[2]) + '</span></button>';
  }).join('');
  return '<nav class="tabs no-print" aria-label="التنقل">' + items + '</nav>';
}

VIEWS.home = function () {
  var custs = customerIndex();
  var dayInvs = periodInvoices('day');
  var monthInvs = periodInvoices('month');
  var dueN = custs.filter(function (c) { return paidCountFor(c.name, c.phone) >= LOY_NEED; }).length;

  var banner = dueN
    ? (dueN === 1
        ? 'عميل واحد مستحق خصم 10% — افتح فاتورة جديدة وهو هيتطبّق لوحده'
        : dueN + ' عملاء مستحقين خصم 10% — افتح فاتورة جديدة وهو هيتطبّق لوحده')
    : (monthInvs.length
        ? 'الشهر ده: ' + invoicesWord(monthInvs.length) + ' بإجمالي ' + money(sumGrand(monthInvs))
        : 'لسه مفيش فواتير الشهر ده — ابدأ بأول فاتورة');

  var stats = '<div class="hstats">' +
    hstatHTML('nav-cust', 'cust', '#A78BFA', 'rgba(167,139,250,.22)', fmt(custs.length), '', 'عدد العملاء') +
    hstatHTML('nav-stats', 'money', '#34D399', 'rgba(52,211,153,.20)', fmt(Math.round(sumGrand(dayInvs))), CURRENCY, 'مبيعات النهارده') +
    hstatHTML('nav-invoices', 'doc', '#FBBF24', 'rgba(251,191,36,.20)', fmt(monthInvs.length), '', 'فواتير الشهر') +
    '</div>';

  var cards = HCARDS.map(function (c) {
    return '<button type="button" class="hcard" data-act="' + c[0] + '"' +
      ' style="--glow:' + c[4] + ';--glow-soft:' + c[5] + '">' +
      '<span class="htop"><span class="hic">' + HICONS[c[3]] + '</span>' +
      '<span class="hchev">' + HCHEV + '</span></span>' +
      '<span class="hlab">' + esc(c[1]) + '</span>' +
      '<span class="hsub">' + esc(c[2]) + '</span></button>';
  }).join('');

  return '<div class="home">' + HWAVE_TOP +
    '<div class="hhead"><span class="hhead-mark">' + HMARK + '</span>' +
    '<h1 class="hhead-title">فواتير <span>المعرض</span></h1></div>' +
    stats +
    '<div class="hbanner"><span class="hbanner-ic">' + HBANNER_IC + '</span>' +
    '<span class="hbanner-tx">' + esc(banner) + '</span></div>' +
    (signedIn() ? '<div class="sync-pill" id="sync-pill"><span id="sync-line">' + esc(syncLineText()) + '</span></div>' : '') +
    '<div class="hgrid">' + cards + '</div>' +
    HWAVE_BOT + '</div>';
};

/* ---------------- 5) الفواتير القديمة ---------------- */
VIEWS.invoices = function () {
  return headHTML('الفواتير القديمة') +
    '<div class="field">' +
    '<input data-f="q" placeholder="ابحث باسم العميل أو الصنف" autocomplete="off" value="' + esc(ui.q) + '"></div>' +
    '<div id="invlist">' + invoiceListHTML(ui.q) + '</div>' +
    (S.invoices.length ? '<p class="hint">اضغط على أي فاتورة تفتحها وتعدلها أو تبعتها.</p>' : '');
};

/* ---------------- 3) الفاتورة (جديدة / تعديل) ---------------- */
function blankDraft() {
  return { id: null, no: 0, ts: 0, customer: '', cphone: '', seller: S.lastSeller || S.sellers[0] || '',
           pay: 'cash', mfg: '', disc: 0, discOn: false, walkin: false,
           items: [{ name: '', qty: '1', price: '' }] };
}

function draftFrom(inv) {
  return {
    id: inv.id, no: inv.no, ts: inv.ts, customer: inv.customer, cphone: inv.cphone,
    seller: inv.seller || S.lastSeller || '',
    pay: inv.pay === 'credit' ? 'credit' : 'cash',
    mfg: mfgOf(inv) ? String(mfgOf(inv)) : '',
    disc: discOf(inv), discOn: discOf(inv) > 0,
    walkin: isWalkin(inv.customer),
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
  html += '<div class="field"><div class="flabel"><label for="f-cust">اسم العميل</label>' +
    '<button type="button" class="chip sm' + (draft.walkin ? ' on' : '') + '" id="f-walkin" data-act="toggle-walkin">' +
    (draft.walkin ? 'عميل نقدي ✓' : 'عميل نقدي') + '</button></div>' +
    '<input id="f-cust" data-f="customer" value="' + esc(draft.walkin ? '' : draft.customer) + '"' +
    ' placeholder="' + (draft.walkin ? WALKIN_NAME : 'اسم العميل') + '" autocomplete="off">' +
    '<div class="ac" id="ac" hidden></div></div>';
  html += '<div class="field"><label for="f-phone">واتساب العميل</label>' +
    '<input id="f-phone" data-f="cphone" inputmode="tel" value="' + esc(draft.walkin ? '' : draft.cphone) + '"' +
    ' placeholder="' + (draft.walkin ? 'مش مطلوب في البيع النقدي' : '01xxxxxxxxx') + '" autocomplete="off"' +
    (draft.walkin ? ' disabled' : '') + '></div>';
  html += '<div class="loy" id="loy" hidden>' +
    '<div class="loy-top"><span id="loy-txt"></span></div>' +
    '<div class="loy-sub" id="loy-sub" hidden></div>' +
    '<button type="button" class="chip loy-chip" id="loy-btn" data-act="toggle-disc" hidden>طبّق الخصم</button></div>';
  html += '<div><div class="items-head"><b>الدفع</b></div>' +
    '<div class="chips">' +
    '<button type="button" class="chip' + (draft.pay !== 'credit' ? ' on' : '') + '" data-act="pick-pay" data-v="cash">نقدي</button>' +
    '<button type="button" class="chip' + (draft.pay === 'credit' ? ' on' : '') + '" data-act="pick-pay" data-v="credit">آجل</button>' +
    '</div></div>';
  html += '<div><div class="items-head"><b>مين الباع؟</b></div>' + sellerChipsHTML() + '</div>';
  html += '<div><div class="items-head"><b>الأصناف</b><span class="muted" style="font-size:11.5px">سطر جديد بييجي لوحده</span></div>' +
    itemRowsHTML() + '</div>';
  html += '<div class="field"><label for="f-mfg">مصنعية (اختياري)</label>' +
    '<input id="f-mfg" data-f="mfg" inputmode="decimal" value="' + esc(draft.mfg) + '" placeholder="سيبها فاضية لو مفيش"></div>';
  html += '<div class="totals">' +
    '<div class="trow"><span>إجمالي البضاعة</span><b id="t-sub">0 ' + CURRENCY + '</b></div>' +
    '<div class="trow" id="t-mfg-row" hidden><span>المصنعية</span><b id="t-mfg">0 ' + CURRENCY + '</b></div>' +
    '<div class="trow" id="t-disc-row" hidden><span>خصم</span><b id="t-disc">0 ' + CURRENCY + '</b></div>' +
    '<div class="tdiv"></div>' +
    '<div class="tgrand"><span>الإجمالي المطلوب</span><b id="t-grand">0 ' + CURRENCY + '</b></div></div>';
  html += '<button class="btn primary" type="submit" id="f-save">' + (editing ? 'حفظ التعديل' : 'اعمل الفاتورة') + '</button>';
  html += '</form>';
  html += '<p class="hint">السعر والكمية أرقام بس. الإجمالي بيتحسب لوحده.</p>';
  return html;
};

AFTER.form = function () {
  updateLoyalty();
  updateTotals();
};

/* ---------------- 4) معاينة الفاتورة ---------------- */
VIEWS.invoice = function (p) {
  var inv = findInvoice(p.id);
  if (!inv) return '<div class="card"><h2>الفاتورة مش موجودة</h2>' +
    '<button class="btn primary" data-act="back">رجوع</button></div>';
  return headHTML('الفاتورة جاهزة') +
    (discOf(inv) > 0 ? '<div class="discline">✓ اتعمل خصم ' + esc(money(discOf(inv))) + ' على الفاتورة دي</div>' : '') +
    '<div class="shot"><img id="inv-img" alt="الفاتورة"></div>' +
    '<div class="stack">' +
    '<button class="btn wa" data-act="share-inv" data-id="' + esc(inv.id) + '">ابعتها على واتساب</button>' +
    (inv.pay === 'credit' ? '<button class="btn ghost" data-act="mark-paid" data-id="' + esc(inv.id) + '">✓ علّم إنها اتدفعت</button>' : '') +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="edit-inv" data-id="' + esc(inv.id) + '">عدّل الفاتورة</button>' +
    '<button class="btn danger" data-act="del-inv" data-id="' + esc(inv.id) + '">امسح الفاتورة</button></div>' +
    '<div class="row2">' +
    '<button class="btn ghost" data-act="print-invoice" data-id="' + esc(inv.id) + '">🖨 طباعة / PDF</button>' +
    '<button class="btn ghost" data-act="dl-inv" data-id="' + esc(inv.id) + '">⬇ نزّل الصورة</button></div>' +
    '</div>' +
    '<p class="hint">واتساب هيفتح على شات العميل. الصورة اتنسخت، دوس في خانة الكتابة واختار "لصق" وبعدين إرسال.</p>';
};

AFTER.invoice = function (p) {
  var inv = findInvoice(p.id);
  var img = document.getElementById('inv-img');
  if (!inv || !img) return;
  sigFont().then(function () {
    var el = document.getElementById('inv-img');
    if (el) el.src = invoiceImage(inv);
  });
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

/* ---------------- 8) العملاء ---------------- */
VIEWS.cust = function () {
  var list = customerIndex().map(function (c) {
    c.paid = paidCountFor(c.name, c.phone);
    c.due = c.paid >= LOY_NEED;
    return c;
  }).sort(function (a, b) {
    return (b.due ? 1 : 0) - (a.due ? 1 : 0) || b.paid - a.paid || b.ts - a.ts;
  });

  var walk = walkinStats();
  var walkRow = walk.count
    ? '<div class="cust-row walkin"><div class="cust-top"><span class="cust-name">نقدي</span></div>' +
      '<div class="cust-meta">' + esc(invoicesWord(walk.count)) + ' · ' + esc(money(walk.total)) + '</div>' +
      '<div class="cust-loy walkin-loy">بيع نقدي — مش بيدخل في حساب الخصم</div></div>'
    : '';
  var html = headHTML('العملاء');
  if (!list.length && !walk.count) {
    return html + '<div class="empty">لسه مفيش عملاء. أول فاتورة بتضيف العميل هنا لوحده.</div>' +
      '<p class="hint">كل 5 فواتير مدفوعة للعميل بتديله خصم 10% على الفاتورة اللي بعدها، بحد أقصى 500 ج.م.</p>';
  }
  html += '<div class="cust">' + list.map(function (c) {
    return '<div class="cust-row">' +
      '<div class="cust-top"><span class="cust-name">' + esc(c.name || 'بدون اسم') +
      (c.due ? '<span class="badge">خصم جاهز</span>' : '') + '</span>' +
      '<span class="cust-cnt">' + esc(fmt(c.paid)) + ' من ' + LOY_NEED + '</span></div>' +
      '<div class="cust-meta">' + esc(c.phone || 'مفيش رقم') + ' · ' + esc(invoicesWord(c.count)) + ' · ' + esc(money(c.total)) + '</div>' +
      '<div class="cust-loy">' + esc(loyWords(c.paid)) + '</div>' +
      '</div>';
  }).join('') + walkRow + '</div>';
  html += '<p class="hint">كل 5 فواتير مدفوعة للعميل بتديله خصم 10% على الفاتورة اللي بعدها، بحد أقصى 500 ج.م. الفاتورة الآجلة مش بتتحسب غير لما تتعلّم مدفوعة. البيع النقدي مش بيدخل في الحساب.</p>';
  return html;
};

/* ---------------- 9) الإعدادات ---------------- */
VIEWS.settings = function () {
  var fdue = fltDueCount();
  return headHTML('المزيد') +
    '<button class="more-row" data-act="nav-filters">' +
    '<span class="more-ic">' + FLT_IC + '</span>' +
    '<span class="more-tx"><b>الفلاتر</b><small>عملاء الفلاتر والاستحقاقات</small></span>' +
    (fdue ? '<span class="more-badge">' + fdue + '</span>' : '') +
    '<span class="more-chev">‹</span></button>' +
    '<div class="card stack">' +
    '<div class="field"><label for="cfg-shop">اسم المحل</label><input id="cfg-shop" data-f="cfg-shop" value="' + esc(S.shop) + '"></div>' +
    '<div class="field"><label for="cfg-phone">رقم واتساب</label><input id="cfg-phone" data-f="cfg-phone" inputmode="tel" value="' + esc(S.phone) + '"></div>' +
    '<div class="field"><label for="cfg-sellers">أسماء الباعين (افصل بينهم بفاصلة)</label><input id="cfg-sellers" data-f="cfg-sellers" value="' + esc((S.sellers || []).join('، ')) + '"></div>' +
    '<button class="btn primary" data-act="save-cfg">حفظ</button></div>' +
    '<div class="card stack"><b style="font-size:14px">الحساب والمزامنة</b>' +
    (signedIn()
      ? '<p class="muted" style="margin:0">داخل بحساب <b dir="ltr" style="display:inline-block">' + esc(authEmail()) + '</b></p>' +
        '<p class="muted" style="margin:0" id="acct-state">' + esc(syncLineText()) + '</p>' +
        '<button class="btn ghost" data-act="sync-now">مزامنة الآن</button>' +
        '<button class="btn ghost" data-act="sign-out">تسجيل الخروج</button>'
      : '<p class="muted" style="margin:0">سجّل دخولك علشان فواتيرك وعملاءك يتزامنوا على أكتر من موبايل.</p>' +
        '<button class="btn primary" data-act="nav-login">تسجيل الدخول</button>') +
    '</div>' +
    '<div class="card stack"><b style="font-size:14px">تثبيت التطبيق</b>' +
    '<p class="muted" style="margin:0">لو مش مثبّت: من قائمة المتصفح (الثلاث نقط) اختار "تثبيت التطبيق" أو "إضافة للشاشة الرئيسية".</p>' +
    '<button class="btn ghost sm" data-act="install" id="btn-install" hidden>ثبّت التطبيق</button></div>' +
    '<div class="card stack"><b style="font-size:14px">نسخة احتياطية</b>' +
    '<p class="muted" style="margin:0">نزّل ملف فيه كل الفواتير، وترجعه في أي وقت.</p>' +
    '<button class="btn ghost" data-act="backup">نسخة احتياطية</button>' +
    '<button class="btn ghost" data-act="restore">استرجاع نسخة</button>' +
    '<input type="file" id="restore-file" accept="application/json,.json" hidden></div>' +
    '<div class="note">بياناتك محفوظة على الموبايل ده، ولو مسجّل دخول بتتزامن كمان على حسابك. خد نسخة احتياطية كل فترة.</div>' +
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
  if (kind === 'invoice') {
    var one = findInvoice(p.id);
    if (!one) return headHTML('طباعة الفاتورة', 'back', 'no-print') + '<div class="empty">الفاتورة مش موجودة.</div>';
    return headHTML('فاتورة رقم ' + one.no, 'back', 'no-print') +
      '<button class="btn primary no-print" data-act="print-go">🖨 اطبع / احفظ PDF</button>' +
      '<p class="hint no-print">من نافذة الطباعة اختار "حفظ كـ PDF" ومقاس A4.</p>' +
      '<div class="pr-inv"><img id="pr-inv-img" alt="فاتورة"></div>';
  }
  var invs, title, sub;
  invs = periodInvoices(p.p || ui.period).slice().sort(function (a, b) { return num(a.ts) - num(b.ts); });
  title = 'ملخص ' + ({ day: 'اليوم', week: 'الأسبوع', month: 'الشهر', year: 'السنة', all: 'كل الفترات' }[p.p || ui.period]);
  sub = invoicesWord(invs.length) + ' · ' + money(sumGrand(invs));
  return headHTML('ملخص للطباعة', 'back', 'no-print') +
    '<button class="btn primary no-print" data-act="print-go">🖨 اطبع / احفظ PDF</button>' +
    '<p class="hint no-print">من نافذة الطباعة اختار "حفظ كـ PDF".</p>' +
    '<div class="card paper">' +
    '<div class="pr-head"><b>' + esc(title) + '</b>' +
    (S.shop ? '<span>' + esc(S.shop) + '</span>' : '') +
    '<small>' + esc(sub) + '</small></div>' +
    (invs.length ? printRowsHTML(invs, true) : '<p class="muted" style="text-align:center">مفيش فواتير في الفترة دي.</p>') +
    '</div>';
};

AFTER.print = function (p) {
  if ((p.kind || 'period') !== 'invoice') return;
  var img = document.getElementById('pr-inv-img');
  var inv = findInvoice(p.id);
  if (!img || !inv) return;
  sigFont().then(function () {
    var el = document.getElementById('pr-inv-img');
    if (el) el.src = invoiceImage(inv);
  });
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
  if (o.base) ctx.textBaseline = o.base;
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
/* ---------- صورة الفاتورة (نموذج دفتر فواتير) ---------- */
var INV = { navy: '#0E2A55', navyD: '#0A1E3C', blue: '#2E6FB7', pale: '#E8F1FB',
            border: '#1B4C86', ink: '#0F172A', soft: '#5B6478', dash: '#9FB3CC' };

/* ---------- توقيع "yousef" بخط سكريبت حقيقي ----------
   Great Vibes — (c) The Great Vibes Project Authors, SIL Open Font License 1.1
   https://openfontlicense.org — مضمّن base64 جوه الملف (نسخة مقتصرة على الحروف
   اللاتينية الأساسية)، فبيرسم أوفلاين بدون أي طلب نت.
   احتياطي: خط cursive من النظام لو الخط ما اتحمّلش لأي سبب. */
var SIG_FONT = 'SigScript';
var SIG_TEXT = 'yousef';
var SIG_INK = '#16308F';
var SIG_FONT_B64 = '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';

var _sigFontP = null, _sigOK = false;
function sigFont() {
  if (_sigFontP) return _sigFontP;
  _sigFontP = new Promise(function (resolve) {
    try {
      if (typeof FontFace === 'undefined' || !document.fonts) { resolve(false); return; }
      var face = new FontFace(SIG_FONT, 'url(data:font/woff2;base64,' + SIG_FONT_B64 + ') format("woff2")');
      document.fonts.add(face);
      face.load().then(function () { _sigOK = true; resolve(true); },
                       function () { _sigOK = false; resolve(false); });
    } catch (e) { _sigOK = false; resolve(false); }
  });
  return _sigFontP;
}

/* جاهزية الخط بنعرفها من نتيجة التحميل نفسها —
   document.fonts.check بتقول true لأي عيلة مش معرّفة، فمش ينفع نعتمد عليها. */
function sigFontOn() { return _sigOK === true; }

/* يرسم "yousef" على خط الكتابة base، متمركز على cx،
   ومصغّر عشان يدخل في maxW عرض و maxAsc فوق الخط. */
function sigDraw(ctx, cx, base, maxW, maxAsc) {
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = SIG_INK;
  if (sigFontOn()) {
    ctx.font = '100px "' + SIG_FONT + '"';
    var m = ctx.measureText(SIG_TEXT);
    var w = m.width || 1;
    var asc = m.actualBoundingBoxAscent || 64;
    var k = Math.min(maxW / w, maxAsc / asc);
    ctx.font = (Math.round(1000 * k) / 10) + 'px "' + SIG_FONT + '"';
    ctx.fillText(SIG_TEXT, cx, base);
  } else {
    var fam = '"Segoe Script","Snell Roundhand","Brush Script MT","Lucida Handwriting",cursive';
    ctx.font = 'italic 600 100px ' + fam;
    var mf = ctx.measureText(SIG_TEXT);
    var kf = Math.min(maxW / (mf.width || 1), maxAsc / (mf.actualBoundingBoxAscent || 66));
    ctx.font = 'italic 600 ' + (Math.round(1000 * kf) / 10) + 'px ' + fam;
    ctx.fillText(SIG_TEXT, cx, base);
  }
  ctx.restore();
}

function dotted(ctx, x1, x2, y, color) {
  var a = Math.min(x1, x2), b = Math.max(x1, x2);
  if (b - a < 3) return;
  ctx.save();
  ctx.strokeStyle = color || INV.dash;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  ctx.beginPath(); ctx.moveTo(a, y); ctx.lineTo(b, y); ctx.stroke();
  ctx.restore();
}

function roundTop(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

/* يصغّر الخط لحد ما النص يدخل في المساحة (بحد أدنى) */
function sizeToFit(ctx, s, maxW, weight, size, min) {
  var sz = size;
  while (sz > min) {
    setFont(ctx, weight, sz);
    if (ctx.measureText(String(s || '')).width <= maxW) break;
    sz -= 0.5;
  }
  return sz;
}

/* شعار القطرة: دايرة بيضاء فيها قطرة وموجة */
function dropMark(ctx, cx, cy, r) {
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  var g = ctx.createLinearGradient(cx, cy - r * 0.62, cx, cy + r * 0.34);
  g.addColorStop(0, '#3E8FD8');
  g.addColorStop(1, INV.navy);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.62);
  ctx.bezierCurveTo(cx + r * 0.34, cy - r * 0.18, cx + r * 0.42, cy + r * 0.10, cx, cy + r * 0.24);
  ctx.bezierCurveTo(cx - r * 0.42, cy + r * 0.10, cx - r * 0.34, cy - r * 0.18, cx, cy - r * 0.62);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#2E6FB7';
  ctx.lineWidth = Math.max(1.4, r * 0.075);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.46, cy + r * 0.40);
  ctx.quadraticCurveTo(cx - r * 0.20, cy + r * 0.24, cx + r * 0.02, cy + r * 0.42);
  ctx.quadraticCurveTo(cx + r * 0.24, cy + r * 0.58, cx + r * 0.48, cy + r * 0.36);
  ctx.stroke();
  ctx.restore();
}

function invoiceImage(inv) {
  var W = 540, M = 16, L = M + 14, R = W - M - 14, CW = R - L;
  /* البيع النقدي بيتطبع "عميل نقدي" مهما كان الاسم المحفوظ */
  var custName = isWalkin(inv && inv.customer) ? 'عميل نقدي' : ((inv && inv.customer) || '');
  var items = (inv.items || []).map(function (it) {
    return { name: it.name, qty: num(it.qty), price: num(it.price), amount: num(it.price) * num(it.qty) };
  });
  var mfg = mfgOf(inv);
  var disc = Math.min(grossOf(inv), discOf(inv));
  var rows = items.slice();
  if (mfg > 0) rows.push({ name: 'مصنعية', qty: 1, price: mfg, amount: mfg });
  if (disc > 0) rows.push({ name: 'خصم', qty: '', price: '', amount: -disc, isDisc: true });
  var N = Math.max(13, rows.length + 3);
  var total = rows.reduce(function (a, r) { return a + r.amount; }, 0);

  var bandY = M, bandH = 116;
  var custY = bandY + bandH + 12, custH = 46;
  var tY = custY + custH + 12, headH = 46, rowH = 33, totH = 42;
  var tEnd = tY + headH + N * rowH + totH;
  var footY = tEnd + 12, footH = 108;
  var H = footY + footH + 18;

  var o = newCanvas(W, H, 2), ctx = o.ctx;
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H);

  /* ===== الهيدر ===== */
  var bg = ctx.createLinearGradient(M, bandY, W - M, bandY + bandH);
  bg.addColorStop(0, '#123163'); bg.addColorStop(1, INV.navyD);
  roundRect(ctx, M, bandY, W - M * 2, bandH, 16);
  ctx.fillStyle = bg; ctx.fill();

  ctx.save();
  roundRect(ctx, M, bandY, W - M * 2, bandH, 16);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = 1.5;
  for (var wi = 0; wi < 3; wi++) {
    ctx.beginPath();
    ctx.moveTo(W - 210 + wi * 14, bandY + bandH);
    ctx.bezierCurveTo(W - 170 + wi * 14, bandY + 40, W - 100, bandY + 60, W - 20, bandY + 20 + wi * 18);
    ctx.stroke();
  }
  ctx.restore();

  dropMark(ctx, W - M - 54, bandY + bandH / 2, 42);

  /* شريط العنوان */
  var pillW = 196, pillH = 54, pillX = W - M - 54 - 42 - 14 - pillW, pillY = bandY + 14;
  roundRect(ctx, pillX, pillY, pillW, pillH, 27);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  txt(ctx, 'فاتورة بيع', pillX + pillW / 2, pillY + pillH / 2 + 1, { weight: '800', size: 25, color: INV.navy, align: 'center' });

  /* التاريخ ورقم الفاتورة — الكتابة قاعدة على الخط المنقط */
  var infoRight = pillX - 16;
  var dateTxt = 'التاريخ: ' + shortDate(inv.ts) + ' ' + new Date(num(inv.ts)).getFullYear();
  var noTxt = 'رقم الفاتورة: ' + inv.no;
  [dateTxt, noTxt].forEach(function (line, i) {
    var by = bandY + 34 + i * 26;
    txt(ctx, line, infoRight, by, { weight: '700', size: 12, color: '#FFFFFF', base: 'alphabetic' });
    setFont(ctx, '700', 12);
    dotted(ctx, L, infoRight - ctx.measureText(line).width - 8, by, 'rgba(255,255,255,.55)');
  });

  /* نقداً / آجل */
  var isCash = inv.pay !== 'credit';
  var boxY2 = bandY + 84, s = 13;
  var cashBox = infoRight - 52 - 4;
  var creditBox = cashBox - 52 - 18 - 4;
  txt(ctx, 'نقداً', infoRight, boxY2 + 4, { weight: '700', size: 12, color: '#FFFFFF', base: 'alphabetic' });
  txt(ctx, 'آجل', cashBox - 18, boxY2 + 4, { weight: '700', size: 12, color: '#FFFFFF', base: 'alphabetic' });
  ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.4;
  [cashBox, creditBox].forEach(function (bx) { ctx.strokeRect(bx, boxY2 - s / 2 + 2, s, s); });
  function tick(bx) {
    ctx.save();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(bx + 2.6, boxY2 + 2.2);
    ctx.lineTo(bx + 5.4, boxY2 + 5.4);
    ctx.lineTo(bx + 10.6, boxY2 - 2);
    ctx.stroke();
    ctx.restore();
  }
  if (isCash) tick(cashBox); else tick(creditBox);

  /* ===== المطلوب من السيد/ه ===== */
  roundRect(ctx, M, custY, W - M * 2, custH, 12);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.strokeStyle = INV.border; ctx.lineWidth = 1.5; ctx.stroke();
  var custBase = custY + custH - 13;
  txt(ctx, 'المطلوب من السيد/ه :', R, custBase, { weight: '700', size: 13.5, color: INV.navy, base: 'alphabetic' });
  setFont(ctx, '700', 13.5);
  var wl = ctx.measureText('المطلوب من السيد/ه :').width;
  var nameAreaL = L + 6, nameAreaR = R - wl - 14;
  var nameSz = sizeToFit(ctx, custName, nameAreaR - nameAreaL, '800', 17, 12);
  setFont(ctx, '800', nameSz);
  var nameW = Math.min(nameAreaR - nameAreaL, ctx.measureText(custName).width);
  txt(ctx, custName, nameAreaR, custBase, { weight: '800', size: nameSz, color: INV.ink, align: 'right', maxWidth: nameAreaR - nameAreaL, base: 'alphabetic' });
  dotted(ctx, nameAreaL, nameAreaR - nameW - 8, custBase, INV.dash);

  /* ===== الجدول ===== */
  var cw = [CW * 0.46, CW * 0.13, CW * 0.19, CW * 0.22];
  var x1 = R - cw[0], x2 = x1 - cw[1], x3 = x2 - cw[2];

  ctx.fillStyle = INV.navy;
  roundTop(ctx, M, tY, W - M * 2, headH, 10);
  ctx.fill();
  var heads = [['التفاصيل', 'Description'], ['العدد', 'Qty'], ['سعر الوحدة', 'Unit Price'], ['القيمة الإجمالية', 'Total Amount']];
  var centers = [R - cw[0] / 2, x1 - cw[1] / 2, x2 - cw[2] / 2, x3 - cw[3] / 2];
  heads.forEach(function (h, i) {
    txt(ctx, h[0], centers[i], tY + headH / 2 - 8, { weight: '800', size: 12.5, color: '#FFFFFF', align: 'center' });
    txt(ctx, h[1], centers[i], tY + headH / 2 + 10, { weight: '600', size: 9, color: 'rgba(255,255,255,.72)', align: 'center', ltr: true });
  });

  /* صفوف: الخط المنقط هو خط الكتابة نفسه — النص قاعد على الخط */
  var bodyTop = tY + headH;
  ctx.fillStyle = INV.pale;
  ctx.fillRect(M, bodyTop, x3 - M, N * rowH);

  var rowY = [];
  for (var i = 0; i < N; i++) rowY.push(bodyTop + i * rowH + rowH - 6);

  for (var j = 0; j < N; j++) {
    var by2 = rowY[j];
    dotted(ctx, R - 8, x1 + 8, by2 + 0.5, INV.dash);
    dotted(ctx, x1 - 8, x2 + 8, by2 + 0.5, INV.dash);
    dotted(ctx, x2 - 8, x3 + 8, by2 + 0.5, INV.dash);
    dotted(ctx, x3 - 8, M + 22, by2 + 0.5, INV.dash);
  }
  for (var k = 0; k < N; k++) {
    var row = rows[k];
    if (!row) continue;
    var ry = rowY[k];
    var dSz = sizeToFit(ctx, row.name, cw[0] - 24, '700', 14, 10.5);
    txt(ctx, row.name, (x1 + R) / 2, ry, { weight: '700', size: dSz, color: INV.ink, align: 'center', maxWidth: cw[0] - 24, base: 'alphabetic' });
    txt(ctx, row.qty ? fmt(row.qty) : '', x1 - cw[1] / 2, ry, { weight: '600', size: 13.5, color: INV.ink, align: 'center', base: 'alphabetic' });
    txt(ctx, row.price ? fmt(row.price) : '', x2 - cw[2] / 2, ry, { weight: '600', size: 13.5, color: INV.ink, align: 'center', base: 'alphabetic' });
    var amtTxt = row.amount ? (row.amount < 0 ? '− ' + fmt(-row.amount) : fmt(row.amount)) : '';
    txt(ctx, amtTxt, x3 - cw[3] / 2, ry, { weight: '800', size: 14, color: row.isDisc ? '#B42318' : INV.navy, align: 'center', base: 'alphabetic' });
  }

  /* خطوط الأعمدة والإطار */
  ctx.strokeStyle = INV.border; ctx.lineWidth = 1.2;
  [x1, x2, x3].forEach(function (x) {
    ctx.beginPath(); ctx.moveTo(x, bodyTop); ctx.lineTo(x, tEnd); ctx.stroke();
  });

  /* صف الإجمالي */
  var ty2 = bodyTop + N * rowH;
  ctx.fillStyle = INV.navy;
  ctx.fillRect(x1, ty2, x3 - x1, totH);
  txt(ctx, 'الإجمالي', (x1 + x3) / 2, ty2 + totH / 2 - 7, { weight: '800', size: 13, color: '#FFFFFF', align: 'center' });
  txt(ctx, 'TOTAL', (x1 + x3) / 2, ty2 + totH / 2 + 10, { weight: '600', size: 9.5, color: 'rgba(255,255,255,.75)', align: 'center', ltr: true });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(M, ty2, x3 - M, totH);
  txt(ctx, money(total), (x3 + M) / 2, ty2 + totH / 2 + 1, { weight: '800', size: 19, color: INV.navy, align: 'center' });

  /* إطار الجدول */
  roundRect(ctx, M, tY, W - M * 2, tEnd - tY, 10);
  ctx.strokeStyle = INV.border; ctx.lineWidth = 1.8; ctx.stroke();

  /* ===== المستلم / التوقيع / المبيعات ===== */
  roundRect(ctx, M, footY, W - M * 2, footH, 12);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.strokeStyle = INV.border; ctx.lineWidth = 1.5; ctx.stroke();
  var third = (W - M * 2) / 3;
  var labBase = footY + 28, valBase = footY + 78;
  var cells = [
    { label: 'المستلم :', value: custName },
    { label: 'التوقيع :', sig: true },
    { label: 'المبيعات :', value: inv.seller || '' }
  ];
  cells.forEach(function (c, i) {
    var cRight = W - M - i * third - 10;
    var cLeft = W - M - (i + 1) * third + 10;
    var areaL = cLeft - 2, areaR = cRight + 2, areaW = areaR - areaL;
    txt(ctx, c.label, cRight, labBase, { weight: '700', size: 12.5, color: INV.navy, base: 'alphabetic' });
    if (c.sig) {
      sigDraw(ctx, (areaL + areaR) / 2, valBase, areaW - 22, 38);
    } else {
      var vSz = sizeToFit(ctx, c.value, areaW - 6, '800', 14.5, 9.5);
      setFont(ctx, '800', vSz);
      var vw = Math.min(areaW - 6, ctx.measureText(c.value).width);
      var vCX = (areaL + areaR) / 2;
      txt(ctx, c.value, vCX, valBase, { weight: '800', size: vSz, color: INV.ink, align: 'center', maxWidth: areaW - 6, base: 'alphabetic' });
      dotted(ctx, areaL + 2, vCX - vw / 2 - 8, valBase, INV.dash);
      dotted(ctx, vCX + vw / 2 + 8, areaR - 2, valBase, INV.dash);
    }
    if (i < 2) {
      ctx.strokeStyle = 'rgba(27,76,134,.35)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(W - M - (i + 1) * third, footY + 10); ctx.lineTo(W - M - (i + 1) * third, footY + footH - 10); ctx.stroke();
    }
  });

  return o.c.toDataURL('image/png');
}
/* ---------------- الحساب والمزامنة (نسخة 2.8) ----------------
   تسجيل دخول بإيميل وباسورد + مزامنة سحابية على مشروع Supabase بتاعه.
   التصميم: الشغل المحلي هو الأصل. المزامنة بتحصل في الخلفية ومبتوقفش الشاشة أبدًا. */

var SB_URL = 'https://jwckerbvymiybvdlylkx.supabase.co';
var SB_KEY = 'sb_publishable_EKlH1gmAr5JsK3w4pV1vOQ_xXyEV14c';
var AUTH_KEY = 'fawatery.auth';
var SB_TIMEOUT = 12000;

/* حالة المزامنة للعرض بس */
var syncState = { status: 'idle', busy: false, at: 0 };
/* idle | syncing | ok | offline | error | auth */

function readAuth() {
  try {
    var raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    var a = JSON.parse(raw);
    return (a && a.access_token) ? a : null;
  } catch (e) { return null; }
}
function saveAuth(a) { try { localStorage.setItem(AUTH_KEY, JSON.stringify(a)); } catch (e) {} }
function clearAuth() { try { localStorage.removeItem(AUTH_KEY); } catch (e) {} }
function signedIn() { return !!readAuth(); }
function authEmail() { var a = readAuth(); return a ? String(a.email || '') : ''; }

function netError() { var e = new Error('offline'); e.kind = 'offline'; return e; }
function authError() { var e = new Error('auth'); e.kind = 'auth'; return e; }

/* ---------- الشبكة ---------- */
function sbRequest(path, opts) {
  opts = opts || {};
  if (navigator.onLine === false) return Promise.reject(netError());
  var headers = { apikey: SB_KEY };
  if (opts.body) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
  if (opts.prefer) headers.Prefer = opts.prefer;
  var init = { method: opts.method || 'GET', headers: headers, cache: 'no-store' };
  if (opts.body) init.body = JSON.stringify(opts.body);
  var timer = null;
  if (typeof AbortController !== 'undefined') {
    var ctrl = new AbortController();
    init.signal = ctrl.signal;
    timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, SB_TIMEOUT);
  }
  return fetch(SB_URL + path, init).then(function (res) {
    if (timer) clearTimeout(timer);
    return res.text().then(function (txt) {
      var body = null;
      try { body = txt ? JSON.parse(txt) : null; } catch (e) { body = txt; }
      return { ok: res.ok, status: res.status, body: body };
    });
  }, function () {
    if (timer) clearTimeout(timer);
    throw netError();
  });
}

/* ---------- الدخول ---------- */
function authFromBody(b, fallbackEmail, fallbackRefresh) {
  return {
    access_token: String(b.access_token || ''),
    refresh_token: String(b.refresh_token || fallbackRefresh || ''),
    expires_at: Date.now() + (num(b.expires_in) || 3600) * 1000 - 5000,
    email: (b.user && b.user.email) || fallbackEmail || '',
    uid: (b.user && b.user.id) || ''
  };
}

function signIn(email, password) {
  return sbRequest('/auth/v1/token?grant_type=password', {
    method: 'POST', body: { email: email, password: password }
  }).then(function (r) {
    if (!r.ok) {
      var b = r.body || {};
      var e = new Error('signin');
      e.status = r.status;
      e.code = String(b.error_code || b.error || b.msg || '');
      if (r.status === 400 || r.status === 401) e.kind = 'creds';
      else if (r.status === 429) e.kind = 'throttle';
      else e.kind = 'other';
      throw e;
    }
    var a = authFromBody(r.body || {}, email);
    if (!a.access_token) { var x = new Error('signin'); x.kind = 'other'; throw x; }
    saveAuth(a);
    return a;
  });
}

function refreshSession() {
  var a = readAuth();
  if (!a || !a.refresh_token) return Promise.reject(authError());
  return sbRequest('/auth/v1/token?grant_type=refresh_token', {
    method: 'POST', body: { refresh_token: a.refresh_token }
  }).then(function (r) {
    if (!r.ok) { clearAuth(); throw authError(); }
    var next = authFromBody(r.body || {}, a.email, a.refresh_token);
    if (!next.access_token) { clearAuth(); throw authError(); }
    saveAuth(next);
    return next;
  });
}

function ensureToken() {
  var a = readAuth();
  if (!a || !a.access_token) return Promise.reject(authError());
  if (num(a.expires_at) - Date.now() > 60000) return Promise.resolve(a.access_token);
  return refreshSession().then(function (n) { return n.access_token; });
}

function apiFetch(path, opts) {
  opts = opts || {};
  return ensureToken().then(function (tok) {
    return sbRequest(path, { method: opts.method || 'GET', body: opts.body, prefer: opts.prefer, token: tok })
      .then(function (r) {
        if (r.status !== 401) return r;
        return refreshSession().then(function (n) {
          return sbRequest(path, { method: opts.method || 'GET', body: opts.body, prefer: opts.prefer, token: n.access_token });
        });
      });
  });
}

function forceSignOut() {
  clearAuth();
  syncState.status = 'auth';
  syncState.busy = false;
  paintSync();
}

/* ---------- الصفوف ---------- */
function isoOf(ms) { return new Date(num(ms) || Date.now()).toISOString(); }
function invRow(inv) {
  return { id: 'inv:' + inv.id, data: inv, deleted: false, updated_at: isoOf(inv.updated_at) };
}
function deadRow(id, ts) {
  return { id: 'inv:' + id, data: { id: id, deleted: true, updated_at: num(ts) }, deleted: true, updated_at: isoOf(ts) };
}
function filterRow(f) {
  return { id: 'flt:' + f.id, data: f, deleted: false, updated_at: isoOf(f.updated_at) };
}
function deadFilterRow(id, ts) {
  return { id: 'flt:' + id, data: { id: id, deleted: true, updated_at: num(ts) }, deleted: true, updated_at: isoOf(ts) };
}
function settingsRow() {
  return {
    id: 'settings:main', deleted: false, updated_at: isoOf(S.sync.settingsTs),
    data: {
      shop: S.shop, phone: S.phone, sellers: S.sellers, lastSeller: S.lastSeller,
      updated_at: num(S.sync.settingsTs) || 0
    }
  };
}

function sbUpsert(rows) {
  if (!rows.length) return Promise.resolve(0);
  var url = '/rest/v1/invoices?on_conflict=id';
  var prefer = 'resolution=merge-duplicates,return=minimal';
  return apiFetch(url, { method: 'POST', body: rows, prefer: prefer }).then(function (r) {
    if (r.ok) return rows.length;
    if (r.status === 400) {
      /* لو العمود updated_at نوعه مش نص، بنرفع من غيره والوقت يفضل جوه data */
      var bare = rows.map(function (row) {
        return { id: row.id, data: row.data, deleted: row.deleted };
      });
      return apiFetch(url, { method: 'POST', body: bare, prefer: prefer }).then(function (r2) {
        if (r2.ok) return rows.length;
        var e = new Error('upsert'); e.kind = 'error'; e.status = r2.status; throw e;
      });
    }
    var e = new Error('upsert'); e.kind = 'error'; e.status = r.status; throw e;
  });
}

function sbFetchAll() {
  var q = '/rest/v1/invoices?select=id,data,deleted,updated_at&limit=5000';
  return apiFetch(q).then(function (r) {
    if (r.ok) return Array.isArray(r.body) ? r.body : [];
    return apiFetch('/rest/v1/invoices?select=id,data,deleted&limit=5000').then(function (r2) {
      if (r2.ok) return Array.isArray(r2.body) ? r2.body : [];
      var e = new Error('fetch'); e.kind = 'error'; e.status = r2.status; throw e;
    });
  });
}

/* ---------- القائمة ---------- */
function queuePush(id, quiet) {
  if (!id) return;
  if (S.queue.indexOf(id) === -1) S.queue.push(id);
  if (!quiet) { saveState(); scheduleSync(1200); }
}

function flushQueue() {
  var ids = S.queue.slice();
  var rows = [];
  ids.forEach(function (id) {
    if (S.tombstones[id]) { rows.push(deadRow(id, S.tombstones[id])); return; }
    var inv = findInvoice(id);
    if (inv) rows.push(invRow(inv));
    else rows.push(deadRow(id, Date.now()));
  });
  var fids = (S.fqueue || []).slice();
  fids.forEach(function (id) {
    if (S.ftombs && S.ftombs[id]) { rows.push(deadFilterRow(id, S.ftombs[id])); return; }
    var f = findFilter(id);
    if (f) rows.push(filterRow(f));
    else rows.push(deadFilterRow(id, Date.now()));
  });
  if (S.sync.settingsDirty && S.shop) rows.push(settingsRow());
  if (!rows.length) { S.queue = []; return Promise.resolve(0); }
  return sbUpsert(rows).then(function (n) {
    S.queue = S.queue.filter(function (id) { return ids.indexOf(id) === -1; });
    S.fqueue = (S.fqueue || []).filter(function (id) { return fids.indexOf(id) === -1; });
    if (S.sync.settingsDirty && S.shop) S.sync.settingsDirty = false;
    saveState();
    return n;
  });
}

/* ---------- الدمج: الأحدث بيفوز ---------- */
function mergeRemote(rows) {
  var local = {};
  S.invoices.forEach(function (inv) { local[inv.id] = inv; });
  var remoteIds = {};
  var remoteF = {};
  var changed = false;
  var push = [];
  var fpush = [];

  rows.forEach(function (row) {
    if (!row || !row.id) return;
    var rid = String(row.id);
    var data = (row.data && typeof row.data === 'object') ? row.data : {};
    var rts = num(data.updated_at) || (row.updated_at ? Date.parse(row.updated_at) : 0) || 0;

    if (rid.indexOf('settings:') === 0) {
      if (rts > (num(S.sync.settingsTs) || 0)) {
        if (typeof data.shop === 'string') S.shop = data.shop;
        if (typeof data.phone === 'string') S.phone = data.phone;
        if (Array.isArray(data.sellers) && data.sellers.length) {
          var sl = data.sellers.filter(function (x) { return typeof x === 'string' && x; });
          if (sl.length) S.sellers = sl;
        }
        if (typeof data.lastSeller === 'string' && data.lastSeller) S.lastSeller = data.lastSeller;
        S.sync.settingsTs = rts;
        changed = true;
      } else if ((num(S.sync.settingsTs) || 0) > rts && S.shop) {
        S.sync.settingsDirty = true;
      }
      return;
    }

    /* صفوف الفلاتر بتتماشى بنفس قاعدة "الأحدث بيفوز" */
    if (rid.indexOf('flt:') === 0) {
      var fid = rid.slice(4);
      remoteF[fid] = true;
      var mineF = findFilter(fid);
      if (row.deleted === true || data.deleted === true) {
        if (!mineF || rts >= num(mineF.updated_at)) {
          if (mineF) { S.filters = S.filters.filter(function (x) { return x.id !== fid; }); changed = true; }
          S.ftombs[fid] = Math.max(num(S.ftombs[fid]) || 0, rts);
        } else { fpush.push(fid); }
        return;
      }
      var ftomb = num(S.ftombs[fid]) || 0;
      if (!mineF && ftomb && ftomb >= rts) { fpush.push(fid); return; }
      var incF = normalizeFilter(data);
      incF.id = fid;
      if (!mineF) {
        S.filters.push(incF);
        changed = true;
      } else if (rts > num(mineF.updated_at)) {
        S.filters[S.filters.indexOf(mineF)] = incF;
        changed = true;
      } else if (num(mineF.updated_at) > rts) {
        fpush.push(fid);
      }
      return;
    }

    var id = rid.indexOf('inv:') === 0 ? rid.slice(4) : rid;
    remoteIds[id] = true;
    var mine = local[id];

    if (row.deleted === true || data.deleted === true) {
      if (!mine || rts >= num(mine.updated_at)) {
        if (mine) {
          S.invoices = S.invoices.filter(function (x) { return x.id !== id; });
          delete local[id];
          changed = true;
        }
        S.tombstones[id] = Math.max(num(S.tombstones[id]) || 0, rts);
      } else {
        push.push(id);
      }
      return;
    }

    /* السحابة لسه فيها الصف، بس إحنا مسحناه بعد آخر تعديل: المسح بيفوز */
    var tomb = num(S.tombstones[id]) || 0;
    if (!mine && tomb && tomb >= rts) { push.push(id); return; }

    var inc = normalizeInvoice(data);
    inc.id = id;
    if (!mine) {
      S.invoices.push(inc);
      local[id] = inc;
      changed = true;
    } else if (rts > num(mine.updated_at)) {
      var idx = S.invoices.indexOf(mine);
      if (idx !== -1) S.invoices[idx] = inc;
      local[id] = inc;
      changed = true;
    } else if (num(mine.updated_at) > rts) {
      push.push(id);
    }
  });

  /* اللي على الموبايل ولسه مش على السحابة بيتزقّ لفوق */
  S.invoices.forEach(function (inv) { if (!remoteIds[inv.id]) push.push(inv.id); });
  Object.keys(S.tombstones).forEach(function (id) { if (!remoteIds[id]) push.push(id); });
  push.forEach(function (id) { queuePush(id, true); });
  S.filters.forEach(function (f) { if (!remoteF[f.id]) fpush.push(f.id); });
  Object.keys(S.ftombs || {}).forEach(function (id) { if (!remoteF[id]) fpush.push(id); });
  fpush.forEach(function (id) { if (S.fqueue.indexOf(id) === -1) S.fqueue.push(id); });

  if (changed) {
    S.seq = S.invoices.reduce(function (m, x) { return Math.max(m, num(x.no)); }, num(S.seq) || 0);
    saveState();
  }
  return changed;
}

/* ---------- المزامنة ---------- */
function syncNow() {
  if (!signedIn()) { syncState.status = 'idle'; paintSync(); return Promise.resolve('idle'); }
  if (syncState.busy) return Promise.resolve(syncState.status);
  if (navigator.onLine === false) { syncState.status = 'offline'; paintSync(); return Promise.resolve('offline'); }
  syncState.busy = true;
  syncState.status = 'syncing';
  paintSync();
  return sbFetchAll().then(function (rows) {
    mergeRemote(rows);
    return flushQueue();
  }).then(function () {
    S.sync.lastSync = Date.now();
    saveState();
    syncState.status = 'ok';
    syncState.at = Date.now();
    return 'ok';
  }).catch(function (err) {
    var kind = (err && err.kind) || 'error';
    if (kind === 'auth') { clearAuth(); syncState.status = 'auth'; }
    else if (kind === 'offline') syncState.status = 'offline';
    else syncState.status = 'error';
    return syncState.status;
  }).then(function (st) {
    syncState.busy = false;
    paintSync();
    if (st === 'ok' && (route.name === 'home' || route.name === 'settings' || route.name === 'invoices' || route.name === 'cust' || route.name === 'stats' || route.name === 'filters' || route.name === 'filter')) {
      render();
    }
    return st;
  });
}

var syncTimer = null;
function scheduleSync(ms) {
  if (!signedIn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(function () { syncNow(); }, ms || 1500);
}

function startSyncLoop() {
  if (!signedIn() || window.__syncLoop) return;
  window.__syncLoop = true;
  window.addEventListener('online', function () { syncState.status = 'idle'; paintSync(); syncNow(); });
  window.addEventListener('offline', function () { syncState.status = 'offline'; paintSync(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && signedIn() && Date.now() - (num(S.sync.lastSync) || 0) > 120000) syncNow();
  });
  setInterval(function () {
    if (!signedIn() || document.visibilityState !== 'visible') return;
    if (S.queue.length || Date.now() - (num(S.sync.lastSync) || 0) > 300000) syncNow();
  }, 60000);
}

/* ---------- نص الحالة ---------- */
function syncLineText() {
  if (!signedIn()) return '';
  var st = syncState.status;
  if (st === 'syncing') return 'بيزامن…';
  if (st === 'auth') return 'الحساب محتاج تسجيل دخول تاني';
  if (st === 'offline') return 'مفيش نت — هيتم المزامنة أول ما يرجع';
  if (st === 'error') return 'المزامنة واقفة دلوقتي — جرّب "مزامنة الآن"';
  if (S.queue.length) return 'فيه ' + invoicesWord(S.queue.length) + ' مستنية تترفع';
  if (!num(S.sync.lastSync)) return 'متزامن';
  return 'متزامن · آخر مزامنة ' + timeStr(S.sync.lastSync);
}

function paintSync() {
  var line = document.getElementById('sync-line');
  if (line) line.textContent = syncLineText();
  var acct = document.getElementById('acct-state');
  if (acct) acct.textContent = syncLineText() || 'مش متزامن';
  var pill = document.getElementById('sync-pill');
  if (pill) {
    pill.className = 'sync-pill ' + (syncState.status === 'ok' ? 'ok' : syncState.status === 'syncing' ? 'busy' :
      (syncState.status === 'offline' || syncState.status === 'error' || syncState.status === 'auth') ? 'bad' : '');
  }
}

/* ---------- شاشة الدخول ---------- */
VIEWS.login = function () {
  var a = readAuth();
  return '<div class="login">' +
    '<div class="lg-mark">ف</div>' +
    '<h1 class="lg-title">فواتير <span>المعرض</span></h1>' +
    '<p class="lg-sub">سجّل دخولك، وفواتيرك وعملاءك هيفضلوا معاك على أي موبايل.</p>' +
    '<div class="card stack lg-card">' +
    '<div class="field"><label for="lg-email">الإيميل</label>' +
    '<input id="lg-email" type="email" dir="ltr" inputmode="email" autocomplete="username" spellcheck="false" value="' + esc(a ? a.email : '') + '"></div>' +
    '<div class="field"><label for="lg-pass">الباسورد</label>' +
    '<input id="lg-pass" type="password" dir="ltr" autocomplete="current-password"></div>' +
    '<div class="lg-err" id="lg-err" role="alert" hidden></div>' +
    '<button class="btn primary" data-act="login-go" id="lg-go">تسجيل الدخول</button>' +
    '</div>' +
    '<button class="btn ghost lg-skip" data-act="login-skip">كمّل من غير حساب</button>' +
    '<p class="hint" style="text-align:center">من غير حساب كل حاجة بتتحفظ على الموبايل ده بس.</p>' +
    '</div>';
};

AFTER.login = function () {
  var em = document.getElementById('lg-email');
  if (em && !em.value) { try { em.focus(); } catch (e) {} }
};

function loginError(msg) {
  var box = document.getElementById('lg-err');
  if (box) { box.textContent = msg; box.hidden = false; }
}
function loginBusy(on) {
  var btn = document.getElementById('lg-go');
  if (!btn) return;
  btn.disabled = !!on;
  btn.textContent = on ? 'بيدخل…' : 'تسجيل الدخول';
}

var AUTH_ACTIONS = {};
AUTH_ACTIONS['login-go'] = function () {
  var email = String((document.getElementById('lg-email') || {}).value || '').trim();
  var pass = String((document.getElementById('lg-pass') || {}).value || '');
  var box = document.getElementById('lg-err');
  if (box) box.hidden = true;
  if (!email || email.indexOf('@') < 1 || email.indexOf('.') < 2) { loginError('اكتب إيميل صحيح'); return; }
  if (!pass) { loginError('اكتب الباسورد'); return; }
  if (navigator.onLine === false) { loginError('مفيش نت — اتأكد من الاتصال وحاول تاني'); return; }
  loginBusy(true);
  signIn(email, pass).then(function () {
    return syncNow();
  }).then(function () {
    loginBusy(false);
    startSyncLoop();
    var has = !!S.shop || S.invoices.length > 0;
    reset(has ? 'home' : 'setup', {});
    toast('دخلت — بياناتك بتتزامن دلوقتي');
  }).catch(function (err) {
    loginBusy(false);
    var kind = err && err.kind;
    if (kind === 'creds' && err && err.code === 'email_not_confirmed') loginError('الإيميل ده لسه مش متأكد — أكّده من لوحة Supabase الأول');
    else if (kind === 'creds') loginError('الإيميل أو الباسورد غلط');
    else if (kind === 'offline') loginError('مفيش نت — اتأكد من الاتصال وحاول تاني');
    else if (kind === 'throttle') loginError('محاولات كتير — استنى دقيقة وحاول تاني');
    else loginError('حصلت مشكلة في الدخول، حاول تاني');
  });
};

AUTH_ACTIONS['login-skip'] = function () {
  reset(S.shop ? 'home' : 'setup', {});
};

AUTH_ACTIONS['nav-login'] = function () { nav('login'); };

AUTH_ACTIONS['sync-now'] = function () {
  if (!signedIn()) { nav('login'); return; }
  toast('بيزامن…');
  syncNow().then(function (st) {
    if (st === 'ok') toast('تمت المزامنة');
    else if (st === 'offline') toast('مفيش نت دلوقتي');
    else if (st === 'auth') { toast('محتاج تدخل تاني'); nav('login'); }
    else toast('المزامنة ماحصلتش، جرّب تاني');
  });
};

AUTH_ACTIONS['sign-out'] = function () {
  if (!window.confirm('هتخرج من الحساب؟ الفواتير اللي على الموبايل هتفضل زي ما هي.')) return;
  clearAuth();
  syncState.status = 'idle';
  render();
  toast('خرجت من الحساب — بياناتك على الموبايل زي ما هي');
};
/* ---------------- قسم الفلاتر (نسخة 2.9) ----------------
   عميل الفلتر: اسم + واتساب + مجموعة مراحل. كل مرحلة ليها تاريخ تغيير بيكتبه هو،
   والتطبيق بيحسب الاستحقاق = تاريخ التغيير + مدة المرحلة. مفيش حاجة بتتحط النهاردة لوحدها. */
var FLT_STAGES = [
  { k: 1, name: 'الشمعة الأولى',  months: 1 },
  { k: 2, name: 'الشمعة التانية', months: 3 },
  { k: 3, name: 'الشمعة التالتة', months: 3 },
  { k: 4, name: 'الشمعة الرابعة', months: 6 },
  { k: 5, name: 'الشمعة الخامسة', months: 6 },
  { k: 6, name: 'الشمعة السادسة', months: 6 },
  { k: 7, name: 'شمعة الأملاح',   months: 12 }
];
var FLT_SETS = { 3: [1, 2, 3], 5: [1, 2, 3, 4, 5], 7: [1, 2, 3, 4, 5, 6, 7] };
var FLT_NEAR = 30;                 /* قد إيه الباقي يتحسب "قريب" */
var FLT_TABS = [['due', 'مستحق'], ['near', 'قريب'], ['all', 'الكل']];
var fdraft = null;                 /* العميل اللي بيتكتب دلوقتي */
var fltTab = 'due';

function fltStage(k) {
  var n = num(k);
  for (var i = 0; i < FLT_STAGES.length; i++) if (FLT_STAGES[i].k === n) return FLT_STAGES[i];
  return null;
}
function fltStageName(k) { var s = fltStage(k); return s ? s.name : ''; }
function fltUid() { return 'flt' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function fltDateStr(d) {
  var y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
  return y + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
}
function fltToday() { return fltDateStr(new Date()); }
function fltParse(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s));
  if (!m) return null;
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}
function fltAddMonths(d, n) {
  var y = d.getFullYear(), mo = d.getMonth() + n, day = d.getDate();
  var last = new Date(y, mo + 1, 0).getDate();
  return new Date(y, mo, Math.min(day, last));
}
function fltDateAr(d) { return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear(); }
function fltShortAr(d) {
  var s = d.getDate() + ' ' + MONTHS[d.getMonth()];
  if (d.getFullYear() !== new Date().getFullYear()) s += ' ' + d.getFullYear();
  return s;
}
function fltDayWord(n) {
  n = Math.abs(Math.round(num(n)));
  if (n === 0) return 'النهاردة';
  if (n === 1) return 'يوم';
  if (n === 2) return 'يومين';
  if (n >= 3 && n <= 10) return n + ' أيام';
  return n + ' يوم';
}
function fltMonthsWord(n) {
  if (n === 1) return 'كل شهر';
  if (n === 2) return 'كل شهرين';
  if (n === 12) return 'كل سنة';
  return 'كل ' + n + ' شهور';
}

function normalizeFilter(v) {
  v = v || {};
  var stages = {};
  FLT_STAGES.forEach(function (st) { stages[st.k] = { on: false, last: '' }; });
  var src = v.stages;
  function put(k, on, last) {
    var n = num(k);
    if (!stages[n]) return;
    stages[n].on = !!on;
    stages[n].last = fltParse(last) ? String(last) : '';
  }
  if (Array.isArray(src)) src.forEach(function (x) { put(x && x.k, x && x.on, x && x.last); });
  else if (src && typeof src === 'object') Object.keys(src).forEach(function (k) { put(k, src[k] && src[k].on, src[k] && src[k].last); });
  return {
    id: String(v.id || fltUid()),
    name: String(v.name || ''),
    phone: String(v.phone || ''),
    set: num(v.set) || 7,
    stages: stages,
    updated_at: num(v.updated_at) || Date.now()
  };
}

function findFilter(id) {
  for (var i = 0; i < S.filters.length; i++) if (S.filters[i].id === id) return S.filters[i];
  return null;
}
function fltOnKeys(f) {
  return FLT_STAGES.filter(function (st) {
    return f.stages[st.k] && f.stages[st.k].on && fltParse(f.stages[st.k].last);
  }).map(function (st) { return st.k; });
}
function fltDueOf(f, k) {
  var st = fltStage(k);
  var d = fltParse(f.stages[k] && f.stages[k].last);
  if (!st || !d) return null;
  return fltAddMonths(d, st.months);
}
/* المرحلة المستحقة أو الأقرب: أقل تاريخ استحقاق بين المراحل اللي عنده */
function fltNext(f) {
  var today = startOfDay(new Date());
  var best = null;
  fltOnKeys(f).forEach(function (k) {
    var due = fltDueOf(f, k);
    if (!due) return;
    if (!best || due < best.due) best = { k: k, due: due };
  });
  if (!best) return null;
  var days = Math.round((startOfDay(best.due) - today) / 86400000);
  best.days = days;
  best.over = days < 0 ? -days : 0;
  best.left = days > 0 ? days : 0;
  best.state = days <= 0 ? 'due' : (days <= FLT_NEAR ? 'near' : 'later');
  best.txt = days < 0 ? ('متأخر ' + fltDayWord(-days))
    : (days === 0 ? 'مستحق النهاردة' : ('باقي ' + fltDayWord(days)));
  return best;
}
function fltRows() {
  return S.filters.map(function (f) { return { f: f, nx: fltNext(f) }; });
}
function fltSorted() {
  var rank = { due: 0, near: 1, later: 2 };
  return fltRows().sort(function (a, b) {
    var ra = a.nx ? rank[a.nx.state] : 3, rb = b.nx ? rank[b.nx.state] : 3;
    if (ra !== rb) return ra - rb;
    if (a.nx && b.nx && a.nx.days !== b.nx.days) return a.nx.days - b.nx.days;
    return String(a.f.name).localeCompare(String(b.f.name), 'ar');
  });
}
function fltDueList() { return fltSorted().filter(function (x) { return x.nx && x.nx.state === 'due'; }); }
function fltNearList() { return fltSorted().filter(function (x) { return x.nx && x.nx.state === 'near'; }); }
function fltDueCount() { return fltDueList().length; }

/* ---------- رسالة واتساب ---------- */
function fltShopName() { return S.shop || 'الهداية للأدوات الصحية وفلاتر المياه'; }
function fltWaText(f, k) {
  var st = fltStage(k);
  var due = fltDueOf(f, k);
  if (!st || !due) return '';
  var days = Math.round((startOfDay(due) - startOfDay(new Date())) / 86400000);
  var tail = days < 0 ? ('فات عليها ' + fltDayWord(days))
    : (days === 0 ? 'يعني النهاردة' : ('باقي عليها ' + fltDayWord(days)));
  return 'أهلاً ' + (f.name || '') + '، معاك يوسف من ' + fltShopName() + '.\n' +
    'ميعاد تغيير ' + st.name + ' عندك ' + fltDateAr(due) + ' — ' + tail + '.\n' +
    'تحب نظبطه لك؟ ابعتلي وأنا أجهزه.';
}

/* ---------- شاشة الفلاتر (القائمة) ---------- */
var FLT_IC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.4 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.6A8.4 8.4 0 1 1 21 11.5z"/></svg>';

function fltRowHTML(x) {
  var f = x.f, nx = x.nx;
  var cls = nx ? nx.state : 'none';
  var line = nx ? (fltStageName(nx.k) + ' · ' + fltShortAr(nx.due) + ' · ' + nx.txt) : 'مفيش تواريخ لسه';
  return '<div class="flt-row ' + cls + '" data-act="open-flt" data-id="' + esc(f.id) + '">' +
    '<div class="flt-main"><b>' + esc(f.name || 'بدون اسم') + '</b>' +
    '<small class="st-' + cls + '">' + esc(line) + '</small></div>' +
    '<button type="button" class="flt-wa" data-act="flt-wa" data-id="' + esc(f.id) + '"' +
    (nx ? '' : ' disabled') + ' aria-label="واتساب">' + FLT_IC + '</button>' +
    '</div>';
}

VIEWS.filters = function () {
  var all = fltSorted();
  var due = all.filter(function (x) { return x.nx && x.nx.state === 'due'; });
  var near = all.filter(function (x) { return x.nx && x.nx.state === 'near'; });
  var list = fltTab === 'due' ? due : (fltTab === 'near' ? near : all);
  var tabs = FLT_TABS.map(function (t) {
    var n = t[0] === 'due' ? due.length : (t[0] === 'near' ? near.length : all.length);
    return '<button type="button" class="flt-tab' + (fltTab === t[0] ? ' on' : '') + '"' +
      ' data-act="flt-tab" data-t="' + t[0] + '">' + esc(t[1]) + ' <i>' + n + '</i></button>';
  }).join('');

  var body = list.length
    ? '<div class="flt-list">' + list.map(fltRowHTML).join('') + '</div>'
    : '<div class="empty">' + (fltTab === 'due' ? 'مفيش حد مستحق النهاردة.'
        : fltTab === 'near' ? 'مفيش حد قريب.'
        : 'لسه مفيش عملاء فلاتر. اضغط "عميل جديد" وابدأ.') + '</div>';

  return '<div class="head"><button class="icon-btn" data-act="back" aria-label="رجوع">→</button>' +
    '<b>الفلاتر</b>' +
    '<button class="icon-btn" data-act="nav-flt-add" aria-label="عميل جديد">+</button></div>' +
    '<div class="flt-tabs">' + tabs + '</div>' +
    (due.length ? '<button class="btn wa" data-act="flt-wa-all">' +
      'ابعت للكل — ' + due.length + ' مستحق</button>' : '') +
    body +
    '<p class="hint">كل عميل له مراحله وتواريخه. الاستحقاق بيتحسب لوحده من تاريخ آخر تغيير.</p>';
};

/* ---------- شاشة العميل ---------- */
function fltStageRowHTML(f, st, editable) {
  var rec = f.stages[st.k] || { on: false, last: '' };
  var due = fltDueOf(f, st.k);
  var days = due ? Math.round((startOfDay(due) - startOfDay(new Date())) / 86400000) : null;
  var state = days === null ? 'none' : (days <= 0 ? 'due' : (days <= FLT_NEAR ? 'near' : 'later'));
  var txt = days === null ? '' : (days < 0 ? ('متأخر ' + fltDayWord(-days))
    : (days === 0 ? 'مستحق النهاردة' : ('باقي ' + fltDayWord(days))));
  return '<div class="flt-st ' + state + '">' +
    '<div class="flt-st-top"><b>' + esc(st.name) + '</b>' +
    '<span class="flt-st-int">' + esc(fltMonthsWord(st.months)) + '</span>' +
    (txt ? '<span class="flt-chip ' + state + '">' + esc(txt) + '</span>' : '') + '</div>' +
    (editable
      ? '<div class="flt-st-in"><input class="flt-date" type="date" data-fdate="' + esc(f.id) + '" data-k="' + st.k + '"' +
        ' value="' + esc(rec.last) + '" aria-label="تاريخ ' + esc(st.name) + '">' +
        '<button type="button" class="btn ghost sm" data-act="flt-today" data-id="' + esc(f.id) + '" data-k="' + st.k + '">تم التغيير</button></div>'
      : '<div class="flt-st-in"><span class="muted">' + (rec.last ? esc(rec.last) : 'مفيش تاريخ') + '</span></div>') +
    (due ? '<div class="flt-st-due">الاستحقاق: ' + esc(fltDateAr(due)) + '</div>' : '') +
    '</div>';
}

VIEWS.filter = function (p) {
  var f = findFilter(p.id);
  if (!f) return headHTML('العميل') + '<div class="empty">العميل مش موجود.</div>';
  var nx = fltNext(f);
  var keys = fltOnKeys(f);
  var rows = keys.length
    ? keys.map(function (k) { return fltStageRowHTML(f, fltStage(k), true); }).join('')
    : '<div class="empty">العميل ده لسه من غير مراحل. اضغط "تعديل" واختار مراحله.</div>';

  return '<div class="head"><button class="icon-btn" data-act="back" aria-label="رجوع">→</button>' +
    '<b>' + esc(f.name || 'عميل') + '</b>' +
    '<button class="icon-btn" data-act="flt-wa" data-id="' + esc(f.id) + '" aria-label="واتساب"' + (nx ? '' : ' disabled') + '>' + FLT_IC + '</button></div>' +
    '<div class="card flt-head">' +
    '<div class="flt-nm">' + esc(f.name || 'بدون اسم') + '</div>' +
    '<div class="muted" dir="ltr">' + esc(f.phone || 'مفيش رقم') + '</div>' +
    (nx ? '<div class="flt-chip ' + nx.state + ' big">' + esc(fltStageName(nx.k)) + ' · ' + esc(nx.txt) + '</div>'
        : '<div class="flt-chip none big">مفيش تواريخ</div>') +
    '<button class="btn wa sm" data-act="flt-wa" data-id="' + esc(f.id) + '"' + (nx ? '' : ' disabled') + '>ابعت واتساب</button>' +
    '</div>' +
    '<div class="flt-st-list">' + rows + '</div>' +
    '<p class="hint">عدّل أي تاريخ بإيدك. "تم التغيير" بيحط النهاردة بس — مفيش حاجة بتتغير لوحدها.</p>' +
    '<div class="flt-acts">' +
    '<button class="btn ghost" data-act="nav-flt-add" data-id="' + esc(f.id) + '">تعديل بيانات العميل</button>' +
    '<button class="btn danger" data-act="flt-del" data-id="' + esc(f.id) + '">امسح العميل</button></div>';
};

/* ---------- إضافة / تعديل عميل ---------- */
function fltSetChipsHTML() {
  return '<div class="flt-seg">' + [3, 5, 7].map(function (n) {
    return '<button type="button" class="flt-seg-b' + (fdraft.set === n ? ' on' : '') + '"' +
      ' data-act="flt-set" data-n="' + n + '">' + n + ' مراحل</button>';
  }).join('') + '</div>';
}

function fltAddRowHTML(st) {
  var rec = fdraft.stages[st.k] || { on: false, last: '' };
  return '<div class="flt-arow' + (rec.on ? ' on' : '') + '" data-rowk="' + st.k + '">' +
    '<button type="button" class="flt-chk" data-act="flt-toggle" data-k="' + st.k + '"' +
    ' aria-label="' + esc(st.name) + '">' + (rec.on ? '✓' : '') + '</button>' +
    '<div class="flt-aname"><b>' + esc(st.name) + '</b><small>' + esc(fltMonthsWord(st.months)) + '</small></div>' +
    '<input class="flt-date" type="date" data-k="' + st.k + '" value="' + esc(rec.last) + '"' +
    (rec.on ? '' : ' disabled') + ' aria-label="تاريخ ' + esc(st.name) + '">' +
    '</div>';
}

function fltAddNextLine() {
  var today = startOfDay(new Date());
  var best = null;
  fltOnKeys(fdraft).forEach(function (k) {
    var due = fltDueOf(fdraft, k);
    if (due && (!best || due < best.due)) best = { k: k, due: due };
  });
  if (!best) return '<div class="flt-next muted">حدد المراحل وتواريخها، وهنا هيظهر أقرب استحقاق.</div>';
  var days = Math.round((startOfDay(best.due) - today) / 86400000);
  var tail = days < 0 ? ('متأخر ' + fltDayWord(-days)) : (days === 0 ? 'مستحق النهاردة' : ('باقي ' + fltDayWord(days)));
  return '<div class="flt-next">أقرب استحقاق: <b>' + esc(fltDateAr(best.due)) + '</b> — ' + esc(fltStageName(best.k)) +
    ' <span class="muted">(' + esc(tail) + ')</span></div>';
}

VIEWS['filter-add'] = function (p) {
  var edit = p && p.id ? findFilter(p.id) : null;
  fdraft = edit ? normalizeFilter(JSON.parse(JSON.stringify(edit)))
                : normalizeFilter({ set: 7, stages: { 1: { on: true }, 2: { on: true }, 3: { on: true }, 4: { on: true }, 5: { on: true }, 6: { on: true }, 7: { on: true } } });
  if (!edit) { [1, 2, 3, 4, 5, 6, 7].forEach(function (k) { fdraft.stages[k].on = true; }); }

  return '<div class="head"><button class="icon-btn" data-act="back" aria-label="رجوع">→</button>' +
    '<b>' + (edit ? 'تعديل عميل' : 'عميل جديد') + '</b><span style="width:40px"></span></div>' +
    '<div class="card stack">' +
    '<div class="field"><label for="flt-name">اسم العميل</label>' +
    '<input id="flt-name" value="' + esc(fdraft.name) + '"></div>' +
    '<div class="field"><label for="flt-phone">رقم الواتساب</label>' +
    '<input id="flt-phone" inputmode="tel" dir="ltr" placeholder="01xxxxxxxxx" value="' + esc(fdraft.phone) + '"></div>' +
    '</div>' +
    '<div class="card stack">' +
    '<b style="font-size:14px">المراحل اللي عند العميل</b>' +
    fltSetChipsHTML() +
    '<p class="muted" style="margin:0">اختار 3 أو 5 أو 7، وشيل أو رجّع أي مرحلة بنفسك.</p>' +
    '</div>' +
    '<div class="flt-ast" id="flt-ast">' + FLT_STAGES.map(fltAddRowHTML).join('') + '</div>' +
    '<div id="flt-next">' + fltAddNextLine() + '</div>' +
    '<button class="btn primary" data-act="flt-save"' + (edit ? ' data-id="' + esc(edit.id) + '"' : '') + '>احفظ العميل</button>' +
    '<p class="hint">التواريخ بتتكتب بإيدك، والميعاد الجاي بيتحسب من تاريخ آخر تغيير + مدة المرحلة.</p>';
};

AFTER['filter-add'] = function () {
  $$('#flt-ast .flt-date').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var k = num(inp.getAttribute('data-k'));
      if (!fdraft.stages[k]) return;
      fdraft.stages[k].last = fltParse(inp.value) ? inp.value : '';
      var box = document.getElementById('flt-next');
      if (box) box.innerHTML = fltAddNextLine();
    });
  });
};

AFTER.filter = function (p) {
  $$('.flt-date[data-fdate]').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var f = findFilter(inp.getAttribute('data-fdate'));
      if (!f) return;
      var k = num(inp.getAttribute('data-k'));
      if (!f.stages[k]) return;
      f.stages[k].last = fltParse(inp.value) ? inp.value : '';
      f.updated_at = Date.now();
      saveState();
      fltQueue(f.id);
      render();
    });
  });
};

/* ---------- ابعت للكل ---------- */
VIEWS['flt-bulk'] = function () {
  var due = fltDueList();
  if (!due.length) return headHTML('ابعت للكل') + '<div class="empty">مفيش حد مستحق دلوقتي.</div>';
  return '<div class="head"><button class="icon-btn" data-act="back" aria-label="رجوع">→</button>' +
    '<b>ابعت للكل</b><span style="width:40px"></span></div>' +
    '<div class="card stack"><b style="font-size:14px">' + due.length + ' عميل مستحق</b>' +
    '<p class="muted" style="margin:0">كل واحد برسالة لوحده على رقمه. اضغط "افتح كلهم" وواتساب هيفتح واحد ورا التاني.</p>' +
    '<button class="btn wa" data-act="flt-wa-bulk-go">افتح كلهم على واتساب</button></div>' +
    '<div class="flt-list">' + due.map(function (x) {
      return '<div class="flt-row due">' +
        '<div class="flt-main"><b>' + esc(x.f.name || 'بدون اسم') + '</b>' +
        '<small class="st-due">' + esc(fltStageName(x.nx.k) + ' · ' + fltShortAr(x.nx.due) + ' · ' + x.nx.txt) + '</small></div>' +
        '<button type="button" class="flt-wa" data-act="flt-wa" data-id="' + esc(x.f.id) + '" aria-label="واتساب">' + FLT_IC + '</button>' +
        '</div>';
    }).join('') + '</div>';
};

/* ---------- الأفعال ---------- */
function fltCapture() {
  if (!fdraft) return;
  var n = document.getElementById('flt-name');
  var ph = document.getElementById('flt-phone');
  if (n) fdraft.name = String(n.value || '');
  if (ph) fdraft.phone = String(ph.value || '');
}

function fltQueue(id) {
  if (!id) return;
  if (!Array.isArray(S.fqueue)) S.fqueue = [];
  if (S.fqueue.indexOf(id) === -1) S.fqueue.push(id);
  saveState();
  scheduleSync(1200);
}

function fltPaintRow(k) {
  var row = document.querySelector('.flt-arow[data-rowk="' + k + '"]');
  if (!row) return;
  var rec = fdraft.stages[k] || {};
  row.className = 'flt-arow' + (rec.on ? ' on' : '');
  var chk = row.querySelector('.flt-chk');
  if (chk) chk.textContent = rec.on ? '✓' : '';
  var inp = row.querySelector('.flt-date');
  if (inp) { inp.disabled = !rec.on; if (!rec.on) inp.value = ''; }
}

function fltSaveCustomer(editId) {
  fltCapture();
  var name = String(fdraft.name || '').trim();
  if (!name) { toast('اكتب اسم العميل'); focusEl('flt-name'); return; }
  var keys = fltOnKeys(fdraft);
  if (!keys.length) { toast('اختار مرحلة واحدة على الأقل وحط تاريخها'); return; }
  var f = editId ? findFilter(editId) : null;
  var rec = normalizeFilter(fdraft);
  rec.id = editId || rec.id;
  rec.name = name;
  rec.phone = String(fdraft.phone || '').trim();
  rec.updated_at = Date.now();
  if (f) {
    var idx = S.filters.indexOf(f);
    if (idx !== -1) S.filters[idx] = rec;
  } else {
    S.filters.push(rec);
  }
  saveState();
  fltQueue(rec.id);
  fdraft = null;
  swap('filter', { id: rec.id });
  toast(f ? 'اتحفظ' : 'العميل اتضاف');
}

var FILTER_ACTIONS = {
  'nav-filters': function () { nav('filters'); },
  'nav-flt-add': function (el) {
    var id = el && el.getAttribute ? el.getAttribute('data-id') : '';
    nav('filter-add', id ? { id: id } : {});
  },
  'open-flt': function (el) { nav('filter', { id: el.getAttribute('data-id') }); },
  'flt-tab': function (el) { fltTab = el.getAttribute('data-t') || 'due'; render(); },
  'flt-set': function (el) {
    fltCapture();
    var n = num(el.getAttribute('data-n')) || 7;
    var on = FLT_SETS[n] || FLT_SETS[7];
    fdraft.set = n;
    FLT_STAGES.forEach(function (st) { fdraft.stages[st.k].on = on.indexOf(st.k) !== -1; });
    $$('.flt-seg-b').forEach(function (b) {
      b.className = 'flt-seg-b' + (num(b.getAttribute('data-n')) === n ? ' on' : '');
    });
    FLT_STAGES.forEach(function (st) { fltPaintRow(st.k); });
    var box = document.getElementById('flt-next');
    if (box) box.innerHTML = fltAddNextLine();
  },
  'flt-toggle': function (el) {
    fltCapture();
    var k = num(el.getAttribute('data-k'));
    if (!fdraft.stages[k]) return;
    fdraft.stages[k].on = !fdraft.stages[k].on;
    fltPaintRow(k);
    var box = document.getElementById('flt-next');
    if (box) box.innerHTML = fltAddNextLine();
  },
  'flt-today': function (el) {
    var f = findFilter(el.getAttribute('data-id'));
    if (!f) return;
    var k = num(el.getAttribute('data-k'));
    if (!f.stages[k]) return;
    f.stages[k].last = fltToday();
    f.updated_at = Date.now();
    saveState();
    fltQueue(f.id);
    render();
    toast('اتحط النهاردة');
  },
  'flt-save': function (el) {
    var id = el && el.getAttribute ? el.getAttribute('data-id') : '';
    fltSaveCustomer(id || '');
  },
  'flt-del': function (el) {
    var f = findFilter(el.getAttribute('data-id'));
    if (!f) return;
    if (!window.confirm('تمسح ' + (f.name || 'العميل') + ' من الفلاتر؟')) return;
    S.filters = S.filters.filter(function (x) { return x.id !== f.id; });
    S.ftombs[f.id] = Date.now();
    if (S.fqueue) S.fqueue = S.fqueue.filter(function (x) { return x !== f.id; });
    saveState();
    scheduleSync(1200);
    back();
    toast('العميل اتمسح');
  },
  'flt-wa': function (el) {
    var f = findFilter(el.getAttribute('data-id'));
    if (!f) return;
    var nx = fltNext(f);
    if (!nx) { toast('مفيش تاريخ للمرحلة'); return; }
    if (!waNumber(f.phone)) { toast('مفيش رقم واتساب للعميل'); return; }
    openWa(f.phone, fltWaText(f, nx.k));
  },
  'flt-wa-all': function () { nav('flt-bulk'); },
  'flt-wa-bulk-go': function () {
    var due = fltDueList();
    if (!due.length) return;
    toast('بنفتح واتساب… ابعت الرسالة وارجع');
    var i = 0;
    function step() {
      if (i >= due.length) return;
      var x = due[i++];
      openWa(x.f.phone, fltWaText(x.f, x.nx.k));
      if (i < due.length) setTimeout(step, 900);
    }
    step();
  }
};
/* ---------------- الأفعال ---------------- */
function setVal(id, v) { var el = document.getElementById(id); if (el) el.value = v; }
function focusEl(id) { var el = document.getElementById(id); if (el) { try { el.focus(); } catch (e) {} } }

/* ---------- الفورم ---------- */
function draftSub() {
  var sub = 0;
  (draft.items || []).forEach(function (it) { sub += toNum(it.price) * (toNum(it.qty) || 1); });
  return sub;
}
function draftGross() { return draftSub() + Math.max(0, toNum(draft.mfg)); }

function updateTotals() {
  var sub = draftSub();
  var mfg = Math.max(0, toNum(draft.mfg));
  var disc = Math.max(0, Math.min(sub + mfg, num(draft.disc)));
  var g = Math.max(0, sub + mfg - disc);
  var a = document.getElementById('t-sub');
  if (a) a.textContent = money(sub);
  var row = document.getElementById('t-mfg-row');
  if (row) row.hidden = !(mfg > 0);
  var b = document.getElementById('t-mfg');
  if (b) b.textContent = money(mfg);
  var drow = document.getElementById('t-disc-row');
  if (drow) drow.hidden = !(disc > 0);
  var dd = document.getElementById('t-disc');
  if (dd) dd.textContent = '− ' + money(disc);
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
  updateLoyalty();
  updateTotals();
}

function rowDelete(i) {
  if (draft.items.length <= 1) { draft.items = [{ name: '', qty: '1', price: '' }]; }
  else { draft.items.splice(i, 1); }
  renumberRows();
  updateLoyalty();
  updateTotals();
}

/* شريط الولاء في الفورم: بيان الخصم + مفتاح التطبيق، أو تقدّم العميل بالكلام */
function draftKey() {
  if (!draft) return '';
  var phone = normPhone(draft.cphone);
  if (phone) return phone;
  var name = normName(draft.customer);
  return name ? ('n:' + name) : '';
}

function updateLoyalty() {
  var box = document.getElementById('loy');
  if (!box || !draft) return;
  var key = draftKey();
  if (!key || draft.walkin) {
    draft.disc = 0; draft.discOn = false;
    box.hidden = true;
    return;
  }
  if (isWalkin(draft.customer)) {
    draft.disc = 0; draft.discOn = false; draft.discTouched = false; draft.discKey = '';
    box.hidden = true;
    return;
  }
  if (draft.discKey !== key) { draft.discKey = key; draft.discTouched = false; }
  var n = paidCountFor(draft.customer, draft.cphone);
  var due = (n >= LOY_NEED) || !!(draft.id && num(draft.disc) > 0);
  box.hidden = false;
  if (!due) { draft.discOn = false; draft.discTouched = false; }
  else if (!draft.discTouched) draft.discOn = true;   /* بيتطبّق لوحده أول ما يختار عميل مستحق */
  draft.disc = draft.discOn ? discFor(draftGross()) : 0;
  var t = document.getElementById('loy-txt');
  var sub = document.getElementById('loy-sub');
  var btn = document.getElementById('loy-btn');
  if (t) t.textContent = due
    ? 'العميل ده كمل ' + LOY_NEED + ' فواتير — خصم 10% لحد 500 جنيه'
    : loyWords(n);
  if (sub) {
    sub.hidden = !(due && draft.disc > 0);
    sub.textContent = (due && draft.disc > 0) ? 'الخصم المطبّق ' + money(draft.disc) : '';
  }
  if (btn) {
    btn.hidden = !due;
    btn.textContent = draft.discOn ? 'الخصم مطبّق ✓' : 'طبّق الخصم';
    btn.className = 'chip loy-chip' + (draft.discOn ? ' on' : '');
  }
  box.className = 'loy' + (due ? ' due' : '');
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
  updateLoyalty();
  updateTotals();
  focusEl('f-cust');
}

function saveDraft() {
  var walkin = !!draft.walkin;
  var cust = walkin ? WALKIN_NAME : String(draft.customer || '').trim();
  var phone = walkin ? '' : String(draft.cphone || '').trim();
  if (!walkin && !cust) { toast('اكتب اسم العميل'); focusEl('f-cust'); return; }
  if (!walkin && digits(phone).length < 8) { toast('اكتب رقم واتساب صحيح'); focusEl('f-phone'); return; }

  var items = draft.items.map(function (it) {
    return { name: String(it.name || '').trim(), price: toNum(it.price), qty: toNum(it.qty) || 1 };
  }).filter(function (it) { return it.name || it.price > 0; });
  if (!items.length) { toast('زوّد صنف واحد على الأقل'); return; }
  items.forEach(function (it) { if (!it.name) it.name = 'صنف'; });

  var total = items.reduce(function (a, it) { return a + it.price * it.qty; }, 0);
  var mfg = Math.max(0, toNum(draft.mfg));
  var now = Date.now();
  var inv = draft.id ? findInvoice(draft.id) : null;

  /* الخصم: بيتحسب من البضاعة + المصنعية، 10% بحد أقصى 500 — والبيع النقدي مستثنى */
  var gross = total + mfg;
  var disc = 0;
  if (draft.discOn && !walkin && !isWalkin(cust)) {
    if (dueFor(cust, phone) || (draft.id && num(draft.disc) > 0)) disc = discFor(gross);
  }
  disc = Math.max(0, Math.min(gross, disc));

  if (inv) {
    inv.customer = cust; inv.cphone = phone; inv.items = items;
    inv.total = total; inv.mfg = mfg; inv.disc = disc; inv.seller = draft.seller || '';
    inv.pay = draft.pay || 'cash'; inv.updated_at = now;
  } else {
    var maxNo = S.invoices.reduce(function (m, x) { return Math.max(m, num(x.no)); }, 0);
    inv = {
      id: uid(), no: Math.max(999, maxNo) + 1, customer: cust, cphone: phone, items: items,
      total: total, mfg: mfg, disc: disc, ts: now, seller: draft.seller || '', pay: draft.pay || 'cash',
      shop: S.shop, sphone: S.phone, updated_at: now
    };
    S.invoices.push(inv);
    S.seq = inv.no;
  }
  if (draft.seller) S.lastSeller = draft.seller;
  saveState();
  queuePush(inv.id);

  toast(disc > 0 ? 'الفاتورة اتحفظت — خصم ' + money(disc) : 'الفاتورة اتحفظت');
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
  'nav-invoices': function () { ui.q = ''; nav('invoices'); },
  'nav-week': function () { ui.weekOffset = 0; nav('week'); },
  'nav-stats': function () { nav('stats'); },
  'nav-cust': function () { nav('cust'); },
  'nav-settings': function () { nav('settings'); },
  'open-inv': function (el) { nav('invoice', { id: el.getAttribute('data-id') }); },

  'setup-save': function () {
    var shop = String((document.getElementById('set-shop') || {}).value || '').trim();
    var phone = String((document.getElementById('set-phone') || {}).value || '').trim();
    if (!shop) { toast('اكتب اسم المحل'); focusEl('set-shop'); return; }
    S.shop = shop;
    S.phone = phone;
    S.sync.settingsTs = Date.now();
    S.sync.settingsDirty = true;
    saveState();
    scheduleSync(1500);
    reset('home');
    toast('تمام، يلا نبدأ');
  },

  'pick-pay': function (el) {
    draft.pay = el.getAttribute('data-v') === 'credit' ? 'credit' : 'cash';
    $$('.chip[data-act="pick-pay"]').forEach(function (c) {
      c.className = 'chip' + ((c.getAttribute('data-v') === 'credit' ? 'credit' : 'cash') === draft.pay ? ' on' : '');
    });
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
    S.tombstones[id] = Date.now();
    saveState();
    queuePush(id);
    toast('الفاتورة اتمسحت');
    back();
  },

  'share-inv': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv) return;
    sigFont().then(function () {
      shareImage(invoiceImage(inv), 'فاتورة-' + inv.no + '.png', inv.cphone,
        'فاتورة رقم ' + inv.no + ' — ' + money(grand(inv)) + (S.shop ? '\n' + S.shop : ''));
    });
  },

  'dl-inv': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv) return;
    sigFont().then(function () {
      downloadDataUrl(invoiceImage(inv), 'فاتورة-' + inv.no + '.png');
      toast('نزلت الصورة');
    });
  },

  'pick-period': function (el) {
    ui.period = el.getAttribute('data-p') || 'day';
    render();
  },

  'week-prev': function () { ui.weekOffset -= 1; render(); },
  'week-next': function () { ui.weekOffset += 1; render(); },

  'toggle-walkin': function () {
    if (!draft) return;
    draft.walkin = !draft.walkin;
    if (draft.walkin) { draft.customer = ''; draft.cphone = ''; }
    draft.discOn = false; draft.discTouched = true; draft.disc = 0;
    render();
    toast(draft.walkin ? 'فاتورة عميل نقدي — من غير اسم ولا رقم' : 'فاتورة باسم عميل');
    if (!draft.walkin) focusEl('f-cust');
  },

  'toggle-disc': function () {
    if (!draft) return;
    draft.discOn = !draft.discOn;
    draft.discTouched = true;
    updateLoyalty();
    updateTotals();
    toast(draft.discOn ? 'الخصم اتطبّق: ' + money(draft.disc) : 'الخصم اتشال');
  },

  'mark-paid': function (el) {
    var inv = findInvoice(el.getAttribute('data-id'));
    if (!inv || inv.pay !== 'credit') return;
    inv.pay = 'cash';
    inv.updated_at = Date.now();
    saveState();
    queuePush(inv.id);
    render();
    toast('اتعلّمت مدفوعة');
  },

  'save-cfg': function () {
    var shop = String((document.getElementById('cfg-shop') || {}).value || '').trim();
    var phone = String((document.getElementById('cfg-phone') || {}).value || '').trim();
    var sellers = String((document.getElementById('cfg-sellers') || {}).value || '')
      .split(/[،,]/).map(function (s) { return s.trim(); }).filter(Boolean);
    S.shop = shop;
    S.phone = phone;
    if (sellers.length) S.sellers = sellers;
    S.sync.settingsTs = Date.now();
    S.sync.settingsDirty = true;
    saveState();
    scheduleSync(1500);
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
    clearAuth();
    S = blankState();
    saveState();
    draft = null;
    reset('setup');
    toast('اتمسح كله');
  },

  'print-invoice': function (el) { nav('print', { kind: 'invoice', id: el.getAttribute('data-id') }); },
  'print-period': function () { nav('print', { kind: 'period', p: ui.period }); },
  'print-go': function () { window.print(); }
};

/* أفعال الحساب والمزامنة (بتتعرّف في part7) */
if (typeof AUTH_ACTIONS !== 'undefined') {
  Object.keys(AUTH_ACTIONS).forEach(function (k) { ACTIONS[k] = AUTH_ACTIONS[k]; });
}
/* أفعال الفلاتر (بتتعرّف في part8) */
if (typeof FILTER_ACTIONS !== 'undefined') {
  Object.keys(FILTER_ACTIONS).forEach(function (k) { ACTIONS[k] = FILTER_ACTIONS[k]; });
}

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
  if (f === 'customer') {
    draft.customer = el.value;
    if (draft.walkin && String(el.value || '').trim()) {
      draft.walkin = false;
      var ph = document.getElementById('f-phone');
      if (ph) { ph.disabled = false; ph.placeholder = '01xxxxxxxxx'; }
      var wb = document.getElementById('f-walkin');
      if (wb) { wb.className = 'chip sm'; wb.textContent = 'عميل نقدي'; }
    }
    renderAC(el.value); updateLoyalty(); updateTotals();
  }
  else if (f === 'cphone') { draft.cphone = el.value; updateLoyalty(); updateTotals(); }
  else if (f === 'mfg') { draft.mfg = el.value; updateLoyalty(); updateTotals(); }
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
      S.sync.settingsTs = Date.now();
      S.sync.settingsDirty = true;
      S.invoices.forEach(function (inv) { queuePush(inv.id, true); });
      saveState();
      scheduleSync(1500);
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
      if (route.name === 'login') { reset(S.shop ? 'home' : 'setup', {}); }
      else render();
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

  /* أول تشغيل على جهاز جديد: شاشة الدخول الأول (وفيها "كمّل من غير حساب") */
  var freshDevice = !readLocal() && !S.invoices.length && !S.shop;
  route = { name: (!freshDevice || signedIn()) ? (S.shop ? 'home' : 'setup') : 'login', params: {} };
  stack = [];
  render();

  if (signedIn()) { startSyncLoop(); scheduleSync(900); }

  /* نحمّل خط التوقيع بدري عشان يكون جاهز قبل أي تصدير */
  try { sigFont(); } catch (e) {}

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
