'use strict';
/* =====================================================================
   AutoEDA — fully client-side automated exploratory data analysis.
   Libraries: PapaParse (CSV), JSZip (ZIP), Chart.js (charts).
   ===================================================================== */

// ---------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const pct = x => (x * 100).toFixed(1) + '%';

const MISSING_TOKENS = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', 'nil', '-', '--', '?', 'undefined', '#n/a', 'missing', '<na>']);
const PALETTE = ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#64748b'];
const TYPE_META = {
  numeric: { label: 'Numeric', icon: '#' },
  categorical: { label: 'Categorical', icon: '◧' },
  boolean: { label: 'Boolean', icon: '◐' },
  datetime: { label: 'Datetime', icon: '◷' },
  text: { label: 'Text', icon: '¶' },
  empty: { label: 'Empty', icon: '∅' },
};
const AGG_LABEL = { count: 'Count', sum: 'Sum', mean: 'Average', median: 'Median', min: 'Minimum', max: 'Maximum' };
const TABS = ['overview', 'quality', 'missing', 'relationships', 'builder', 'table'];

function fmt(x, d = 2) {
  if (x === null || x === undefined || Number.isNaN(x)) return '–';
  if (typeof x !== 'number') return String(x);
  if (!isFinite(x)) return String(x);
  const a = Math.abs(x);
  if (a !== 0 && (a < 0.001 || a >= 1e12)) return x.toExponential(2);
  return x.toLocaleString(undefined, { maximumFractionDigits: a >= 1000 ? 0 : d });
}
const numStr = x => String(Math.round(x * 1e4) / 1e4);

function isMissingRaw(v) {
  return v === null || v === undefined || MISSING_TOKENS.has(String(v).trim().toLowerCase());
}
function toNum(v) {
  if (v === null || v === undefined) return NaN;
  if (typeof v === 'number') return v;
  let s = String(v).trim();
  if (!s) return NaN;
  s = s.replace(/^[$€£₹¥]/, '').replace(/,/g, '').replace(/%$/, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return NaN;
  return Number(s);
}
const DATE_RE = /^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}( \d{1,2}:\d{2}(:\d{2})?)?|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9},? \d{4})$/;
function toDate(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!DATE_RE.test(s)) return null;
  let t = Date.parse(s);
  if (isNaN(t)) {
    const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/); // dd/mm/yyyy fallback
    if (m) {
      let y = +m[3]; if (y < 100) y += 2000;
      const dd = +m[1], mm = +m[2];
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) t = Date.UTC(y, mm - 1, dd);
    }
  }
  return isNaN(t) ? null : t;
}

function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', isErr);
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3200);
}
const typeBadge = t => `<span class="badge t-${t}">${TYPE_META[t].icon} ${TYPE_META[t].label}</span>`;

// ---------------------------------------------------------------------
// State
// ---------------------------------------------------------------------
const state = {
  name: '',
  columns: [],
  data: {},          // column name -> array of string|null
  original: null,
  profile: null,
  issues: [],
  log: [],
  charts: new Map(),
  dirty: new Set(),
  activeTab: 'overview',
  selectedCol: null,
  activeSuggestion: 0,
  builder: { type: 'bar', x: '', y: '', agg: 'count', bins: 20 },
  table: { page: 0, size: 25, sort: null, dir: 1, q: '' },
  zipEntries: null,
};
const nRows = () => (state.columns.length ? state.data[state.columns[0]].length : 0);

// ---------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------
function loadFromText(text, name) {
  const res = Papa.parse(text.replace(/^﻿/, ''), { skipEmptyLines: 'greedy' });
  if (!res.data.length) throw new Error('The file appears to be empty.');
  const header = res.data[0];
  const rows = res.data.slice(1);
  if (!rows.length) throw new Error('The file has a header row but no data rows.');
  const width = Math.max(header.length, ...rows.slice(0, 1000).map(r => r.length));
  const seen = {};
  const cols = [];
  for (let i = 0; i < width; i++) {
    let h = String(header[i] ?? '').trim() || `column_${i + 1}`;
    if (seen[h]) { seen[h]++; h = `${h}_${seen[h]}`; } else seen[h] = 1;
    cols.push(h);
  }
  const data = {};
  cols.forEach(c => (data[c] = new Array(rows.length)));
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    for (let j = 0; j < cols.length; j++) {
      const v = r[j];
      data[cols[j]][i] = isMissingRaw(v) ? null : String(v);
    }
  }
  setDataset(name, cols, data);
}

function setDataset(name, cols, data) {
  state.name = name;
  state.columns = cols;
  state.data = data;
  state.original = { columns: [...cols], data: Object.fromEntries(cols.map(c => [c, data[c].slice()])) };
  state.log = [];
  state.selectedCol = null;
  state.activeSuggestion = 0;
  state.builder = { type: 'bar', x: '', y: '', agg: 'count', bins: 20 };
  state.table = { page: 0, size: 25, sort: null, dir: 1, q: '' };
  $('#uploadView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  $('#topActions').classList.remove('hidden');
  switchTab('overview', true);
  recompute();
}

async function handleFile(file) {
  hideError();
  $('#zipPicker').classList.add('hidden');
  if (!file) return;
  if (file.size > 200 * 1024 * 1024) { showError('This file is larger than 200 MB. Please upload a smaller sample.'); return; }
  showLoading(true);
  await new Promise(r => setTimeout(r, 30)); // let the spinner paint
  try {
    if (/\.zip$/i.test(file.name) || file.type.includes('zip')) {
      const zip = await JSZip.loadAsync(file);
      const entries = Object.values(zip.files).filter(f => {
        const base = f.name.split('/').pop();
        return !f.dir && /\.(csv|tsv|txt)$/i.test(base) && !f.name.startsWith('__MACOSX') && !base.startsWith('._');
      });
      if (!entries.length) throw new Error('No CSV/TSV files were found inside this ZIP.');
      if (entries.length === 1) {
        loadFromText(await entries[0].async('string'), entries[0].name.split('/').pop());
      } else {
        state.zipEntries = entries;
        $('#zipSelect').innerHTML = entries.map((e, i) => `<option value="${i}">${esc(e.name)}</option>`).join('');
        $('#zipPicker').classList.remove('hidden');
      }
    } else {
      loadFromText(await file.text(), file.name);
    }
  } catch (e) {
    console.error(e);
    showError(e.message || 'Could not read this file.');
  } finally {
    showLoading(false);
  }
}
function showError(m) { const e = $('#uploadError'); e.textContent = m; e.classList.remove('hidden'); }
function hideError() { $('#uploadError').classList.add('hidden'); }
function showLoading(on) { $('#loading').classList.toggle('hidden', !on); }

// ---------------------------------------------------------------------
// Profiling
// ---------------------------------------------------------------------
function numStats(a) {
  const n = a.length;
  const s = Float64Array.from(a).sort();
  let sum = 0;
  for (const x of a) sum += x;
  const mean = sum / n;
  let m2 = 0, m3 = 0;
  for (const x of a) { const d = x - mean; m2 += d * d; m3 += d * d * d; }
  const std = n > 1 ? Math.sqrt(m2 / (n - 1)) : 0;
  const q = p => { const i = (n - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
  const q1 = q(0.25), median = q(0.5), q3 = q(0.75), iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr, upperFence = q3 + 1.5 * iqr;
  let outliers = 0;
  if (iqr > 0) for (const x of a) if (x < lowerFence || x > upperFence) outliers++;
  const popStd = Math.sqrt(m2 / n);
  const skew = popStd > 0 ? (m3 / n) / Math.pow(popStd, 3) : 0;
  return { count: n, sum, mean, std, min: s[0], max: s[n - 1], q1, median, q3, iqr, lowerFence, upperFence, outliers, skew, isInt: a.every(Number.isInteger) };
}

const BOOL_TOKENS = new Set(['true', 'false', 'yes', 'no', 'y', 'n', 't', 'f']);
function profileColumn(name, vals) {
  const n = vals.length;
  let missing = 0;
  const freq = new Map();
  for (const v of vals) {
    if (v === null) { missing++; continue; }
    freq.set(v, (freq.get(v) || 0) + 1);
  }
  const nm = n - missing;
  const p = { name, n, missing, missingPct: n ? (missing / n) * 100 : 0, nonMissing: nm, unique: freq.size, freq };
  p.top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (nm === 0) { p.type = 'empty'; p.numRatio = 0; return p; }

  let numCount = 0;
  const nonNumericExamples = [];
  for (const [v, c] of freq) {
    if (isFinite(toNum(v))) numCount += c;
    else if (nonNumericExamples.length < 5) nonNumericExamples.push(v);
  }
  const numRatio = numCount / nm;
  const normKeys = new Set([...freq.keys()].map(v => v.trim().toLowerCase().replace(/\s+/g, ' ')));
  const isBool = normKeys.size <= 2 && [...normKeys].every(k => BOOL_TOKENS.has(k));
  let dateCount = 0, checked = 0;
  if (numRatio < 0.95 && !isBool) {
    for (const v of freq.keys()) { if (checked >= 300) break; checked++; if (toDate(v) !== null) dateCount++; }
  }
  const dateRatio = checked ? dateCount / checked : 0;

  if (numRatio >= 0.95) p.type = 'numeric';
  else if (isBool) p.type = 'boolean';
  else if (dateRatio >= 0.9) p.type = 'datetime';
  else p.type = (normKeys.size <= 10 || (normKeys.size <= 50 && normKeys.size / nm <= 0.5)) ? 'categorical' : 'text';
  p.numRatio = numRatio;
  p.nonNumericExamples = nonNumericExamples;
  p.normUnique = normKeys.size;

  if (p.type === 'numeric') {
    const aligned = new Float64Array(n);
    const nums = [];
    for (let i = 0; i < n; i++) {
      const x = vals[i] === null ? NaN : toNum(vals[i]);
      aligned[i] = isFinite(x) ? x : NaN;
      if (isFinite(x)) nums.push(x);
    }
    p.aligned = aligned;
    p.nums = nums;
    p.stats = numStats(nums);
    p.invalidNumeric = nm - nums.length;
  }
  if (p.type === 'datetime') {
    let mn = Infinity, mx = -Infinity, bad = 0;
    const badEx = [];
    for (const v of vals) {
      if (v === null) continue;
      const t = toDate(v);
      if (t === null) { bad++; if (badEx.length < 4) badEx.push(v); continue; }
      if (t < mn) mn = t;
      if (t > mx) mx = t;
    }
    p.dateMin = mn; p.dateMax = mx; p.invalidDate = bad; p.invalidDateEx = badEx;
  }
  if (p.type === 'text') {
    let len = 0;
    for (const [v, c] of freq) len += v.length * c;
    p.avgLen = len / nm;
  }
  const idName = /(^id$|_id$|^id_|uuid|guid|^key$|_key$|code$|_no$|number$)/i.test(name);
  if (p.unique === nm && nm >= 10) {
    if (p.type === 'numeric') p.idLike = p.stats.isInt && (idName || p.stats.max - p.stats.min + 1 === nm);
    else if (p.type === 'text') p.idLike = idName || p.avgLen < 40;
  }
  if (p.type === 'numeric' && idName && p.stats.isInt && p.unique / nm > 0.9) p.idLike = true;
  return p;
}

function buildProfile() {
  const cols = state.columns.map(c => profileColumn(c, state.data[c]));
  const n = nRows();
  const seen = new Set();
  let dup = 0;
  for (let i = 0; i < n; i++) {
    const k = rowKey(i);
    if (seen.has(k)) dup++; else seen.add(k);
  }
  const totalMissing = cols.reduce((a, c) => a + c.missing, 0);
  return { n, cols, byName: Object.fromEntries(cols.map(c => [c.name, c])), dup, totalMissing, cells: n * cols.length, suggestions: null };
}
const rowKey = i => state.columns.map(c => state.data[c][i] ?? '\u0000').join('\u0001');

function recompute() {
  state.profile = buildProfile();
  state.issues = detectIssues(state.profile);
  state.dirty = new Set(TABS);
  updateHeader();
  renderTab(state.activeTab);
}

// ---------------------------------------------------------------------
// Statistics for relationships
// ---------------------------------------------------------------------
function pearson(a, b) {
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (Number.isNaN(x) || Number.isNaN(y)) continue;
    n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  if (n < 3) return NaN;
  const cov = sxy - (sx * sy) / n, vx = sxx - (sx * sx) / n, vy = syy - (sy * sy) / n;
  if (vx <= 0 || vy <= 0) return NaN;
  return Math.max(-1, Math.min(1, cov / Math.sqrt(vx * vy)));
}
function etaSquared(cat, num) {
  const groups = new Map();
  let n = 0, s = 0, ss = 0;
  for (let i = 0; i < cat.length; i++) {
    const k = cat[i], y = num[i];
    if (k === null || Number.isNaN(y)) continue;
    const key = k.trim();
    let g = groups.get(key);
    if (!g) { g = { n: 0, s: 0 }; groups.set(key, g); }
    g.n++; g.s += y; n++; s += y; ss += y * y;
  }
  if (n < 3 || groups.size < 2) return NaN;
  const mean = s / n, sst = ss - n * mean * mean;
  if (sst <= 0) return NaN;
  let ssb = 0;
  for (const g of groups.values()) ssb += g.n * (g.s / g.n - mean) ** 2;
  return Math.min(1, ssb / sst);
}
function cramersV(a, b) {
  const ka = new Map(), kb = new Map(), cells = new Map();
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === null || b[i] === null) continue;
    const x = a[i].trim(), y = b[i].trim();
    ka.set(x, (ka.get(x) || 0) + 1);
    kb.set(y, (kb.get(y) || 0) + 1);
    const k = x + '\u0001' + y;
    cells.set(k, (cells.get(k) || 0) + 1);
    n++;
  }
  const r = ka.size, c = kb.size;
  if (n < 5 || r < 2 || c < 2) return NaN;
  let chi = 0;
  for (const [x, na] of ka) for (const [y, nb] of kb) {
    const e = (na * nb) / n, o = cells.get(x + '\u0001' + y) || 0;
    chi += (o - e) ** 2 / e;
  }
  return Math.min(1, Math.sqrt(chi / (n * (Math.min(r, c) - 1))));
}
const corrWord = r => { const a = Math.abs(r); const d = r >= 0 ? 'positive' : 'negative'; return a >= 0.7 ? `strong ${d}` : a >= 0.4 ? `moderate ${d}` : a >= 0.2 ? `weak ${d}` : 'very weak / none'; };
const etaWord = e => (e >= 0.14 ? 'large effect' : e >= 0.06 ? 'medium effect' : e >= 0.01 ? 'small effect' : 'negligible');
const vWord = v => (v >= 0.5 ? 'strong association' : v >= 0.3 ? 'moderate association' : v >= 0.1 ? 'weak association' : 'negligible');

function analysableNumeric(P) { return P.cols.filter(c => c.type === 'numeric' && !c.idLike && c.unique > 1); }
function analysableCategorical(P) { return P.cols.filter(c => (c.type === 'categorical' || c.type === 'boolean') && c.normUnique >= 2 && c.normUnique <= 30); }

function getSuggestions() {
  const P = state.profile;
  if (P.suggestions) return P.suggestions;
  const num = analysableNumeric(P).slice(0, 25);
  const cat = analysableCategorical(P).slice(0, 15);
  const dt = P.cols.filter(c => c.type === 'datetime' && c.dateMax > c.dateMin);
  const out = [];

  if (num.length >= 3) out.push({ kind: 'heatmap', title: 'Correlation heatmap of numeric columns', why: `Pairwise Pearson correlations between ${Math.min(num.length, 15)} numeric columns — spot clusters of related variables at a glance. Click a cell to plot that pair.`, score: null });

  const pairs = [];
  for (let i = 0; i < num.length; i++) for (let j = i + 1; j < num.length; j++) {
    const r = pearson(num[i].aligned, num[j].aligned);
    if (!Number.isNaN(r)) pairs.push({ x: num[i].name, y: num[j].name, r });
  }
  pairs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  pairs.filter(p => Math.abs(p.r) >= 0.1).slice(0, 6).forEach(p => out.push({
    kind: 'scatter', x: p.x, y: p.y, r: p.r, score: Math.abs(p.r), scoreLabel: `|r| = ${Math.abs(p.r).toFixed(2)}`,
    title: `${p.x} vs ${p.y}`,
    why: `Pearson r = ${p.r.toFixed(2)} (${corrWord(p.r)}). ${p.r > 0 ? `Higher ${p.x} tends to go with higher ${p.y}.` : `Higher ${p.x} tends to go with lower ${p.y}.`}`,
    spec: { type: 'scatter', x: p.x, y: p.y },
  }));

  const cn = [];
  for (const c of cat) for (const nc of num) {
    const e = etaSquared(state.data[c.name], nc.aligned);
    if (!Number.isNaN(e)) cn.push({ x: c.name, y: nc.name, e });
  }
  cn.sort((a, b) => b.e - a.e);
  cn.filter(p => p.e >= 0.01).slice(0, 6).forEach(p => out.push({
    kind: 'catnum', x: p.x, y: p.y, score: p.e, scoreLabel: `η² = ${p.e.toFixed(2)}`,
    title: `Average ${p.y} by ${p.x}`,
    why: `${p.x} explains ${pct(p.e)} of the variation in ${p.y} (${etaWord(p.e)}). Compare group averages to see which categories differ.`,
    spec: { type: 'bar', x: p.x, y: p.y, agg: 'mean' },
  }));

  const cc = [];
  for (let i = 0; i < cat.length; i++) for (let j = i + 1; j < cat.length; j++) {
    if (cat[i].normUnique > 15 || cat[j].normUnique > 15) continue;
    const v = cramersV(state.data[cat[i].name], state.data[cat[j].name]);
    if (!Number.isNaN(v)) cc.push({ x: cat[i].name, y: cat[j].name, v });
  }
  cc.sort((a, b) => b.v - a.v);
  cc.filter(p => p.v >= 0.05).slice(0, 4).forEach(p => out.push({
    kind: 'catcat', x: p.x, y: p.y, score: p.v, scoreLabel: `V = ${p.v.toFixed(2)}`,
    title: `${p.x} × ${p.y}`,
    why: `Cramér's V = ${p.v.toFixed(2)} (${vWord(p.v)}). The stacked bars show how ${p.y} is distributed within each ${p.x}.`,
    spec: { type: 'stacked', x: p.x, y: p.y },
  }));

  for (const d of dt.slice(0, 2)) {
    out.push({ kind: 'time', x: d.name, title: `Records over time (${d.name})`, why: `How many rows fall in each period of ${d.name} — reveals seasonality, growth or gaps.`, spec: { type: 'line', x: d.name, y: '', agg: 'count' } });
    const ranked = [...num].sort((a, b) => b.stats.std / (Math.abs(b.stats.mean) || 1) - a.stats.std / (Math.abs(a.stats.mean) || 1));
    for (const nc of ranked.slice(0, 2)) out.push({
      kind: 'time', x: d.name, y: nc.name, title: `Average ${nc.name} over ${d.name}`,
      why: `Trend of ${nc.name} through time — look for upward/downward drift or sudden jumps.`,
      spec: { type: 'line', x: d.name, y: nc.name, agg: 'mean' },
    });
  }

  const skewed = [...num].sort((a, b) => Math.abs(b.stats.skew) - Math.abs(a.stats.skew));
  for (const c of skewed.slice(0, 4)) out.push({
    kind: 'dist', x: c.name, title: `Distribution of ${c.name}`,
    why: `Skew ${c.stats.skew.toFixed(2)} — ${Math.abs(c.stats.skew) > 1 ? 'strongly skewed, so the median is a better "typical" value' : 'roughly symmetric'}; ${c.stats.outliers} outlier(s) by the IQR rule.`,
    spec: { type: 'hist', x: c.name, bins: 20 },
  });
  for (const c of cat.slice(0, 3)) out.push({
    kind: 'dist', x: c.name, title: `Category counts of ${c.name}`,
    why: `${c.normUnique} categories; the most common is "${trunc(String(c.top[0][0]), 30)}" (${pct(c.top[0][1] / c.nonMissing)}). Check for imbalance.`,
    spec: { type: 'bar', x: c.name, y: '', agg: 'count' },
  });

  P.suggestions = out;
  return out;
}

// ---------------------------------------------------------------------
// Data-quality checks
// ---------------------------------------------------------------------
function detectIssues(P) {
  const issues = [];
  const add = (sev, title, col, detail, suggestion, action = null) => issues.push({ sev, title, col, detail, suggestion, action });

  if (P.dup > 0) add('high', 'Duplicate rows', null,
    `${P.dup} row(s) are exact duplicates of another row (${pct(P.dup / P.n)} of the data).`,
    'Remove them unless repeated records are legitimate (e.g. identical transactions). Duplicates inflate counts and bias averages.',
    { label: 'Remove duplicate rows', fn: removeDuplicates });

  for (const c of P.cols) {
    const nm = esc(c.name);
    if (c.type === 'empty') {
      add('high', 'Empty column', c.name, 'Every value in this column is missing.', 'Drop it — it carries no information.', { label: 'Drop column', fn: () => dropColumn(c.name) });
      continue;
    }
    if (c.missing > 0) {
      const sev = c.missingPct > 40 ? 'high' : c.missingPct > 5 ? 'medium' : 'low';
      const rec = recommend(c);
      add(sev, 'Missing values', c.name, `${c.missing} of ${c.n} values missing (${c.missingPct.toFixed(1)}%).`,
        `Recommended: <b>${esc(strategyName(rec.strategy))}</b> — ${rec.why}`, { label: 'Handle in Missing Values tab', fn: () => switchTab('missing') });
    }
    if (c.unique === 1 && c.nonMissing > 1) {
      add('medium', 'Constant column', c.name, `Every non-missing value is "${esc(trunc(String(c.top[0][0]), 40))}".`, 'A column with a single value cannot explain anything — drop it.', { label: 'Drop column', fn: () => dropColumn(c.name) });
    }
    if (c.type === 'numeric' && c.invalidNumeric > 0) {
      add('medium', 'Non-numeric entries in a numeric column', c.name,
        `${c.invalidNumeric} value(s) are not numbers, e.g. ${c.nonNumericExamples.slice(0, 3).map(v => `"${esc(trunc(v, 20))}"`).join(', ')}.`,
        'Convert them to missing so the column can be treated as numeric, then impute them.', { label: 'Convert invalid entries to missing', fn: () => convertNumeric(c.name) });
    } else if (c.type !== 'numeric' && c.numRatio >= 0.6) {
      add('medium', 'Numbers stored as text', c.name,
        `${pct(c.numRatio)} of values are numeric but some are not, e.g. ${c.nonNumericExamples.slice(0, 3).map(v => `"${esc(trunc(v, 20))}"`).join(', ')}.`,
        'Convert the column to numeric; the non-numeric entries become missing values you can impute.', { label: 'Convert to numeric', fn: () => convertNumeric(c.name) });
    }
    if (c.type === 'categorical' || c.type === 'boolean' || c.type === 'text') {
      const groups = new Map();
      let ws = 0;
      for (const k of c.freq.keys()) {
        if (k !== k.trim()) ws++;
        const g = k.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(k);
      }
      const inconsistent = [...groups.values()].filter(v => v.length > 1);
      if (inconsistent.length) {
        add('medium', 'Inconsistent labels', c.name,
          `${inconsistent.length} label(s) appear with different spelling/case/spacing, e.g. ${inconsistent.slice(0, 2).map(g => g.slice(0, 3).map(v => `"${esc(v)}"`).join(' / ')).join('; ')}.`,
          'Normalise them to one spelling so they are counted as the same category.', { label: 'Normalise labels', fn: () => normalizeLabels(c.name) });
      } else if (ws > 0) {
        add('low', 'Leading/trailing whitespace', c.name, `${ws} distinct value(s) have extra spaces.`, 'Trim whitespace to avoid hidden duplicates.', { label: 'Trim whitespace', fn: () => trimColumn(c.name) });
      }
    }
    const discrete = c.type === 'numeric' && c.stats.isInt && c.unique <= 10; // ratings/counts: "outliers" are just rare levels
    if (c.type === 'numeric' && c.stats.outliers > 0 && !c.idLike && !discrete) {
      const share = c.stats.outliers / c.stats.count;
      add(share > 0.05 ? 'medium' : 'low', 'Outliers', c.name,
        `${c.stats.outliers} value(s) (${pct(share)}) fall outside [${fmt(c.stats.lowerFence)}, ${fmt(c.stats.upperFence)}] (1.5 × IQR rule).`,
        'Check whether they are data-entry errors. If they are genuine but extreme, capping (winsorising) limits their influence on averages and models.',
        { label: 'Cap outliers at IQR fences', fn: () => capOutliers(c.name) });
    }
    if (c.type === 'numeric' && Math.abs(c.stats.skew) > 1 && !c.idLike) {
      add('low', 'Highly skewed distribution', c.name, `Skewness = ${c.stats.skew.toFixed(2)} (${c.stats.skew > 0 ? 'long right tail' : 'long left tail'}).`,
        'Prefer the median over the mean when summarising; consider a log transform before modelling.');
    }
    if (c.type === 'datetime' && c.invalidDate > 0) {
      add('medium', 'Unparseable dates', c.name, `${c.invalidDate} value(s) could not be read as dates, e.g. ${c.invalidDateEx.map(v => `"${esc(v)}"`).join(', ')}.`,
        'Convert them to missing and fix or impute afterwards.', { label: 'Convert invalid dates to missing', fn: () => invalidDatesToMissing(c.name) });
    }
    if (c.idLike) {
      add('low', 'Identifier column', c.name, `All ${c.nonMissing} values are unique — this looks like an ID.`, 'Keep it for joining/lookup but exclude it from statistics and charts (AutoEDA already does).');
    } else if (c.type === 'text') {
      add('low', 'High-cardinality text', c.name, `${c.unique} distinct values (avg. length ${fmt(c.avgLen, 0)} chars).`, 'Too many distinct values for grouping. Consider extracting keywords or mapping to broader categories.');
    }
    if (c.type === 'categorical' && c.nonMissing > 20) {
      const share = c.top[0][1] / c.nonMissing;
      if (share > 0.9 && c.unique > 1) add('low', 'Highly imbalanced category', c.name, `"${esc(trunc(String(c.top[0][0]), 30))}" makes up ${pct(share)} of values.`, 'Rare categories may be too small to analyse reliably; consider grouping them as "Other".');
    }
  }
  const order = { high: 0, medium: 1, low: 2 };
  return issues.sort((a, b) => order[a.sev] - order[b.sev]);
}

// ---------------------------------------------------------------------
// Missing-value strategies
// ---------------------------------------------------------------------
const STRATEGY_NAMES = {
  mean: 'Mean', median: 'Median', mode: 'Mode (most frequent)', zero: 'Zero', unknown: '"Unknown"',
  ffill: 'Forward fill (previous value)', custom: 'Custom value…', drop_rows: 'Drop rows with missing', drop_col: 'Drop column',
};
const strategyName = s => STRATEGY_NAMES[s] || s;

function strategiesFor(c) {
  if (c.type === 'empty') return ['drop_col', 'unknown', 'custom'];
  if (c.type === 'numeric') return ['mean', 'median', 'mode', 'zero', 'ffill', 'custom', 'drop_rows', 'drop_col'];
  if (c.type === 'datetime') return ['ffill', 'mode', 'custom', 'drop_rows', 'drop_col'];
  return ['mode', 'unknown', 'ffill', 'custom', 'drop_rows', 'drop_col'];
}
function strategyLabel(s, c) {
  const base = strategyName(s);
  if (c.type === 'numeric' && c.stats) {
    if (s === 'mean') return `${base} (${fmt(c.stats.mean)})`;
    if (s === 'median') return `${base} (${fmt(c.stats.median)})`;
  }
  if (s === 'mode' && c.top.length) return `${base} ("${trunc(String(c.top[0][0]), 18)}")`;
  if (s === 'drop_rows') return `${base} (−${c.missing} rows)`;
  return base;
}

function recommend(c) {
  const p = c.missingPct;
  if (c.type === 'empty' || p > 60) return { strategy: 'drop_col', why: `${p.toFixed(0)}% of values are missing — imputing would invent most of this column. Dropping it is safer unless it is essential.` };
  if (c.type === 'numeric') {
    const s = c.stats;
    if (s.isInt && c.unique <= 10) return { strategy: 'mode', why: `Only ${c.unique} distinct whole-number values (looks like a rating/count), so the most frequent value (${fmt(+c.top[0][0])}) keeps the column valid — a mean like ${fmt(s.mean)} would not be a real option.` };
    if (Math.abs(s.skew) > 1 || s.outliers / s.count > 0.05) return { strategy: 'median', why: `The distribution is ${Math.abs(s.skew) > 1 ? `skewed (skew ${s.skew.toFixed(2)})` : 'affected by outliers'}, so the median (${fmt(s.median)}) represents a typical value better than the mean (${fmt(s.mean)}), which is pulled by extremes.` };
    return { strategy: 'mean', why: `The distribution is roughly symmetric (skew ${s.skew.toFixed(2)}), so the mean (${fmt(s.mean)}) is a good estimate and preserves the column's average.` };
  }
  if (c.type === 'datetime') return { strategy: 'ffill', why: 'For dates, carrying the previous value forward keeps time order plausible. If each date marks a unique event, dropping those rows may be better.' };
  if (c.type === 'categorical' || c.type === 'boolean') {
    if (p < 5) return { strategy: 'mode', why: `Only ${p.toFixed(1)}% missing — filling with the most common value ("${esc(trunc(String(c.top[0][0]), 25))}") barely changes the distribution.` };
    return { strategy: 'unknown', why: `${p.toFixed(1)}% missing is too much to fill with the mode without distorting category shares; an explicit "Unknown" category keeps the fact that the value was missing.` };
  }
  return { strategy: 'unknown', why: 'Free-text column: a statistical fill-in makes no sense, so mark the gaps with an "Unknown" placeholder.' };
}

function imputeColumn(name, strategy, custom) {
  const c = state.profile.byName[name];
  const vals = state.data[name];
  let fill = null;
  switch (strategy) {
    case 'mean': fill = numStr(c.stats.mean); break;
    case 'median': fill = numStr(c.stats.median); break;
    case 'mode': if (!c.top.length) throw new Error('No values to take the mode from.'); fill = c.top[0][0]; break;
    case 'zero': fill = '0'; break;
    case 'unknown': fill = 'Unknown'; break;
    case 'custom':
      if (custom === undefined || String(custom).trim() === '') throw new Error('Enter a custom value first.');
      fill = String(custom); break;
    case 'ffill': {
      let last = null, firstIdx = -1, filled = 0;
      for (let i = 0; i < vals.length; i++) {
        if (vals[i] === null) { if (last !== null) { vals[i] = last; filled++; } }
        else { last = vals[i]; if (firstIdx < 0) firstIdx = i; }
      }
      for (let i = 0; i < firstIdx; i++) { vals[i] = vals[firstIdx]; filled++; } // back-fill leading gaps
      return `Forward-filled ${filled} missing value(s) in "${name}"`;
    }
    case 'drop_rows': {
      const removed = keepRows(i => vals[i] !== null);
      return `Dropped ${removed} row(s) with missing "${name}"`;
    }
    case 'drop_col':
      removeColumn(name);
      return `Dropped column "${name}"`;
    default: throw new Error('Unknown strategy');
  }
  let filled = 0;
  for (let i = 0; i < vals.length; i++) if (vals[i] === null) { vals[i] = fill; filled++; }
  return `Filled ${filled} missing value(s) in "${name}" with ${strategyName(strategy).replace('…', '')} → "${trunc(fill, 30)}"`;
}

// ---------------------------------------------------------------------
// Data mutations (every fix goes through mutate → log + recompute)
// ---------------------------------------------------------------------
function mutate(fn) {
  try {
    const desc = fn();
    if (!desc) return;
    state.log.push({ time: new Date(), desc });
    recompute();
    toast('✓ ' + desc);
  } catch (e) {
    console.error(e);
    toast(e.message, true);
  }
}
function keepRows(pred) {
  const n = nRows();
  const keep = [];
  for (let i = 0; i < n; i++) if (pred(i)) keep.push(i);
  if (!keep.length) throw new Error('This would remove every row — action cancelled.');
  for (const c of state.columns) { const v = state.data[c]; state.data[c] = keep.map(i => v[i]); }
  return n - keep.length;
}
function removeColumn(name) {
  if (state.columns.length <= 1) throw new Error('Cannot drop the last remaining column.');
  state.columns = state.columns.filter(c => c !== name);
  delete state.data[name];
}
const dropColumn = name => mutate(() => { removeColumn(name); return `Dropped column "${name}"`; });
const removeDuplicates = () => mutate(() => {
  const seen = new Set();
  const removed = keepRows(i => { const k = rowKey(i); if (seen.has(k)) return false; seen.add(k); return true; });
  return `Removed ${removed} duplicate row(s)`;
});
const convertNumeric = name => mutate(() => {
  const v = state.data[name];
  let bad = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] === null) continue;
    const x = toNum(v[i]);
    if (isFinite(x)) v[i] = numStr(x); else { v[i] = null; bad++; }
  }
  return `Converted "${name}" to numeric (${bad} invalid value(s) set to missing)`;
});
const normalizeLabels = name => mutate(() => {
  const c = state.profile.byName[name];
  const best = new Map(); // normalised key -> [variant, count]
  for (const [k, n] of c.freq) {
    const g = k.trim().toLowerCase().replace(/\s+/g, ' ');
    const cur = best.get(g);
    const clean = k.trim().replace(/\s+/g, ' ');
    if (!cur || n > cur[1]) best.set(g, [clean, n]);
  }
  const v = state.data[name];
  let changed = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] === null) continue;
    const target = best.get(v[i].trim().toLowerCase().replace(/\s+/g, ' '))[0];
    if (target !== v[i]) { v[i] = target; changed++; }
  }
  return `Normalised ${changed} label(s) in "${name}"`;
});
const trimColumn = name => mutate(() => {
  const v = state.data[name];
  let changed = 0;
  for (let i = 0; i < v.length; i++) if (v[i] !== null && v[i] !== v[i].trim()) { v[i] = v[i].trim(); changed++; }
  return `Trimmed whitespace in ${changed} value(s) of "${name}"`;
});
const capOutliers = name => mutate(() => {
  const s = state.profile.byName[name].stats;
  const v = state.data[name];
  let changed = 0;
  for (let i = 0; i < v.length; i++) {
    const x = toNum(v[i]);
    if (!isFinite(x)) continue;
    if (x < s.lowerFence) { v[i] = numStr(s.lowerFence); changed++; }
    else if (x > s.upperFence) { v[i] = numStr(s.upperFence); changed++; }
  }
  return `Capped ${changed} outlier(s) in "${name}" to [${fmt(s.lowerFence)}, ${fmt(s.upperFence)}]`;
});
const invalidDatesToMissing = name => mutate(() => {
  const v = state.data[name];
  let n = 0;
  for (let i = 0; i < v.length; i++) if (v[i] !== null && toDate(v[i]) === null) { v[i] = null; n++; }
  return `Set ${n} unparseable date(s) in "${name}" to missing`;
});

function resetToOriginal() {
  if (!state.original) return;
  if (state.log.length && !confirm('Undo all cleaning steps and restore the original data?')) return;
  state.columns = [...state.original.columns];
  state.data = Object.fromEntries(state.original.columns.map(c => [c, state.original.data[c].slice()]));
  state.log = [];
  recompute();
  toast('Restored the original dataset');
}
function downloadCSV() {
  const n = nRows();
  const rows = new Array(n);
  for (let i = 0; i < n; i++) rows[i] = state.columns.map(c => state.data[c][i] ?? '');
  const csv = Papa.unparse({ fields: state.columns, data: rows });
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = state.name.replace(/\.(csv|tsv|txt)$/i, '') + (state.log.length ? '_cleaned' : '') + '.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------
if (window.Chart) {
  Chart.defaults.font.family = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  Chart.defaults.color = '#4b5563';
  Chart.defaults.borderColor = '#eceef4';
}
function baseOptions(xTitle, yTitle) {
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
    plugins: { legend: { display: false }, tooltip: { intersect: false, mode: 'nearest' } },
    scales: {
      x: { title: { display: !!xTitle, text: xTitle }, ticks: { maxRotation: 50, autoSkip: true } },
      y: { title: { display: !!yTitle, text: yTitle }, beginAtZero: true },
    },
  };
}
function destroyChart(id) { const ch = state.charts.get(id); if (ch) { ch.destroy(); state.charts.delete(id); } }
function cleanupCharts() { for (const [id, ch] of state.charts) if (!document.body.contains(ch.canvas)) { ch.destroy(); state.charts.delete(id); } }
function makeChart(id, config) {
  destroyChart(id);
  const box = document.getElementById(id);
  box.innerHTML = '<canvas></canvas>';
  state.charts.set(id, new Chart(box.firstChild, config));
}
function drawSpec(boxId, noteId, spec) {
  const box = document.getElementById(boxId);
  const note = noteId ? document.getElementById(noteId) : null;
  let res;
  try { res = buildChart(spec); } catch (e) { console.error(e); res = { error: 'Could not build this chart: ' + e.message }; }
  if (res.error) {
    destroyChart(boxId);
    box.innerHTML = `<div class="chart-empty">${esc(res.error)}</div>`;
    if (note) note.textContent = '';
    return false;
  }
  makeChart(boxId, res.config);
  if (note) note.innerHTML = res.note || '';
  return true;
}

function groupKeyFn(c) {
  const vals = state.data[c.name];
  if (c.type === 'datetime') {
    const span = (c.dateMax - c.dateMin) / 864e5;
    const len = span > 5 * 365 ? 4 : span > 90 ? 7 : 10; // year / month / day
    return { key: i => { const t = toDate(vals[i]); return t === null ? null : new Date(t).toISOString().slice(0, len); }, ordered: true, sort: (a, b) => (a < b ? -1 : a > b ? 1 : 0), bucket: len === 4 ? 'year' : len === 7 ? 'month' : 'day' };
  }
  if (c.type === 'numeric' && c.unique > 25) {
    const { min, max } = c.stats;
    const nb = 10, w = (max - min) / nb || 1;
    const labels = [...Array(nb)].map((_, k) => `${fmt(min + k * w)}–${fmt(min + (k + 1) * w)}`);
    return {
      key: i => { const x = c.aligned[i]; if (Number.isNaN(x)) return null; let k = Math.floor((x - min) / w); k = Math.max(0, Math.min(nb - 1, k)); return labels[k]; },
      ordered: true, sort: (a, b) => labels.indexOf(a) - labels.indexOf(b), binned: true,
    };
  }
  if (c.type === 'numeric') return { key: i => (Number.isNaN(c.aligned[i]) ? null : String(c.aligned[i])), ordered: true, sort: (a, b) => +a - +b };
  return { key: i => (vals[i] === null ? null : vals[i].trim() || null), ordered: false };
}
function aggregate(arr, agg) {
  if (!arr.length) return null;
  switch (agg) {
    case 'sum': return arr.reduce((a, b) => a + b, 0);
    case 'mean': return arr.reduce((a, b) => a + b, 0) / arr.length;
    case 'median': { const s = Float64Array.from(arr).sort(); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
    case 'min': return arr.reduce((a, b) => (b < a ? b : a), Infinity);
    case 'max': return arr.reduce((a, b) => (b > a ? b : a), -Infinity);
    default: return arr.length;
  }
}

function buildChart(spec) {
  const P = state.profile;
  const xc = P.byName[spec.x];
  const yc = spec.y ? P.byName[spec.y] : null;
  const agg = spec.agg || 'count';
  if (!xc) return { error: 'Choose a column for the X axis.' };
  const color = PALETTE[0];
  const tname = c => TYPE_META[c.type].label.toLowerCase();

  if (spec.type === 'hist') {
    if (xc.type !== 'numeric') return { error: `A histogram needs a numeric column, but "${xc.name}" is ${tname(xc)}. Use a bar chart to count categories.` };
    const v = xc.nums, s = xc.stats;
    const bins = Math.max(3, Math.min(100, +spec.bins || 20));
    const w = (s.max - s.min) / bins || 1;
    const counts = new Array(bins).fill(0);
    for (const x of v) { let k = Math.floor((x - s.min) / w); k = Math.max(0, Math.min(bins - 1, k)); counts[k]++; }
    const labels = counts.map((_, k) => `${fmt(s.min + k * w)} – ${fmt(s.min + (k + 1) * w)}`);
    return {
      config: { type: 'bar', data: { labels, datasets: [{ label: 'Count', data: counts, backgroundColor: color + 'cc', borderColor: color, borderWidth: 1, barPercentage: 1, categoryPercentage: 1 }] }, options: baseOptions(xc.name, 'Count') },
      note: `${v.length.toLocaleString()} values in ${bins} bins · mean <b>${fmt(s.mean)}</b> · median <b>${fmt(s.median)}</b> · std ${fmt(s.std)} · skew ${s.skew.toFixed(2)}`,
    };
  }

  if (spec.type === 'scatter') {
    if (!yc) return { error: 'A scatter plot needs a numeric Y column.' };
    if (xc.type !== 'numeric' || yc.type !== 'numeric') return { error: `Scatter plots need two numeric columns ("${xc.name}" is ${tname(xc)}, "${yc.name}" is ${tname(yc)}).` };
    const a = xc.aligned, b = yc.aligned;
    const pts = [];
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, mn = Infinity, mx = -Infinity;
    for (let i = 0; i < a.length; i++) {
      const x = a[i], y = b[i];
      if (Number.isNaN(x) || Number.isNaN(y)) continue;
      pts.push({ x, y }); n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
      if (x < mn) mn = x; if (x > mx) mx = x;
    }
    if (n < 2) return { error: 'Not enough rows where both columns have values.' };
    const step = Math.max(1, Math.ceil(n / 3000));
    const shown = step > 1 ? pts.filter((_, i) => i % step === 0) : pts;
    const den = sxx - (sx * sx) / n;
    const slope = den ? (sxy - (sx * sy) / n) / den : NaN;
    const icpt = (sy - slope * sx) / n;
    const r = pearson(a, b);
    const datasets = [{ label: yc.name, data: shown, backgroundColor: color + '80', borderColor: color, pointRadius: n > 1000 ? 2 : 3.5 }];
    if (isFinite(slope)) datasets.push({ type: 'line', label: 'Linear trend', data: [{ x: mn, y: icpt + slope * mn }, { x: mx, y: icpt + slope * mx }], borderColor: PALETTE[4], borderWidth: 2, pointRadius: 0, fill: false });
    const options = baseOptions(xc.name, yc.name);
    options.scales.x.type = 'linear';
    options.scales.y.beginAtZero = false;
    options.plugins.legend.display = true;
    options.plugins.tooltip = { callbacks: { label: ctx => `(${fmt(ctx.parsed.x)}, ${fmt(ctx.parsed.y)})` } };
    return {
      config: { type: 'scatter', data: { datasets }, options },
      note: `Pearson r = <b>${Number.isNaN(r) ? '–' : r.toFixed(3)}</b> (${Number.isNaN(r) ? 'n/a' : corrWord(r)}) · trend: ${esc(yc.name)} ≈ ${fmt(icpt)} + ${fmt(slope, 4)} × ${esc(xc.name)} · ${n.toLocaleString()} points${step > 1 ? ` (${shown.length.toLocaleString()} plotted)` : ''}`,
    };
  }

  if (spec.type === 'stacked') {
    if (!yc) return { error: 'Choose a second (categorical) column in "Y / stack by".' };
    if (yc.type === 'text' && yc.normUnique > 30) return { error: `"${yc.name}" has too many distinct values to stack by. Choose a categorical column.` };
    const gx = groupKeyFn(xc), gy = groupKeyFn(yc);
    const ct = new Map(), tx = new Map(), ty = new Map();
    for (let i = 0; i < P.n; i++) {
      const kx = gx.key(i), ky = gy.key(i);
      if (kx === null || ky === null) continue;
      if (!ct.has(kx)) ct.set(kx, new Map());
      const m = ct.get(kx);
      m.set(ky, (m.get(ky) || 0) + 1);
      tx.set(kx, (tx.get(kx) || 0) + 1);
      ty.set(ky, (ty.get(ky) || 0) + 1);
    }
    if (!tx.size) return { error: 'No rows have values in both columns.' };
    let xs = [...tx.keys()];
    xs = gx.ordered ? xs.sort(gx.sort) : xs.sort((a, b) => tx.get(b) - tx.get(a));
    const xsShown = xs.slice(0, 20);
    const ysAll = [...ty.keys()].sort((a, b) => ty.get(b) - ty.get(a));
    const ys = ysAll.slice(0, 8);
    const hasOther = ysAll.length > 8;
    const datasets = ys.map((y, i) => ({ label: y, data: xsShown.map(x => ct.get(x).get(y) || 0), backgroundColor: PALETTE[i % PALETTE.length] }));
    if (hasOther) datasets.push({ label: 'Other', data: xsShown.map(x => { let s = 0; for (const [y, n] of ct.get(x)) if (!ys.includes(y)) s += n; return s; }), backgroundColor: '#cbd5e1' });
    const options = baseOptions(xc.name, 'Count');
    options.scales.x.stacked = true; options.scales.y.stacked = true;
    options.plugins.legend = { display: true, position: 'top' };
    options.plugins.tooltip = { mode: 'index', intersect: false };
    const v = cramersV(state.data[xc.name], state.data[yc.name]);
    return {
      config: { type: 'bar', data: { labels: xsShown, datasets }, options },
      note: `${xs.length > 20 ? `Showing 20 of ${xs.length} ${esc(xc.name)} groups. ` : ''}${Number.isNaN(v) ? '' : `Cramér's V = <b>${v.toFixed(2)}</b> (${vWord(v)}).`}`,
    };
  }

  // bar / line / pie
  if (yc && agg !== 'count' && yc.type !== 'numeric') return { error: `"${yc.name}" is ${tname(yc)}, so it can't be aggregated with "${AGG_LABEL[agg]}". Choose "Count", or pick a numeric Y column.` };
  const useY = !!yc && agg !== 'count';
  const g = groupKeyFn(xc);
  const groups = new Map();
  for (let i = 0; i < P.n; i++) {
    const k = g.key(i);
    if (k === null) continue;
    let arr = groups.get(k);
    if (!arr) { arr = []; groups.set(k, arr); }
    if (useY) { const y = yc.aligned[i]; if (!Number.isNaN(y)) arr.push(y); } else arr.push(1);
  }
  let entries = [...groups].map(([k, arr]) => [k, useY ? aggregate(arr, agg) : arr.length]).filter(e => e[1] !== null);
  if (!entries.length) return { error: 'No data to plot for this combination of columns.' };
  const total = entries.length;
  if (spec.type === 'pie') entries.sort((a, b) => b[1] - a[1]);
  else if (g.ordered) entries.sort((a, b) => g.sort(a[0], b[0]));
  else if (spec.type === 'line') entries.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  else entries.sort((a, b) => b[1] - a[1]);

  let truncatedNote = '';
  if (spec.type === 'pie' && entries.length > 10) {
    if (!useY || agg === 'sum') {
      const other = entries.slice(9).reduce((s, e) => s + e[1], 0);
      entries = [...entries.slice(0, 9), ['Other', other]];
      truncatedNote = `Top 9 of ${total} groups shown; the rest are combined into "Other". `;
    } else { entries = entries.slice(0, 10); truncatedNote = `Top 10 of ${total} groups shown. `; }
  } else {
    const limit = spec.type === 'line' ? 400 : 30;
    if (entries.length > limit) { entries = entries.slice(0, limit); truncatedNote = `Showing ${limit} of ${total} groups. `; }
  }
  const labels = entries.map(e => e[0]);
  const data = entries.map(e => (useY && agg !== 'sum' ? Math.round(e[1] * 1e4) / 1e4 : e[1]));
  const yLabel = useY ? `${AGG_LABEL[agg]} of ${yc.name}` : 'Number of rows';
  const xLabel = xc.name + (g.binned ? ' (binned)' : g.bucket ? ` (by ${g.bucket})` : '');

  let insight = '';
  if (spec.type !== 'line' && entries.length > 1) {
    const sorted = [...entries].sort((a, b) => b[1] - a[1]);
    insight = `Highest: <b>${esc(sorted[0][0])}</b> (${fmt(sorted[0][1])}) · lowest: <b>${esc(sorted[sorted.length - 1][0])}</b> (${fmt(sorted[sorted.length - 1][1])}).`;
    if (useY && (xc.type === 'categorical' || xc.type === 'boolean')) {
      const e = etaSquared(state.data[xc.name], yc.aligned);
      if (!Number.isNaN(e)) insight += ` ${esc(xc.name)} explains ${pct(e)} of the variance in ${esc(yc.name)} (η², ${etaWord(e)}).`;
    }
  } else if (spec.type === 'line' && entries.length > 1) {
    const first = entries[0][1], last = entries[entries.length - 1][1];
    insight = `From <b>${esc(entries[0][0])}</b> (${fmt(first)}) to <b>${esc(entries[entries.length - 1][0])}</b> (${fmt(last)})${first ? `: ${last >= first ? '+' : ''}${pct((last - first) / Math.abs(first))}` : ''}.`;
  }
  const note = `${truncatedNote}${insight}`;

  if (spec.type === 'pie') {
    return {
      config: {
        type: 'doughnut',
        data: { labels, datasets: [{ data, backgroundColor: labels.map((_, i) => (labels[i] === 'Other' ? '#cbd5e1' : PALETTE[i % PALETTE.length])), borderColor: '#fff', borderWidth: 2 }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: ctx => { const s = ctx.dataset.data.reduce((a, b) => a + b, 0); return `${ctx.label}: ${fmt(ctx.parsed)} (${pct(ctx.parsed / s)})`; } } } } },
      },
      note,
    };
  }
  const isLine = spec.type === 'line';
  return {
    config: {
      type: isLine ? 'line' : 'bar',
      data: { labels, datasets: [{ label: yLabel, data, backgroundColor: isLine ? color + '22' : color + 'cc', borderColor: color, borderWidth: isLine ? 2 : 1, fill: isLine, tension: 0.25, pointRadius: labels.length > 60 ? 0 : 3, borderRadius: isLine ? 0 : 4 }] },
      options: baseOptions(xLabel, yLabel),
    },
    note,
  };
}

function defaultSpecFor(c) {
  if (c.type === 'numeric') return { type: 'hist', x: c.name, bins: 20 };
  if (c.type === 'datetime') return { type: 'line', x: c.name, y: '', agg: 'count' };
  return { type: 'bar', x: c.name, y: '', agg: 'count' };
}

// ---------------------------------------------------------------------
// Rendering: tabs
// ---------------------------------------------------------------------
function switchTab(tab, silent = false) {
  state.activeTab = tab;
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  TABS.forEach(t => $('#tab-' + t).classList.toggle('hidden', t !== tab));
  if (!silent) renderTab(tab);
  window.scrollTo(0, 0);
}
function renderTab(tab) {
  if (!state.profile) return;
  if (!state.dirty.has(tab)) return;
  state.dirty.delete(tab);
  ({ overview: renderOverview, quality: renderQuality, missing: renderMissing, relationships: renderRelationships, builder: renderBuilder, table: renderTable })[tab]();
  cleanupCharts();
}
function updateHeader() {
  const P = state.profile;
  $('#datasetName').innerHTML = `<b>${esc(state.name)}</b> · ${P.n.toLocaleString()} rows × ${P.cols.length} cols${state.log.length ? `<span class="modified">${state.log.length} change${state.log.length > 1 ? 's' : ''}</span>` : ''}`;
  $('#qualityCount').textContent = state.issues.length || '';
  const mc = P.cols.filter(c => c.missing > 0).length;
  $('#missingCount').textContent = mc || '';
  $('#btnReset').disabled = !state.log.length;
}

// ---------- Overview ----------
function typeCounts(P) { const t = {}; for (const c of P.cols) t[c.type] = (t[c.type] || 0) + 1; return t; }
function insights(P) {
  const out = [];
  const tc = typeCounts(P);
  out.push(`<b>${esc(state.name)}</b> has <b>${P.n.toLocaleString()}</b> rows and <b>${P.cols.length}</b> columns (${Object.entries(tc).map(([t, n]) => `${n} ${TYPE_META[t].label.toLowerCase()}`).join(', ')}).`);
  const worst = P.cols.filter(c => c.missing > 0).sort((a, b) => b.missing - a.missing).slice(0, 3);
  out.push(worst.length
    ? `The data is <b>${pct(1 - P.totalMissing / P.cells)}</b> complete. Most missing: ${worst.map(c => `<b>${esc(c.name)}</b> (${c.missingPct.toFixed(1)}%)`).join(', ')}.`
    : 'There are <b>no missing values</b> — every cell has a value.');
  if (P.dup) out.push(`<b>${P.dup}</b> duplicate row(s) found (${pct(P.dup / P.n)} of the data).`);
  const sug = getSuggestions();
  const sc = sug.find(s => s.kind === 'scatter');
  if (sc) out.push(`Strongest numeric relationship: <b>${esc(sc.x)}</b> & <b>${esc(sc.y)}</b> (r = ${sc.r.toFixed(2)}, ${corrWord(sc.r)}).`);
  const cn = sug.find(s => s.kind === 'catnum');
  if (cn) out.push(`<b>${esc(cn.x)}</b> explains ${pct(cn.score)} of the variation in <b>${esc(cn.y)}</b>.`);
  const skewed = P.cols.filter(c => c.type === 'numeric' && !c.idLike && Math.abs(c.stats.skew) > 1).map(c => c.name);
  if (skewed.length) out.push(`Skewed numeric column(s) — prefer the median: ${skewed.slice(0, 5).map(n => `<b>${esc(n)}</b>`).join(', ')}.`);
  const ids = P.cols.filter(c => c.idLike).map(c => c.name);
  if (ids.length) out.push(`Identifier column(s) excluded from analysis: ${ids.map(n => `<b>${esc(n)}</b>`).join(', ')}.`);
  const sev = s => state.issues.filter(i => i.sev === s).length;
  out.push(`The data-quality check found <b>${state.issues.length}</b> issue(s): ${sev('high')} high, ${sev('medium')} medium, ${sev('low')} low priority.`);
  return out;
}
function columnSummary(c) {
  if (c.type === 'numeric') return `μ ${fmt(c.stats.mean)} · range ${fmt(c.stats.min)}–${fmt(c.stats.max)}`;
  if (c.type === 'datetime') return `${new Date(c.dateMin).toISOString().slice(0, 10)} → ${new Date(c.dateMax).toISOString().slice(0, 10)}`;
  if (c.type === 'empty') return '—';
  return `top: "${esc(trunc(String(c.top[0][0]), 22))}" (${pct(c.top[0][1] / c.nonMissing)})`;
}
function renderOverview() {
  const P = state.profile;
  const tc = typeCounts(P);
  const el = $('#tab-overview');
  const kpi = (label, value, sub = '') => `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
  el.innerHTML = `
    <div class="kpis">
      ${kpi('Rows', P.n.toLocaleString())}
      ${kpi('Columns', P.cols.length)}
      ${kpi('Missing cells', P.totalMissing.toLocaleString(), `${pct(P.cells ? P.totalMissing / P.cells : 0)} of all cells`)}
      ${kpi('Duplicate rows', P.dup.toLocaleString(), `${pct(P.n ? P.dup / P.n : 0)} of rows`)}
      <div class="kpi"><div class="label">Column types</div><div class="types">${Object.entries(tc).map(([t, n]) => `<span class="badge t-${t}">${TYPE_META[t].icon} ${n} ${TYPE_META[t].label}</span>`).join('')}</div></div>
    </div>
    <div class="card"><h3>Key insights</h3><ul class="insights">${insights(P).map(i => `<li>${i}</li>`).join('')}</ul></div>
    <div class="grid-2">
      <div class="card">
        <h3>Columns</h3><p class="muted" style="margin-top:0">Click a column to inspect its statistics and distribution.</p>
        <div class="table-wrap"><table class="data cols-table">
          <thead><tr><th>Column</th><th>Type</th><th>Missing</th><th class="num">Unique</th><th>Summary</th></tr></thead>
          <tbody>${P.cols.map(c => `<tr data-col="${esc(c.name)}">
            <td><b>${esc(c.name)}</b>${c.idLike ? ' <span class="muted">(ID)</span>' : ''}</td>
            <td>${typeBadge(c.type)}</td>
            <td>${c.missing ? `${c.missingPct.toFixed(1)}%<div class="bar"><span style="width:${Math.max(2, c.missingPct)}%"></span></div>` : '<span class="muted">0%</span>'}</td>
            <td class="num">${c.unique.toLocaleString()}</td>
            <td class="muted">${columnSummary(c)}</td></tr>`).join('')}</tbody>
        </table></div>
      </div>
      <div class="card sticky" id="colDetail"></div>
    </div>`;
  $$('.cols-table tbody tr', el).forEach(tr => tr.addEventListener('click', () => renderColumnDetail(tr.dataset.col)));
  const sel = P.byName[state.selectedCol] ? state.selectedCol : P.cols[0].name;
  renderColumnDetail(sel);
}
function renderColumnDetail(name) {
  const c = state.profile.byName[name];
  if (!c) return;
  state.selectedCol = name;
  $$('.cols-table tbody tr').forEach(tr => tr.classList.toggle('selected', tr.dataset.col === name));
  const st = (k, v) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`;
  let stats = st('Missing', `${c.missing} (${c.missingPct.toFixed(1)}%)`) + st('Unique', c.unique.toLocaleString());
  if (c.type === 'numeric') {
    const s = c.stats;
    stats += st('Mean', fmt(s.mean)) + st('Median', fmt(s.median)) + st('Std dev', fmt(s.std)) + st('Min', fmt(s.min)) + st('Q1', fmt(s.q1)) + st('Q3', fmt(s.q3)) + st('Max', fmt(s.max)) + st('Skewness', s.skew.toFixed(2)) + st('Outliers', s.outliers);
  } else if (c.type === 'datetime') {
    stats += st('Earliest', new Date(c.dateMin).toISOString().slice(0, 10)) + st('Latest', new Date(c.dateMax).toISOString().slice(0, 10)) + st('Span', `${fmt((c.dateMax - c.dateMin) / 864e5, 0)} days`) + st('Invalid', c.invalidDate);
  } else if (c.type !== 'empty') {
    stats += st('Most common', esc(trunc(String(c.top[0][0]), 24))) + st('Its share', pct(c.top[0][1] / c.nonMissing));
    if (c.type === 'text') stats += st('Avg length', fmt(c.avgLen, 1));
  }
  const topList = (c.type !== 'numeric' && c.type !== 'empty')
    ? `<h4 style="margin-top:14px">Top values</h4><table class="data"><tbody>${c.top.slice(0, 6).map(([v, n]) => `<tr><td>${esc(trunc(String(v), 40))}</td><td class="num">${n.toLocaleString()}</td><td class="num muted">${pct(n / c.nonMissing)}</td></tr>`).join('')}</tbody></table>` : '';
  $('#colDetail').innerHTML = `
    <div class="card-head"><div><h3 style="margin:0">${esc(c.name)}</h3></div>${typeBadge(c.type)}</div>
    <div class="stats-grid">${stats}</div>
    ${c.type === 'empty' ? '<div class="chart-empty" style="height:120px">This column has no values.</div>' : '<div class="chart-box" id="colChart"></div><p class="chart-note" id="colNote"></p>'}
    ${topList}
    ${c.type !== 'empty' ? `<div class="viewer-actions"><button class="btn small ghost" id="colToBuilder">Open in Chart Builder</button></div>` : ''}`;
  if (c.type !== 'empty') {
    const spec = defaultSpecFor(c);
    drawSpec('colChart', 'colNote', spec);
    $('#colToBuilder').addEventListener('click', () => openInBuilder(spec));
  }
}

// ---------- Data quality ----------
function renderQuality() {
  const el = $('#tab-quality');
  const iss = state.issues;
  const count = s => iss.filter(i => i.sev === s).length;
  el.innerHTML = `
    <div class="card"><div class="card-head">
      <div><h3>Data-quality report</h3><p class="muted">Automatic checks for duplicates, missing values, invalid types, inconsistent labels, outliers, skew and more. Apply a fix with one click — every change is logged and reversible with "Reset to original".</p></div>
      <div class="sev-summary"><span class="sev-chip high">${count('high')} high</span><span class="sev-chip medium">${count('medium')} medium</span><span class="sev-chip low">${count('low')} low</span></div>
    </div></div>
    ${iss.length ? `<div class="issues">${iss.map((x, i) => `
      <div class="issue sev-${x.sev}">
        <div class="issue-head"><span class="sev">${x.sev}</span><b>${esc(x.title)}</b>${x.col ? ` <span class="muted">in</span> <code>${esc(x.col)}</code>` : ''}</div>
        <p>${x.detail}</p>
        <p class="suggest"><b>Suggestion:</b> ${x.suggestion}</p>
        ${x.action ? `<button class="btn small" data-i="${i}">${esc(x.action.label)}</button>` : ''}
      </div>`).join('')}</div>`
      : '<div class="card empty-state"><div class="big">✓</div><h3>No data-quality issues found</h3><p class="muted">Your dataset looks clean.</p></div>'}
    <div class="card"><h3>Change log</h3>${state.log.length
      ? `<ol class="log">${state.log.map(l => `<li>${esc(l.desc)} <span class="muted">· ${l.time.toLocaleTimeString()}</span></li>`).join('')}</ol>`
      : '<p class="muted" style="margin:0">No changes yet. Fixes you apply are listed here, and "Download cleaned CSV" exports the result.</p>'}</div>`;
  $$('.issue button', el).forEach(b => b.addEventListener('click', () => iss[+b.dataset.i].action.fn()));
}

// ---------- Missing values ----------
function renderMissing() {
  const P = state.profile;
  const el = $('#tab-missing');
  const cols = P.cols.filter(c => c.missing > 0).sort((a, b) => b.missingPct - a.missingPct);
  if (!cols.length) {
    el.innerHTML = `<div class="card empty-state"><div class="big">✓</div><h3>No missing values</h3><p class="muted">Every cell in the dataset has a value.${state.log.length ? ' Download the cleaned file from the top bar.' : ''}</p></div>`;
    return;
  }
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><div><h3>Missing values by column</h3><p class="muted">${P.totalMissing.toLocaleString()} missing cells across ${cols.length} column(s). The recommended strategy for each column is pre-selected and marked ★.</p></div>
      <button class="btn" id="applyAllMissing">Apply all recommendations</button></div>
      <div class="chart-box" id="missingChart" style="height:${Math.max(140, cols.length * 30 + 50)}px"></div>
    </div>
    <div class="card"><div class="table-wrap"><table class="data missing-table">
      <thead><tr><th>Column</th><th>Type</th><th>Missing</th><th>Strategy</th><th>Why this recommendation</th><th></th></tr></thead>
      <tbody>${cols.map(c => {
        const rec = recommend(c);
        return `<tr data-col="${esc(c.name)}">
          <td><b>${esc(c.name)}</b></td>
          <td>${typeBadge(c.type)}</td>
          <td style="white-space:nowrap">${c.missing.toLocaleString()} <span class="muted">(${c.missingPct.toFixed(1)}%)</span><div class="bar"><span style="width:${Math.max(2, c.missingPct)}%"></span></div></td>
          <td><select class="strat">${strategiesFor(c).map(s => `<option value="${s}" ${s === rec.strategy ? 'selected' : ''}>${s === rec.strategy ? '★ ' : ''}${esc(strategyLabel(s, c))}</option>`).join('')}</select>
              <input class="custom hidden" placeholder="Custom fill value"></td>
          <td class="why"><b>★ ${esc(strategyName(rec.strategy))}:</b> ${rec.why}</td>
          <td><button class="btn small apply">Apply</button></td></tr>`;
      }).join('')}</tbody></table></div></div>`;

  makeChart('missingChart', {
    type: 'bar',
    data: { labels: cols.map(c => c.name), datasets: [{ label: '% missing', data: cols.map(c => +c.missingPct.toFixed(2)), backgroundColor: cols.map(c => (c.missingPct > 40 ? '#ef4444cc' : c.missingPct > 5 ? '#f59e0bcc' : '#3b82f6cc')), borderRadius: 4 }] },
    options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => `${ctx.parsed.x}% missing (${cols[ctx.dataIndex].missing} values)` } } }, scales: { x: { min: 0, max: 100, title: { display: true, text: '% missing' } } } },
  });

  $$('tbody tr', el).forEach(tr => {
    const sel = $('.strat', tr), inp = $('.custom', tr);
    sel.addEventListener('change', () => inp.classList.toggle('hidden', sel.value !== 'custom'));
    $('.apply', tr).addEventListener('click', () => mutate(() => imputeColumn(tr.dataset.col, sel.value, inp.value)));
  });
  $('#applyAllMissing').addEventListener('click', () => mutate(() => {
    const done = [];
    for (const c of cols) {
      const rec = recommend(c);
      imputeColumn(c.name, rec.strategy);
      done.push(`${c.name}: ${strategyName(rec.strategy)}`);
    }
    return `Applied recommended strategies to ${done.length} column(s) — ${done.join('; ')}`;
  }));
}

// ---------- Relationships ----------
const KIND_TITLES = {
  heatmap: 'Correlation overview', scatter: 'Numeric ↔ numeric (scatter)', catnum: 'Category ↔ numeric (group averages)',
  catcat: 'Category ↔ category (stacked bars)', time: 'Trends over time', dist: 'Distributions',
};
function renderRelationships() {
  const el = $('#tab-relationships');
  const sug = getSuggestions();
  if (!sug.length) {
    el.innerHTML = '<div class="card empty-state"><h3>No relationships to suggest</h3><p class="muted">The dataset needs at least one numeric or categorical column (excluding IDs). Try the Chart Builder.</p></div>';
    return;
  }
  if (state.activeSuggestion >= sug.length) state.activeSuggestion = 0;
  let html = '';
  for (const kind of Object.keys(KIND_TITLES)) {
    const items = sug.map((s, i) => [s, i]).filter(([s]) => s.kind === kind);
    if (!items.length) continue;
    html += `<div class="sug-section"><h4>${KIND_TITLES[kind]}</h4>${items.map(([s, i]) => `
      <button class="sug" data-i="${i}"><div class="title">${esc(s.title)}</div><div class="why">${esc(s.why)}</div>
      ${s.score !== null && s.score !== undefined ? `<div class="score"><div class="bar good"><span style="width:${Math.max(3, s.score * 100)}%"></span></div>${esc(s.scoreLabel)}</div>` : ''}</button>`).join('')}</div>`;
  }
  el.innerHTML = `
    <div class="card"><h3>Suggested analyses</h3><p class="muted" style="margin:0">AutoEDA scored every pair of columns (Pearson r for numeric pairs, η² for category→numeric, Cramér's V for category pairs) and ranked the most informative ones. Pick one to generate its chart.</p></div>
    <div class="grid-2">
      <div>${html}</div>
      <div class="card sticky"><h3 id="viewerTitle"></h3><p class="muted" id="viewerWhy" style="margin-top:0"></p>
        <div id="viewerBody"></div>
        <div class="viewer-actions" id="viewerActions"></div></div>
    </div>`;
  $$('.sug', el).forEach(b => b.addEventListener('click', () => showSuggestion(+b.dataset.i)));
  showSuggestion(state.activeSuggestion);
}
function showSuggestion(i) {
  const s = getSuggestions()[i];
  if (!s) return;
  state.activeSuggestion = i;
  $$('.sug').forEach(b => b.classList.toggle('active', +b.dataset.i === i));
  $('#viewerTitle').textContent = s.title;
  $('#viewerWhy').textContent = s.why;
  const body = $('#viewerBody'), actions = $('#viewerActions');
  if (s.kind === 'heatmap') {
    destroyChart('viewerChart');
    body.innerHTML = heatmapHTML();
    actions.innerHTML = '';
    $$('td[data-x]', body).forEach(td => td.addEventListener('click', () => openInBuilder({ type: 'scatter', x: td.dataset.x, y: td.dataset.y })));
    return;
  }
  body.innerHTML = '<div class="chart-box tall" id="viewerChart"></div><p class="chart-note" id="viewerNote"></p>';
  drawSpec('viewerChart', 'viewerNote', s.spec);
  actions.innerHTML = '<button class="btn small ghost" id="toBuilder">Customise in Chart Builder</button>';
  $('#toBuilder').addEventListener('click', () => openInBuilder(s.spec));
}
function heatmapHTML() {
  const cols = analysableNumeric(state.profile).slice(0, 15);
  let h = '<div class="heatmap-wrap"><table class="heatmap"><thead><tr><th></th>' + cols.map(c => `<th title="${esc(c.name)}">${esc(trunc(c.name, 10))}</th>`).join('') + '</tr></thead><tbody>';
  for (const a of cols) {
    h += `<tr><th title="${esc(a.name)}">${esc(trunc(a.name, 16))}</th>`;
    for (const b of cols) {
      const r = a === b ? 1 : pearson(a.aligned, b.aligned);
      if (Number.isNaN(r)) { h += '<td style="background:#f3f4f6">–</td>'; continue; }
      const alpha = Math.abs(r).toFixed(2);
      const bg = r >= 0 ? `rgba(79,70,229,${alpha})` : `rgba(239,68,68,${alpha})`;
      const fg = Math.abs(r) > 0.5 ? '#fff' : '#1d2433';
      h += a === b ? `<td style="background:${bg};color:${fg};cursor:default">1.00</td>`
        : `<td data-x="${esc(a.name)}" data-y="${esc(b.name)}" style="background:${bg};color:${fg}" title="${esc(a.name)} × ${esc(b.name)}: r = ${r.toFixed(3)} (${corrWord(r)})">${r.toFixed(2)}</td>`;
    }
    h += '</tr>';
  }
  return h + '</tbody></table></div><p class="chart-note"><span style="color:#4f46e5">■</span> positive · <span style="color:#ef4444">■</span> negative · darker = stronger. Click a cell to plot the pair.</p>';
}

// ---------- Chart builder ----------
function openInBuilder(spec) {
  state.builder = { type: spec.type, x: spec.x, y: spec.y || '', agg: spec.agg || 'count', bins: spec.bins || 20 };
  state.dirty.add('builder');
  switchTab('builder');
}
const CHART_TYPES = { bar: 'Bar chart', line: 'Line chart', scatter: 'Scatter plot', hist: 'Histogram', pie: 'Pie / doughnut', stacked: 'Stacked bar' };
function renderBuilder() {
  const P = state.profile;
  const b = state.builder;
  if (!P.byName[b.x]) {
    const firstCat = P.cols.find(c => c.type === 'categorical') || P.cols.find(c => !c.idLike) || P.cols[0];
    b.x = firstCat.name;
  }
  if (b.y && !P.byName[b.y]) b.y = '';
  const colOpts = (sel, none) => (none ? `<option value="">${none}</option>` : '') + P.cols.map(c => `<option value="${esc(c.name)}" ${c.name === sel ? 'selected' : ''}>${esc(c.name)} · ${TYPE_META[c.type].label}</option>`).join('');
  const el = $('#tab-builder');
  el.innerHTML = `
    <div class="card"><h3>Chart builder</h3><p class="muted" style="margin-top:0">Pick any combination of columns. The chart updates instantly.</p>
      <div class="builder-controls">
        <label>Chart type<select id="bType">${Object.entries(CHART_TYPES).map(([k, v]) => `<option value="${k}" ${k === b.type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label id="lx"><span id="lxText">X axis</span><select id="bX">${colOpts(b.x)}</select></label>
        <label id="ly"><span id="lyText">Y axis</span><select id="bY">${colOpts(b.y, '(none)')}</select></label>
        <label id="lagg">Aggregation<select id="bAgg">${Object.entries(AGG_LABEL).map(([k, v]) => `<option value="${k}" ${k === b.agg ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label id="lbins">Bins<input type="number" id="bBins" min="3" max="100" value="${b.bins}"></label>
      </div>
      <div class="hint" id="bHint"></div>
    </div>
    <div class="card"><div class="chart-box tall" id="builderChart"></div><p class="chart-note" id="builderNote"></p></div>`;
  const update = () => {
    b.type = $('#bType').value; b.x = $('#bX').value; b.y = $('#bY').value; b.agg = $('#bAgg').value; b.bins = +$('#bBins').value || 20;
    const t = b.type;
    $('#ly').classList.toggle('hidden', t === 'hist');
    $('#lagg').classList.toggle('hidden', t === 'hist' || t === 'scatter' || t === 'stacked');
    $('#lbins').classList.toggle('hidden', t !== 'hist');
    $('#lxText').textContent = t === 'pie' ? 'Slices (category)' : t === 'hist' ? 'Numeric column' : t === 'stacked' ? 'X axis (category)' : 'X axis';
    $('#lyText').textContent = t === 'stacked' ? 'Stack by (category)' : t === 'scatter' ? 'Y axis (numeric)' : 'Value (Y)';
    $('#bY option[value=""]').textContent = (t === 'scatter' || t === 'stacked') ? '(choose a column)' : '(none — count rows)';
    $('#bHint').innerHTML = {
      bar: 'Bar: groups rows by X and shows the count, or an aggregate of a numeric Y. Numeric X with many values is binned; dates are grouped by day/month/year.',
      line: 'Line: best for an ordered X such as dates or numbers — shows trends.',
      scatter: 'Scatter: two numeric columns, with a linear trend line and Pearson r.',
      hist: 'Histogram: the distribution of one numeric column.',
      pie: 'Pie: share of each category (count or sum).',
      stacked: 'Stacked bar: how one categorical column breaks down within another.',
    }[t];
    drawSpec('builderChart', 'builderNote', b);
  };
  $$('#tab-builder select, #tab-builder input').forEach(i => i.addEventListener('change', update));
  update();
}

// ---------- Data table ----------
function renderTable() {
  const t = state.table;
  const el = $('#tab-table');
  el.innerHTML = `
    <div class="card">
      <div class="table-controls">
        <input type="search" id="tSearch" placeholder="Search all columns…" value="${esc(t.q)}">
        <label class="muted">Rows per page <select id="tSize">${[10, 25, 50, 100].map(n => `<option ${n === t.size ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
      <div class="table-wrap" id="tBody"></div>
      <div class="pager" id="tPager"></div>
    </div>`;
  let timer;
  $('#tSearch').addEventListener('input', e => { clearTimeout(timer); timer = setTimeout(() => { t.q = e.target.value; t.page = 0; updateTableBody(); }, 200); });
  $('#tSize').addEventListener('change', e => { t.size = +e.target.value; t.page = 0; updateTableBody(); });
  updateTableBody();
}
function updateTableBody() {
  const P = state.profile, t = state.table;
  let idx = Array.from({ length: P.n }, (_, i) => i);
  if (t.q) {
    const q = t.q.toLowerCase();
    idx = idx.filter(i => state.columns.some(c => { const v = state.data[c][i]; return v !== null && v.toLowerCase().includes(q); }));
  }
  if (t.sort && P.byName[t.sort]) {
    const c = P.byName[t.sort], v = state.data[c.name], d = t.dir;
    if (c.type === 'numeric') idx.sort((a, b) => { const x = c.aligned[a], y = c.aligned[b]; if (Number.isNaN(x)) return 1; if (Number.isNaN(y)) return -1; return (x - y) * d; });
    else if (c.type === 'datetime') { const k = idx.map(i => toDate(v[i])); const m = new Map(idx.map((i, j) => [i, k[j]])); idx.sort((a, b) => { const x = m.get(a), y = m.get(b); if (x === null) return 1; if (y === null) return -1; return (x - y) * d; }); }
    else idx.sort((a, b) => { const x = v[a], y = v[b]; if (x === null) return 1; if (y === null) return -1; return x.localeCompare(y) * d; });
  }
  const pages = Math.max(1, Math.ceil(idx.length / t.size));
  t.page = Math.min(t.page, pages - 1);
  const slice = idx.slice(t.page * t.size, (t.page + 1) * t.size);
  $('#tBody').innerHTML = `<table class="data data-grid"><thead><tr><th>#</th>${state.columns.map(c => `<th data-col="${esc(c)}" title="Sort by ${esc(c)}">${esc(c)} ${t.sort === c ? (t.dir > 0 ? '▲' : '▼') : ''}<br><span class="badge t-${P.byName[c].type}" style="margin-top:3px">${TYPE_META[P.byName[c].type].label}</span></th>`).join('')}</tr></thead>
    <tbody>${slice.map(i => `<tr><td class="rownum">${i + 1}</td>${state.columns.map(c => { const v = state.data[c][i]; return v === null ? '<td class="na">null</td>' : `<td title="${esc(v)}">${esc(v)}</td>`; }).join('')}</tr>`).join('') || `<tr><td colspan="${state.columns.length + 1}" class="muted">No matching rows.</td></tr>`}</tbody></table>`;
  $$('#tBody th[data-col]').forEach(th => th.addEventListener('click', () => {
    const c = th.dataset.col;
    if (t.sort === c) t.dir = -t.dir; else { t.sort = c; t.dir = 1; }
    updateTableBody();
  }));
  $('#tPager').innerHTML = `<span class="muted">${idx.length.toLocaleString()} row(s)${t.q ? ' match' : ''} · page ${t.page + 1} of ${pages}</span>
    <button class="btn small ghost" id="pFirst" ${t.page === 0 ? 'disabled' : ''}>«</button>
    <button class="btn small ghost" id="pPrev" ${t.page === 0 ? 'disabled' : ''}>‹ Prev</button>
    <button class="btn small ghost" id="pNext" ${t.page >= pages - 1 ? 'disabled' : ''}>Next ›</button>
    <button class="btn small ghost" id="pLast" ${t.page >= pages - 1 ? 'disabled' : ''}>»</button>`;
  const go = p => { t.page = p; updateTableBody(); };
  $('#pFirst').onclick = () => go(0);
  $('#pPrev').onclick = () => go(t.page - 1);
  $('#pNext').onclick = () => go(t.page + 1);
  $('#pLast').onclick = () => go(pages - 1);
}

// ---------------------------------------------------------------------
// Sample dataset (synthetic, deliberately messy)
// ---------------------------------------------------------------------
function sampleCSV() {
  let seed = 42;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const normal = (m, s) => { const u = rnd() || 1e-9, v = rnd(); return m + s * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const depts = ['Engineering', 'Sales', 'Marketing', 'HR', 'Finance'];
  const base = { Engineering: 85000, Sales: 60000, Marketing: 62000, HR: 52000, Finance: 72000 };
  const genders = ['Male', 'Female', 'Male', 'Female', 'male', 'Female ', 'FEMALE', 'Male'];
  const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
  const rows = [['employee_id', 'age', 'gender', 'department', 'years_experience', 'salary', 'performance_rating', 'join_date', 'remote', 'city', 'satisfaction_score', 'notes']];
  for (let i = 1; i <= 400; i++) {
    const age = Math.max(21, Math.round(normal(36, 8)));
    const exp = Math.max(0, Math.round(age - 22 - rnd() * 6));
    const d = pick(depts);
    let salary = Math.round(base[d] * (1 + exp * 0.035) * Math.exp(normal(0, 0.15)));
    if (rnd() < 0.012) salary *= 4;
    const rating = Math.min(5, Math.max(1, Math.round(normal(3.4, 0.9))));
    const remote = rnd() < 0.35 ? 'Yes' : 'No';
    const year = 2024 - Math.min(exp, 14) + Math.floor(rnd() * 2);
    const join = `${year}-${String(1 + Math.floor(rnd() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}`;
    const sat = Math.min(10, Math.max(0, rating * 1.5 + (remote === 'Yes' ? 1 : 0) + normal(0.5, 1.1))).toFixed(1);
    rows.push([
      i, rnd() < 0.06 ? '' : age, pick(genders), d,
      rnd() < 0.01 ? 'ten' : exp,
      rnd() < 0.08 ? '' : salary,
      rnd() < 0.12 ? 'NA' : rating,
      join, remote, rnd() < 0.3 ? '' : pick(cities), sat, '',
    ]);
  }
  for (let k = 0; k < 6; k++) rows.push([...rows[1 + Math.floor(rnd() * 400)]]);
  return Papa.unparse(rows);
}

// ---------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------
function init() {
  if (!window.Papa || !window.Chart || !window.JSZip) {
    showError('Could not load the required libraries (PapaParse, Chart.js, JSZip). Check your internet connection and reload.');
    return;
  }
  const dz = $('#dropZone'), fi = $('#fileInput');
  fi.addEventListener('change', () => { handleFile(fi.files[0]); fi.value = ''; });
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', e => handleFile(e.dataTransfer.files[0]));
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());

  $('#zipLoad').addEventListener('click', async () => {
    const entry = state.zipEntries?.[+$('#zipSelect').value];
    if (!entry) return;
    showLoading(true);
    try { loadFromText(await entry.async('string'), entry.name.split('/').pop()); $('#zipPicker').classList.add('hidden'); }
    catch (e) { showError(e.message); }
    finally { showLoading(false); }
  });
  $('#btnSample').addEventListener('click', () => {
    hideError();
    try { loadFromText(sampleCSV(), 'sample_employees.csv'); } catch (e) { showError(e.message); }
  });
  $$('#tabs button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $('#btnDownload').addEventListener('click', downloadCSV);
  $('#btnReset').addEventListener('click', resetToOriginal);
  $('#btnNew').addEventListener('click', () => {
    if (state.log.length && !confirm('Start over with a new dataset? Unsaved cleaning steps will be lost (download the cleaned CSV first if you need it).')) return;
    for (const id of [...state.charts.keys()]) destroyChart(id);
    state.profile = null;
    $('#appView').classList.add('hidden');
    $('#topActions').classList.add('hidden');
    $('#uploadView').classList.remove('hidden');
    $('#zipPicker').classList.add('hidden');
    hideError();
  });
}
document.addEventListener('DOMContentLoaded', init);
