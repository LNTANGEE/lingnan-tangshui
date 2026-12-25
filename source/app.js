const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => { const n = Number(v || 0); return String(Number(n.toFixed(Math.abs(n) > 0 && Math.abs(n) < 0.1 ? 4 : 2))); };
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
const HOUR = 36e5, TZ = 'Asia/Shanghai';
const when = (t) => new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t));
const day = (t) => new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric' }).format(new Date(t));

let S = { cats: [], recipes: [], items: [], settings: [], materials: [], batches: [] };
let me = { email: '', role: '' };
let tab = 'today', busy = false, loadedAt = 0;
let prep = null;                       // 正在备的料
let stockFilter = 'all', stockQ = '', counting = null, recipeCat = null, editing = null, sheetSubmit = null;

/* ---------- 换算与判断 ---------- */
const UNITS = { g: ['w', 1], 克: ['w', 1], kg: ['w', 1000], 公斤: ['w', 1000], 千克: ['w', 1000], 斤: ['w', 500], 两: ['w', 50], ml: ['v', 1], 毫升: ['v', 1], l: ['v', 1000], 升: ['v', 1000] };
const uinfo = (u) => UNITS[String(u || '').trim().toLowerCase()];
function convert(q, from, to) {
  if (String(from).trim() === String(to).trim()) return q;
  const a = uinfo(from), b = uinfo(to);
  return a && b && a[0] === b[0] ? q * a[1] / b[1] : null;
}
const key = (s) => String(s || '').replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();
const matOf = (name) => S.materials.find((m) => key(m.name) === key(name) || (m.aliases || []).some((a) => key(a) === key(name)));
const mat = (id) => S.materials.find((m) => m.id === id);
const recipe = (id) => S.recipes.find((r) => String(r.id) === String(id));
const itemsOf = (id) => S.items.filter((i) => String(i.recipe_id) === String(id)).sort((a, b) => a.sort_order - b.sort_order);
const shelfOf = (id) => { const s = S.settings.find((x) => x.recipe_id === String(id)); return s ? num(s.shelf_days) : 0; };
const isOwner = () => me.role === 'owner';

const STOCK = { none: '没有了', low: '要补货', ok: '够用', new: '还没盘点', off: '不管库存' };
function stockState(m) {
  if (!m.track) return 'off';
  if (!m.counted) return 'new';
  if (num(m.qty) <= 0) return 'none';
  return num(m.qty) <= num(m.low_level) ? 'low' : 'ok';
}
const RANK = { none: 0, low: 1, new: 2, ok: 3, off: 4 };
const inPacks = (m, q) => num(m.pack_size) > 0 && m.pack_name ? `${fmt(q / num(m.pack_size))} ${m.pack_name}` : '';
function restock(m) {
  const need = Math.max(num(m.target_level), num(m.low_level)) - Math.max(num(m.qty), 0);
  if (need <= 0) return '';
  if (num(m.pack_size) > 0 && m.pack_name) { const p = Math.ceil(need / num(m.pack_size) - 1e-9); return `${p} ${m.pack_name}（${fmt(p * num(m.pack_size))} ${m.unit}）`; }
  return `${fmt(need)} ${m.unit}`;
}
const needBuy = () => S.materials.filter((m) => ['none', 'low'].includes(stockState(m))).sort((a, b) => RANK[stockState(a)] - RANK[stockState(b)]);

function life(b) {
  const h = (new Date(b.expires_at) - Date.now()) / HOUR;
  if (h <= 0) return { k: 'bad', t: '已过期 ' + span(-h) };
  return { k: h <= 24 ? 'warn' : 'good', t: '还有 ' + span(h) };
}
const span = (h) => h < 1 ? '不到 1 小时' : h < 24 ? `${Math.floor(h)} 小时` : `${Math.floor(h / 24)} 天${Math.floor(h % 24) ? ` ${Math.floor(h % 24)} 小时` : ''}`;
const live = () => S.batches.filter((b) => num(b.portions_left) > 0).sort((a, b) => new Date(a.expires_at) - new Date(b.expires_at));

/* ---------- 提示、弹层 ---------- */
let toastT;
function toast(msg, bad) { const t = $('toast'); t.textContent = msg; if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => { t.className = ''; if (t.hidePopover && t.matches(':popover-open')) t.hidePopover(); }, bad ? 6000 : 2600); }
function sheet(title, body, okText, onOk, danger) {
  sheetSubmit = onOk || null;
  $('sheet').innerHTML = `<form class="sheet" id="sheetForm"><div class="sheet-h"><h2>${esc(title)}</h2><button type="button" class="x" data-a="close" aria-label="关闭">×</button></div><div class="sheet-b">${body}</div>
    <div class="sheet-f"><button type="button" class="btn ghost" data-a="close">${onOk ? '取消' : '关闭'}</button>${onOk ? `<button class="btn ${danger ? 'danger' : 'main'}">${esc(okText)}</button>` : ''}</div></form>`;
  if (!$('sheet').open) $('sheet').showModal();
}
const closeSheet = () => { sheetSubmit = null; if ($('sheet').open) $('sheet').close(); };
const friendly = (m) => /Failed to fetch|NetworkError|Load failed/i.test(m) ? '网络不通，这次没有保存，请稍后再试' : /duplicate key/.test(m) ? '已经有同名的了' : /row-level security|permission denied/i.test(m) ? '这个账号没有权限' : m;
async function run(fn, done, keep) {
  if (busy) return; busy = true; document.body.classList.add('busy');
  try { await fn(); await reload(); if (!keep) closeSheet(); if (done) toast(done); render(); return true; }
  catch (e) { toast(friendly(e.message), true); return false; }
  finally { busy = false; document.body.classList.remove('busy'); }
}
async function reload() { S = await db.load(); loadedAt = Date.now(); }
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('已复制，可以直接粘贴到微信'); }
  catch { sheet('长按复制', `<textarea rows="12" readonly>${esc(text)}</textarea>`); }
}

/* ---------- 今日 ---------- */
function vToday() {
  const L = live(), bad = L.filter((b) => life(b).k === 'bad'), warn = L.filter((b) => life(b).k === 'warn');
  const buy = needBuy(), fresh = S.materials.filter((m) => stockState(m) === 'new');
  const groups = {};
  L.filter((b) => life(b).k !== 'bad').forEach((b) => (groups[b.recipe_id] ||= []).push(b));
  const today = S.batches.filter((b) => day(b.made_at) === day(Date.now()));
  const alerts = [
    ...bad.map((b) => `<button class="alert bad" data-a="use" data-id="${b.id}"><b>${esc(b.recipe_name)} ${life(b).t}</b><span>还有 ${fmt(b.portions_left)} 份没处理，点这里报废</span></button>`),
    ...warn.map((b) => `<button class="alert warn" data-a="use" data-id="${b.id}"><b>${esc(b.recipe_name)} 快到期，${life(b).t}</b><span>剩 ${fmt(b.portions_left)} 份，先用这批</span></button>`),
    buy.length ? `<button class="alert warn" data-a="goStock" data-f="buy"><b>${buy.length} 种原料要补</b><span>${esc(buy.slice(0, 5).map((m) => m.name).join('、'))}${buy.length > 5 ? ' 等' : ''}</span></button>` : '',
    fresh.length ? `<button class="alert info" data-a="goStock" data-f="new"><b>${fresh.length} 种原料还没盘点</b><span>盘点一次以后，备料才会自动扣库存</span></button>` : '',
  ].filter(Boolean);
  return `<div class="head"><h1>${new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, month: 'long', day: 'numeric', weekday: 'long' }).format(new Date())}</h1><button class="btn main" data-a="tab" data-t="prep">开始备料</button></div>
  ${alerts.length ? `<div class="alerts">${alerts.join('')}</div>` : S.batches.length || S.materials.length ? '<p class="calm">没有快到期的成品，原料也够用。</p>' : ''}
  <div class="cols"><section><h2>现在还剩</h2>${Object.keys(groups).length ? `<ul class="list">${Object.values(groups).map((g) => `<li><button class="row" data-a="tab" data-t="done"><span class="grow"><b>${esc(g[0].recipe_name)}</b><small>最早一批${life(g[0]).t}</small></span><span class="big">${fmt(g.reduce((s, b) => s + num(b.portions_left), 0))}<i>份</i></span></button></li>`).join('')}</ul>` : empty('现在没有可用的成品。备完料会显示在这里。')}</section>
  <section><h2>今天备了</h2>${today.length ? `<ul class="list">${today.map((b) => `<li class="row"><span class="grow"><b>${esc(b.recipe_name)}</b><small>${when(b.made_at)}${b.created_by ? '，' + esc(b.created_by) : ''}</small></span><span class="big">${fmt(b.portions_made)}<i>份</i></span></li>`).join('')}</ul>` : empty('今天还没有备料记录。')}</section></div>`;
}
const empty = (t) => `<p class="empty">${t}</p>`;

/* ---------- 备料 ---------- */
function startPrep(id) {
  const r = recipe(id);
  prep = { id: uuid(), recipe_id: String(r.id), mode: 'base', value: '', by: '', extras: [], shelf: shelfOf(r.id) || '', note: '' };
}
function prepCalc() {
  const r = recipe(prep.recipe_id), its = itemsOf(r.id), base = num(r.base_amount), std = num(r.yield_per_batch), v = num(prep.value);
  let ratio = 0, input = '';
  if (v > 0) {
    if (prep.mode === 'base') { ratio = base > 0 ? v / base : 0; input = `${r.base_name} ${fmt(v)}`; }
    else if (prep.mode === 'portion') { ratio = std > 0 ? v / std : 0; input = `${fmt(v)} 份`; }
    else { const it = its[prep.by === '' ? 0 : prep.by]; ratio = it && num(it.amount) > 0 ? v / num(it.amount) : 0; input = it ? `${it.item_name} ${fmt(v)} ${it.unit}` : ''; }
  }
  const lines = [...its.map((i) => ({ item_name: i.item_name, unit: i.unit, note: i.note, std: num(i.amount), amount: num(i.amount) * ratio, extra: false })),
    ...prep.extras.map((e, i) => ({ ...e, extra: true, xi: i }))];
  const used = {};
  lines.forEach((l) => {
    const m = matOf(l.item_name); l.m = m;
    if (!m || !m.track) return;
    l.deduct = convert(l.amount, l.unit, m.unit);
    if (l.deduct === null) return;
    used[m.id] = (used[m.id] || 0) + l.deduct;
    if (m.counted) l.short = used[m.id] - num(m.qty);
  });
  // 按现有库存最多能做几份
  let max = Infinity;
  const per = {};
  its.forEach((i) => { const m = matOf(i.item_name); if (!m || !m.track || !m.counted) return; const d = convert(num(i.amount), i.unit, m.unit); if (d > 0) per[m.id] = (per[m.id] || 0) + d; });
  Object.entries(per).forEach(([id, d]) => (max = Math.min(max, Math.max(0, num(mat(id).qty)) / d)));
  return { r, its, ratio, input, lines, portions: std * ratio, max: max === Infinity || !std ? null : Math.floor(max * std + 1e-9) };
}
function vPrep() {
  if (!prep || !recipe(prep.recipe_id)) {
    prep = null;
    if (!S.recipes.length) return `<div class="head"><h1>备料</h1></div>${empty('还没有配方。')}`;
    return `<div class="head"><h1>备哪一样</h1></div>${S.cats.map((c) => { const l = S.recipes.filter((r) => String(r.category_id) === String(c.id)); return l.length ? `<h2>${esc(c.name)}</h2><div class="pick">${l.map((r) => { const left = live().filter((b) => b.recipe_id === String(r.id) && life(b).k !== 'bad').reduce((s, b) => s + num(b.portions_left), 0); return `<button data-a="pickRecipe" data-id="${esc(r.id)}"><b>${esc(r.name)}</b><small>${left ? `还剩 ${fmt(left)} 份` : '没有存货'}</small></button>`; }).join('')}</div>` : ''; }).join('')}`;
  }
  const { r, its } = prepCalc();
  const modes = [['base', `按${r.base_name || '基准量'}`], ...(num(r.yield_per_batch) > 0 ? [['portion', '按份数']] : []), ['item', '按手上的料']];
  return `<div class="head"><button class="btn ghost" data-a="leavePrep">返回</button><h1>${esc(r.name)}</h1></div>
  <div class="cols prep"><section class="panel">
    <div class="seg">${modes.map(([k, t]) => `<button data-a="mode" data-m="${k}" aria-pressed="${prep.mode === k}">${esc(t)}</button>`).join('')}</div>
    ${prep.mode === 'item' ? `<label>用哪种料来算<select data-i="by">${its.map((i, n) => `<option value="${n}" ${n === num(prep.by) ? 'selected' : ''}>${esc(i.item_name)}（标准 ${fmt(i.amount)} ${esc(i.unit)}）</option>`).join('')}</select></label>` : ''}
    <label>${prep.mode === 'base' ? `今天放多少${esc(r.base_name)}（标准 ${fmt(r.base_amount)}，${num(r.yield_per_batch) ? `出 ${fmt(r.yield_per_batch)} 份` : '没填出几份'}）` : prep.mode === 'portion' ? `今天做几份（标准一锅 ${fmt(r.yield_per_batch)} 份）` : '这种料有多少'}
      <input class="hero" type="number" inputmode="decimal" step="any" min="0" data-i="value" value="${esc(prep.value)}" placeholder="输入数量" /></label>
    <div class="quick">${[0.5, 1, 2, 3].map((k) => `<button data-a="times" data-k="${k}">${k === 0.5 ? '半锅' : k + ' 锅'}</button>`).join('')}</div>
    <div id="prepMax"></div>
  </section><section id="prepOut"></section></div>`;
}
function paintPrep() {
  const box = $('prepOut'); if (!box) return;
  const c = prepCalc();
  $('prepMax').innerHTML = c.max !== null ? `<p class="hint">按现在的库存，最多能做 ${fmt(c.max)} 份。</p>` : '';
  if (!c.ratio) { box.innerHTML = empty('输入数量后，这里会列出每种料要放多少。') + steps(c.r); return; }
  const shorts = c.lines.filter((l) => l.short > 0.001);
  box.innerHTML = `<div class="sum"><span>${c.portions ? `约 <b>${fmt(c.portions)}</b> 份` : '这个配方没填出几份'}</span><span>标准的 <b>${fmt(c.ratio)}</b> 倍</span></div>
  <table><thead><tr><th>配料</th><th class="r">今天要放</th></tr></thead><tbody>${c.lines.map((l) => `<tr><td><b>${esc(l.item_name)}</b>${l.extra ? '<small>今天另加 <button class="link" data-a="delExtra" data-n="' + l.xi + '">去掉</button></small>' : ''}${l.note ? `<small>${esc(l.note)}</small>` : ''}
    ${l.short > 0.001 ? `<small class="t-bad">库存差 ${fmt(l.short)} ${esc(l.m.unit)}</small>` : l.m && l.m.track && l.deduct === null ? `<small class="t-warn">仓库按 ${esc(l.m.unit)} 记，换算不了，不会扣库存</small>` : ''}</td><td class="r amt">${fmt(l.amount)} <i>${esc(l.unit)}</i></td></tr>`).join('')}</tbody></table>
  <div class="btns"><button class="btn ghost" data-a="addExtra">+ 今天另外加料</button><button class="btn ghost" data-a="copyPrep">复制清单</button></div>
  ${shorts.length ? `<p class="note warn">${esc(shorts.map((l) => l.item_name).join('、'))}账面不够。确定手上够的话可以照做，之后盘点一下。</p>` : ''}
  <button class="btn main wide" data-a="finish">备好了，记下来</button>${steps(c.r)}`;
}
function finishSheet() {
  const c = prepCalc(), made = c.portions ? fmt(c.portions) : '';
  sheet('记下这批 ' + c.r.name, `<label>实际做出几份<input type="number" inputmode="decimal" step="any" min="0.01" name="made" value="${esc(made)}" required /></label>
    <fieldset><legend>能放几天</legend><div class="chips">${[1, 2, 3, 4, 5, 7].map((d) => `<label><input type="radio" name="days" value="${d}" ${num(prep.shelf) === d ? 'checked' : ''} /><span>${d} 天</span></label>`).join('')}<label><input type="radio" name="days" value="x" ${prep.shelf && ![1, 2, 3, 4, 5, 7].includes(num(prep.shelf)) ? 'checked' : ''} /><span>其他</span></label></div></fieldset>
    <label id="otherDays" ${prep.shelf && ![1, 2, 3, 4, 5, 7].includes(num(prep.shelf)) ? '' : 'hidden'}>天数<input type="number" inputmode="decimal" step="any" min="0.1" max="365" name="other" value="${esc(prep.shelf)}" /></label>
    <label>备注（可以不填）<input name="note" maxlength="100" placeholder="例如：这锅偏甜" /></label>
    <p class="hint">从现在开始算保质期，剩 24 小时会提醒。原料库存会自动扣掉，天数下次会记住。</p>`, '记下来', async (f) => {
    const days = f.days.value === 'x' ? num(f.other.value) : num(f.days.value), qty = num(f.made.value);
    if (!(qty > 0)) return toast('请填做出几份', true);
    if (!(days > 0)) return toast('请选能放几天', true);
    const p = { id: prep.id, recipe_id: prep.recipe_id, recipe_name: c.r.name, input_text: c.input, ratio: c.ratio, portions_planned: c.portions, portions_made: qty, shelf_days: days, made_at: new Date().toISOString(), note: f.note.value.trim(),
      items: c.lines.map((l) => ({ item_name: l.item_name, amount: Number(l.amount.toFixed(4)), unit: l.unit, extra: l.extra, material_id: l.m && l.deduct > 0 ? l.m.id : null, deduct: l.m && l.deduct > 0 ? Number(l.deduct.toFixed(4)) : 0 })) };
    await run(async () => { await db.makeBatch(p); prep = null; tab = 'done'; }, `已记下 ${fmt(qty)} 份`);
  });
}
const steps = (r) => r.making_steps ? `<section class="steps"><h3>制作流程</h3><p>${esc(r.making_steps)}</p></section>` : '';
const prepText = () => { const c = prepCalc(); return [`【${c.r.name}】备料清单`, `今天：${c.input}`, ...(c.portions ? [`约 ${fmt(c.portions)} 份`] : []), '', ...c.lines.map((l) => `${l.item_name}：${fmt(l.amount)} ${l.unit}${l.extra ? '（另加）' : ''}`), ...(c.r.making_steps ? ['', '制作流程：', c.r.making_steps] : [])].join('\n'); };

/* ---------- 成品 ---------- */
function vDone() {
  const L = live(), past = S.batches.filter((b) => num(b.portions_left) <= 0).slice(0, 30);
  return `<div class="head"><h1>成品</h1></div>${L.length ? `<ul class="batches">${L.map((b) => { const f = life(b), pct = Math.min(100, num(b.portions_left) / num(b.portions_made) * 100); return `<li class="batch ${f.k}"><div class="row"><span class="grow"><b>${esc(b.recipe_name)}</b><small>${when(b.made_at)} 做，${when(b.expires_at)} 到期</small></span><span class="tag ${f.k}">${f.t}</span></div>
    <div class="left"><span class="big">${fmt(b.portions_left)}<i>份</i></span><small>共做 ${fmt(b.portions_made)} 份</small><div class="bar"><span style="width:${pct}%"></span></div></div>${b.note ? `<small>${esc(b.note)}</small>` : ''}
    <div class="btns"><button class="btn ${f.k === 'bad' ? 'danger' : 'main'}" data-a="use" data-id="${b.id}">${f.k === 'bad' ? '报废' : '改剩余'}</button><button class="btn ghost" data-a="batchInfo" data-id="${b.id}">用料</button></div></li>`; }).join('')}</ul>` : empty('没有剩余的成品。')}
  ${past.length ? `<details><summary>最近 30 天已用完的（${past.length}）</summary><ul class="list">${past.map((b) => `<li><button class="row" data-a="batchInfo" data-id="${b.id}"><span class="grow"><b>${esc(b.recipe_name)}</b><small>${when(b.made_at)}</small></span><span>${fmt(b.portions_made)} 份</span></button></li>`).join('')}</ul></details>` : ''}`;
}
function useSheet(id) {
  const b = S.batches.find((x) => x.id === id); if (!b) return;
  const bad = life(b).k === 'bad', o = (v, t, on) => `<label><input type="radio" name="kind" value="${v}" ${on ? 'checked' : ''} /><span>${t}</span></label>`;
  sheet(b.recipe_name, `<p>现在记着还剩 <b>${fmt(b.portions_left)}</b> 份。</p><fieldset><legend>要记什么</legend><div class="chips">${o('count', '还剩几份', !bad)}${o('use', '卖出几份')}${o('waste', '报废几份', bad)}</div></fieldset>
    <label>份数<input class="hero" type="number" inputmode="decimal" step="any" min="0" name="qty" value="${bad ? fmt(b.portions_left) : ''}" required /></label>`, '保存', async (f) => {
    if (f.qty.value === '') return toast('请填份数', true);
    await run(() => db.batchChange(id, f.kind.value, num(f.qty.value)), '已更新');
  }, bad);
}
function batchInfo(id) {
  const b = S.batches.find((x) => x.id === id); if (!b) return;
  const can = num(b.portions_left) === num(b.portions_made);
  sheet(b.recipe_name, `<p class="hint">${when(b.made_at)}${b.created_by ? '，' + esc(b.created_by) : ''}<br>${esc(b.input_text)}，做了 ${fmt(b.portions_made)} 份</p><table><tbody>${b.items.map((i) => `<tr><td>${esc(i.item_name)}${i.extra ? '<small>另加</small>' : ''}</td><td class="r amt">${fmt(i.amount)} <i>${esc(i.unit)}</i></td></tr>`).join('')}</tbody></table>${can ? `<button type="button" class="btn danger wide" data-a="cancelBatch" data-id="${b.id}">记错了，撤销这批</button>` : ''}`);
}

/* ---------- 仓库 ---------- */
function missingNames() {
  const seen = {};
  S.items.forEach((i) => { const k = key(i.item_name); if (k && !seen[k] && !matOf(i.item_name)) seen[k] = { name: i.item_name.trim(), unit: (i.unit || 'g').trim() }; });
  return Object.values(seen);
}
function vStock() {
  const miss = missingNames(), cnt = (f) => S.materials.filter((m) => pass(m, f)).length;
  if (counting) return `<div class="head"><button class="btn ghost" data-a="stopCount">返回</button><h1>盘点</h1></div><p class="hint">按实际数量填，没盘到的留空，不会改动。</p>
    <ul class="list">${counting.ids.map(mat).filter(Boolean).map((m) => `<li class="row count"><span class="grow"><b>${esc(m.name)}</b><small>${m.counted ? `账面 ${fmt(m.qty)} ${esc(m.unit)}` : '还没盘点'}</small></span><span class="qty"><input type="number" inputmode="decimal" step="any" min="0" data-i="count" data-id="${m.id}" value="${esc(counting.v[m.id] ?? '')}" aria-label="${esc(m.name)}实际数量" />${unitPick(m, 'data-i="countUnit" data-id="' + m.id + '"', counting.u[m.id])}</span></li>`).join('')}</ul>
    <div class="sticky"><button class="btn main wide" data-a="saveCount">保存盘点</button></div>`;
  const q = key(stockQ);
  const L = S.materials.filter((m) => pass(m, stockFilter) && (!q || key(m.name).includes(q))).sort((a, b) => RANK[stockState(a)] - RANK[stockState(b)] || a.name.localeCompare(b.name, 'zh'));
  const F = [['all', '全部'], ['buy', '要补'], ['ok', '够用'], ['new', '没盘点']];
  return `<div class="head"><h1>仓库</h1><div class="btns"><button class="btn ghost" data-a="startCount">盘点</button><button class="btn main" data-a="stockIn">入库</button></div></div>
  ${miss.length ? `<button class="alert info" data-a="importMats"><b>配方里有 ${miss.length} 种料还没建到仓库</b><span>${esc(miss.slice(0, 6).map((m) => m.name).join('、'))}${miss.length > 6 ? ' 等' : ''}，点这里一次加进来</span></button>` : ''}
  <div class="seg">${F.map(([k, t]) => `<button data-a="filter" data-f="${k}" aria-pressed="${stockFilter === k}">${t} ${cnt(k)}</button>`).join('')}</div>
  ${S.materials.length > 8 ? `<input type="search" data-i="stockQ" value="${esc(stockQ)}" placeholder="找原料" aria-label="找原料" />` : ''}
  <div id="stockList">${stockRows(L)}</div>
  <div class="btns">${needBuy().length ? '<button class="btn ghost" data-a="copyBuy">复制补货清单</button>' : ''}<button class="btn ghost" data-a="editMat">+ 新增原料</button></div>`;
}
const pass = (m, f) => { const s = stockState(m); return f === 'all' || (f === 'buy' ? s === 'none' || s === 'low' : f === 'ok' ? s === 'ok' : s === 'new'); };
const stockRows = (L) => L.length ? `<ul class="list">${L.map((m) => { const s = stockState(m), r = s === 'none' || s === 'low' ? restock(m) : ''; return `<li><button class="row" data-a="matInfo" data-id="${m.id}"><span class="grow"><b>${esc(m.name)}</b><small>${r ? '建议补 ' + esc(r) : m.track && m.counted && inPacks(m, num(m.qty)) ? '约 ' + esc(inPacks(m, num(m.qty))) : ''}</small></span>${m.track && m.counted ? `<span class="amt">${fmt(m.qty)} <i>${esc(m.unit)}</i></span>` : ''}<span class="tag s-${s}">${num(m.qty) < 0 && s === 'none' ? '账不对，请盘点' : STOCK[s]}</span></button></li>`; }).join('')}</ul>` : empty(S.materials.length ? '这一类没有原料。' : '仓库还是空的。');
const unitPick = (m, attr, val) => num(m.pack_size) > 0 && m.pack_name ? `<select ${attr} aria-label="单位"><option value="u" ${val !== 'p' ? 'selected' : ''}>${esc(m.unit)}</option><option value="p" ${val === 'p' ? 'selected' : ''}>${esc(m.pack_name)}</option></select>` : `<i>${esc(m.unit)}</i>`;
const toUnit = (m, q, u) => u === 'p' ? q * num(m.pack_size) : q;
function stockInSheet(id) {
  const L = S.materials.filter((m) => m.track).sort((a, b) => RANK[stockState(a)] - RANK[stockState(b)] || a.name.localeCompare(b.name, 'zh'));
  if (!L.length) return toast('先在仓库里加原料', true);
  const one = id && mat(id);
  sheet(one ? one.name + ' 入库' : '入库', `${one ? '' : '<p class="hint">今天到了什么就填什么，其他留空。</p>'}<ul class="list">${(one ? [one] : L).map((m) => `<li class="row count"><span class="grow"><b>${esc(m.name)}</b><small>${m.counted ? `现有 ${fmt(m.qty)} ${esc(m.unit)}` : '还没盘点'}</small></span><span class="qty"><input type="number" inputmode="decimal" step="any" min="0" name="q_${m.id}" aria-label="${esc(m.name)}入库数量" />${unitPick(m, `name="u_${m.id}"`, 'p')}</span></li>`).join('')}</ul>`, '确认入库', async (f) => {
    const list = (one ? [one] : L).filter((m) => num(f['q_' + m.id].value) > 0).map((m) => ({ material_id: m.id, qty: toUnit(m, num(f['q_' + m.id].value), f['u_' + m.id]?.value) }));
    if (!list.length) return toast('还没有填数量', true);
    await run(() => db.stockChange('in', list), `已入库 ${list.length} 种`);
  });
}
const KIND = { in: '入库', waste: '报损', count: '盘点', prep: '备料用掉', cancel: '撤销退回' };
async function matInfo(id) {
  const m = mat(id); let log = [];
  try { log = await db.stockLog(id); } catch (e) { toast(friendly(e.message), true); }
  sheet(m.name, `<div class="sum"><span><b>${m.track ? (m.counted ? fmt(m.qty) : '未盘点') : '不管库存'}</b> ${m.track && m.counted ? esc(m.unit) : ''}</span><span class="tag s-${stockState(m)}">${STOCK[stockState(m)]}</span></div>
    ${m.last_count_at ? `<p class="hint">上次盘点 ${when(m.last_count_at)}</p>` : ''}
    <div class="btns">${m.track ? `<button type="button" class="btn main" data-a="stockIn" data-id="${id}">入库</button><button type="button" class="btn ghost" data-a="wasteMat" data-id="${id}">报损</button>` : ''}<button type="button" class="btn ghost" data-a="editMat" data-id="${id}">设置</button></div>
    <h3>最近进出</h3>${log.length ? `<table><tbody>${log.map((l) => `<tr><td>${KIND[l.kind] || ''}<small>${when(l.at)} ${esc(l.note || '')}</small></td><td class="r amt">${num(l.delta) > 0 ? '+' : ''}${fmt(l.delta)}<small>剩 ${fmt(l.qty_after)}</small></td></tr>`).join('')}</tbody></table>` : empty('还没有记录。')}`);
}
function matSheet(id) {
  const m = id ? mat(id) : { name: '', unit: 'g', track: true, low_level: '', target_level: '', pack_name: '', pack_size: '', aliases: [] };
  const v = (x) => num(x) ? fmt(x) : '';
  sheet(id ? '设置 ' + m.name : '新增原料', `<div class="two"><label>名称<input name="name" value="${esc(m.name)}" required maxlength="40" /></label><label>单位<input name="unit" value="${esc(m.unit)}" required maxlength="10" ${id && m.counted ? 'readonly' : ''} /></label></div>
    <label class="check"><input type="checkbox" name="track" ${m.track ? 'checked' : ''} /> 要管库存（水这类不用勾）</label>
    <div class="two"><label>少于多少就提醒补<input type="number" inputmode="decimal" step="any" min="0" name="low" value="${v(m.low_level)}" /></label><label>补到多少<input type="number" inputmode="decimal" step="any" min="0" name="target" value="${v(m.target_level)}" /></label></div>
    <div class="two"><label>进货包装（袋、箱、瓶）<input name="pack" value="${esc(m.pack_name)}" maxlength="10" /></label><label>一包装有多少<input type="number" inputmode="decimal" step="any" min="0" name="size" value="${v(m.pack_size)}" /></label></div>
    <label>配方里的其他叫法（用顿号隔开）<input name="aliases" value="${esc((m.aliases || []).join('、'))}" placeholder="例如：小红豆、赤小豆" /></label>
    ${id ? `<button type="button" class="btn danger" data-a="archiveMat" data-id="${id}">从仓库移除</button>` : ''}`, '保存', async (f) => {
    const d = { name: f.name.value.trim(), unit: f.unit.value.trim(), track: f.track.checked, low_level: num(f.low.value), target_level: num(f.target.value), pack_name: f.pack.value.trim(), pack_size: num(f.size.value), aliases: f.aliases.value.split(/[、,，]/).map((s) => s.trim()).filter(Boolean) };
    if (!d.name || !d.unit) return toast('请填名称和单位', true);
    if (id) d.id = id;
    await run(() => db.saveMaterial(d), '已保存');
  });
}
// 水、冰和自己做的半成品（配方名就是它，或写在配方名括号里）默认不管库存
const noStock = (n) => /^(清|热|开|冷|温|凉|饮用|纯净)?水\d*$|^冰块?$/.test(n) || S.recipes.some((r) => key(r.name) === key(n) || key(r.name).includes(`(${key(n)})`));
function importSheet() {
  const L = missingNames();
  sheet('把配方里的料加到仓库', `<p class="hint">不会改动配方。勾上的会管库存。水和自己做的半成品（例如茶胆、糖浆）不用勾。</p><ul class="list">${L.map((m, i) => `<li><label class="row check"><input type="checkbox" name="i${i}" ${noStock(m.name) ? '' : 'checked'} /><b class="grow">${esc(m.name)}</b><i>${esc(m.unit)}</i></label></li>`).join('')}</ul>`, `加入 ${L.length} 种`, (f) => run(() => db.addMaterials(L.map((m, i) => ({ name: m.name, unit: m.unit, track: f['i' + i].checked }))), '已加到仓库，下一步盘点一次'));
}
const buyText = () => [`【补货清单】${new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, month: 'numeric', day: 'numeric' }).format(new Date())}`, ...needBuy().map((m) => `${m.name}：${restock(m) ? '补 ' + restock(m) : '要补'}（现有 ${fmt(Math.max(0, num(m.qty)))} ${m.unit}）`)].join('\n');

/* ---------- 配方 ---------- */
function vRecipe() {
  if (editing) return vEdit();
  if (!S.cats.find((c) => String(c.id) === String(recipeCat))) recipeCat = S.cats[0] ? S.cats[0].id : null;
  const L = S.recipes.filter((r) => String(r.category_id) === String(recipeCat));
  return `<div class="head"><h1>配方</h1>${isOwner() && recipeCat !== null ? '<button class="btn main" data-a="newRecipe">+ 新配方</button>' : ''}</div>
  <div class="seg">${S.cats.map((c) => `<button data-a="cat" data-id="${esc(c.id)}" aria-pressed="${String(c.id) === String(recipeCat)}">${esc(c.name)}</button>`).join('')}</div>
  ${L.length ? `<ul class="list">${L.map((r) => `<li><button class="row" data-a="recipeInfo" data-id="${esc(r.id)}"><span class="grow"><b>${esc(r.name)}</b><small>${esc(r.base_name)} ${fmt(r.base_amount)}，${num(r.yield_per_batch) ? `出 ${fmt(r.yield_per_batch)} 份` : '没填出几份'}</small></span><span class="tag">${shelfOf(r.id) ? `放 ${fmt(shelfOf(r.id))} 天` : '没设保质期'}</span></button></li>`).join('')}</ul>` : empty('这个分类还没有配方。')}
  ${isOwner() ? `<div class="btns"><button class="btn ghost" data-a="addCat">+ 新分类</button>${recipeCat !== null ? '<button class="btn ghost" data-a="renameCat">改分类名</button>' : ''}${recipeCat !== null && !L.length ? '<button class="btn danger" data-a="delCat">删除这个空分类</button>' : ''}</div>` : ''}`;
}
function recipeInfo(id) {
  const r = recipe(id);
  sheet(r.name, `<p class="hint">标准一锅：${esc(r.base_name)} ${fmt(r.base_amount)}，${num(r.yield_per_batch) ? `出 ${fmt(r.yield_per_batch)} 份` : '没填出几份'}</p><table><tbody>${itemsOf(id).map((i) => `<tr><td>${esc(i.item_name)}${i.note ? `<small>${esc(i.note)}</small>` : ''}</td><td class="r amt">${fmt(i.amount)} <i>${esc(i.unit)}</i></td></tr>`).join('')}</tbody></table>${steps(r)}
    <div class="btns"><button type="button" class="btn main" data-a="pickRecipe" data-id="${esc(id)}">备这个</button><button type="button" class="btn ghost" data-a="shelf" data-id="${esc(id)}">保质期${shelfOf(id) ? ` ${fmt(shelfOf(id))} 天` : ''}</button>${isOwner() ? `<button type="button" class="btn ghost" data-a="editRecipe" data-id="${esc(id)}">修改配方</button><button type="button" class="btn ghost" data-a="move" data-d="-1" data-id="${esc(id)}">上移</button><button type="button" class="btn ghost" data-a="move" data-d="1" data-id="${esc(id)}">下移</button><button type="button" class="btn danger" data-a="delRecipe" data-id="${esc(id)}">删除</button>` : ''}</div>`);
}
function vEdit() {
  const e = editing;
  return `<div class="head"><button class="btn ghost" data-a="cancelEdit">不改了</button><h1>${e.id ? '修改配方' : '新配方'}</h1></div>
  <form class="panel" id="recipeForm"><div class="two"><label>配方名称<input data-i="e" data-k="name" value="${esc(e.name)}" /></label><label>一锅出几份<input type="number" inputmode="decimal" step="any" min="0" data-i="e" data-k="yield_per_batch" value="${esc(e.yield_per_batch)}" /></label></div>
  <div class="two"><label>按什么来算（水、牛奶等）<input data-i="e" data-k="base_name" value="${esc(e.base_name)}" /></label><label>它的标准量<input type="number" inputmode="decimal" step="any" min="0" data-i="e" data-k="base_amount" value="${esc(e.base_amount)}" /></label></div>
  <h3>配料</h3>${e.items.map((i, n) => `<div class="ing"><input aria-label="配料名称" placeholder="配料" data-i="ei" data-n="${n}" data-k="item_name" value="${esc(i.item_name)}" /><input aria-label="用量" type="number" inputmode="decimal" step="any" min="0" placeholder="用量" data-i="ei" data-n="${n}" data-k="amount" value="${esc(i.amount)}" /><input aria-label="单位" data-i="ei" data-n="${n}" data-k="unit" value="${esc(i.unit)}" /><input aria-label="备注" placeholder="备注" data-i="ei" data-n="${n}" data-k="note" value="${esc(i.note || '')}" /><span class="ing-b"><button type="button" class="btn ghost" data-a="ingUp" data-n="${n}" aria-label="上移">↑</button><button type="button" class="btn danger" data-a="ingDel" data-n="${n}" aria-label="删除">×</button></span></div>`).join('')}
  <div class="btns"><button type="button" class="btn ghost" data-a="ingAdd">+ 加一种配料</button></div><label>制作流程<textarea rows="7" data-i="e" data-k="making_steps" placeholder="例如：1. 木薯先焯水">${esc(e.making_steps)}</textarea></label><label>所属分类<select data-i="e" data-k="category_id">${S.cats.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === String(e.category_id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label><button type="button" class="btn main wide" data-a="saveRecipe">保存配方</button></form>`;
}

/* ---------- 账号 ---------- */
async function account() {
  let list = [];
  if (isOwner()) try { list = await db.staff(); } catch (e) { toast(friendly(e.message), true); }
  const name = { owner: '老板', manager: '店长', pending: '等批准' };
  sheet('账号', `<p>${esc(me.email)}（${name[me.role] || ''}）</p>${isOwner() ? `<h3>谁能用这个系统</h3><ul class="list">${list.map((s) => `<li class="row"><span class="grow"><b>${esc(s.email)}</b><small>${name[s.role]}</small></span>${s.email === me.email || (db.demo && s.role === 'owner') ? '' : s.role === 'pending' ? `<button type="button" class="btn main" data-a="approve" data-id="${s.user_id}">批准</button>` : `<button type="button" class="btn danger" data-a="removeStaff" data-id="${s.user_id}">停用</button>`}</li>`).join('')}</ul><p class="hint">店长自己注册后，会出现在这里等你批准。店长能备料、盘点、入库，不能改配方。</p>` : ''}
    ${db.demo ? '' : '<div class="btns"><button type="button" class="btn ghost" data-a="password">改密码</button><button type="button" class="btn ghost" data-a="logout">退出登录</button></div>'}`);
}

function passwordSheet() {
  sheet('设新密码', `<p class="hint">${esc(me.email)}</p><label>新密码（至少 8 位）<input type="password" name="p1" minlength="8" autocomplete="new-password" required /></label><label>再输一次<input type="password" name="p2" minlength="8" autocomplete="new-password" required /></label>`, '保存新密码', async (f) => {
    if (f.p1.value !== f.p2.value) return toast('两次输入的不一样', true);
    if (busy) return; busy = true;
    try { await db.setPassword(f.p1.value); closeSheet(); toast('密码已改好，下次用新密码登录'); }
    catch (e) { toast(/different from the old/i.test(e.message) ? '新密码不能和旧密码一样' : /reauthentication/i.test(e.message) ? '请先退出再重新登录，然后改密码' : friendly(e.message), true); }
    finally { busy = false; }
  });
}

/* ---------- 画面 ---------- */
const VIEWS = { today: vToday, prep: vPrep, done: vDone, stock: vStock, recipe: vRecipe };
function render() {
  const y = scrollY;
  $('main').innerHTML = VIEWS[tab]();
  if (tab === 'prep') paintPrep();
  document.querySelectorAll('nav [data-t]').forEach((b) => b.setAttribute('aria-current', b.dataset.t === tab ? 'page' : 'false'));
  const n1 = live().filter((b) => life(b).k !== 'good').length, n2 = needBuy().length;
  $('n-done').textContent = n1 || ''; $('n-stock').textContent = n2 || '';
  document.title = (n1 ? `（${n1} 批快到期）` : '') + '岭南甜记';
  scrollTo(0, y);
}
const go = (t) => { tab = t; render(); scrollTo(0, 0); };

const A = {
  close: closeSheet, tab: (d) => { counting = null; if (d.t !== 'recipe') editing = null; go(d.t); }, account,
  goStock: (d) => { stockFilter = d.f; go('stock'); },
  pickRecipe: (d) => { closeSheet(); startPrep(d.id); go('prep'); document.querySelector('[data-i=value]')?.focus(); },
  leavePrep: () => { prep = null; go('prep'); },
  mode: (d) => { const c = prepCalc(), k = c.ratio; prep.mode = d.m; prep.value = ''; if (k) A.times({ k }); else render(); },
  times: (d) => { const { r, its } = prepCalc(), k = num(d.k), b = prep.mode === 'base' ? r.base_amount : prep.mode === 'portion' ? r.yield_per_batch : its[num(prep.by)]?.amount; prep.value = fmt(num(b) * k); render(); },
  addExtra: () => sheet('今天另外加料', `<p class="hint">只记在今天这批，配方不会变。</p><label>加什么<input name="n" list="mats" required maxlength="40" autocomplete="off" /></label><datalist id="mats">${S.materials.map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist><div class="two"><label>多少<input type="number" inputmode="decimal" step="any" min="0" name="q" required /></label><label>单位<input name="u" value="g" required maxlength="10" /></label></div>`, '加进去', (f) => {
    if (!f.n.value.trim() || !(num(f.q.value) > 0)) return toast('请填名称和数量', true);
    prep.extras.push({ item_name: f.n.value.trim(), amount: num(f.q.value), unit: f.u.value.trim() || 'g' }); closeSheet(); paintPrep();
  }),
  delExtra: (d) => { prep.extras.splice(d.n, 1); paintPrep(); },
  copyPrep: () => copy(prepText()), finish: finishSheet, use: (d) => useSheet(d.id), batchInfo: (d) => batchInfo(d.id),
  cancelBatch: (d) => run(() => db.cancelBatch(d.id), '已撤销，原料退回库存'),
  filter: (d) => { stockFilter = d.f; render(); }, stockIn: (d) => stockInSheet(d.id), matInfo: (d) => matInfo(d.id), editMat: (d) => matSheet(d.id), importMats: importSheet, copyBuy: () => copy(buyText()),
  archiveMat: (d) => sheet('移除 ' + mat(d.id).name + '？', '<p>仓库里不再显示，以后备料也不扣它。配方不受影响。</p>', '移除', () => run(() => db.saveMaterial({ id: d.id, archived: true }), '已移除'), true),
  wasteMat: (d) => { const m = mat(d.id); sheet(m.name + ' 报损', `<label>坏掉或倒掉多少（${esc(m.unit)}）<input class="hero" type="number" inputmode="decimal" step="any" min="0" name="q" required /></label><label>原因（可以不填）<input name="n" maxlength="60" /></label>`, '记报损', (f) => num(f.q.value) > 0 ? run(() => db.stockChange('waste', [{ material_id: d.id, qty: num(f.q.value) }], f.n.value.trim()), '已记报损') : toast('请填数量', true), true); },
  startCount: () => { const l = S.materials.filter((m) => m.track); if (!l.length) return toast('先在仓库里加原料', true); counting = { ids: l.sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((m) => m.id), v: {}, u: {} }; go('stock'); },
  stopCount: () => { const n = Object.values(counting.v).filter((v) => v !== '').length; const out = () => { counting = null; closeSheet(); go('stock'); }; n ? sheet('还没保存', `<p>已经填了 ${n} 种，离开就没有了。</p>`, '不保存，离开', out, true) : out(); },
  saveCount: async () => { const l = Object.entries(counting.v).filter(([, v]) => v !== '' && num(v) >= 0).map(([id, v]) => ({ material_id: id, qty: toUnit(mat(id), num(v), counting.u[id]) })); if (!l.length) return toast('还没有填数量', true); const keep = counting; if (!(await run(async () => { await db.stockChange('count', l); counting = null; stockFilter = 'all'; }, `已盘点 ${l.length} 种`))) counting = keep; },
  cat: (d) => { recipeCat = d.id; render(); }, recipeInfo: (d) => recipeInfo(d.id),
  shelf: (d) => sheet('保质期', `<label>做好后能放几天<input class="hero" type="number" inputmode="decimal" step="any" min="0.1" max="365" name="d" value="${shelfOf(d.id) || ''}" required /></label><p class="hint">只影响以后做的，已经做好的不变。</p>`, '保存', (f) => num(f.d.value) > 0 ? run(() => db.setShelf(d.id, num(f.d.value)), '已保存') : toast('请填天数', true)),
  newRecipe: () => { editing = { category_id: recipeCat, making_steps: '', name: '', base_name: '水', base_amount: '', yield_per_batch: '', items: [{ item_name: '', amount: '', unit: 'g', note: '' }] }; go('recipe'); },
  editRecipe: (d) => { const r = recipe(d.id); closeSheet(); editing = { id: String(r.id), category_id: r.category_id, making_steps: r.making_steps || '', name: r.name, base_name: r.base_name, base_amount: r.base_amount, yield_per_batch: r.yield_per_batch, items: itemsOf(r.id).map(({ item_name, amount, unit, note }) => ({ item_name, amount, unit, note })) }; go('recipe'); },
  cancelEdit: () => { editing = null; go('recipe'); },
  ingAdd: () => { editing.items.push({ item_name: '', amount: '', unit: 'g', note: '' }); render(); }, ingDel: (d) => { editing.items.splice(d.n, 1); render(); },
  ingUp: (d) => { const n = num(d.n); if (n) { const [x] = editing.items.splice(n, 1); editing.items.splice(n - 1, 0, x); render(); } },
  saveRecipe: () => {
    const e = editing, items = e.items.filter((i) => i.item_name.trim()).map((i) => ({ item_name: i.item_name.trim(), amount: num(i.amount), unit: (i.unit || '').trim() || 'g', note: (i.note || '').trim() }));
    if (!e.name.trim()) return toast('请填配方名称', true);
    if (!(num(e.base_amount) > 0)) return toast('标准量要大于 0', true);
    if (num(e.yield_per_batch) < 0) return toast('份数不对', true);
    if (!items.length) return toast('至少要有一种配料', true);
    const p = { ...e, making_steps: e.making_steps.trim(), name: e.name.trim(), base_name: e.base_name.trim() || '水', base_amount: num(e.base_amount), yield_per_batch: num(e.yield_per_batch), items };
    sheet(e.id ? '保存对配方的修改？' : '保存新配方？', `<p>${e.id ? '会替换「' + esc(recipe(e.id).name) + '」原来的内容，以后备料都按新的算。' : esc(p.name)}</p>`, '保存', () => run(async () => { await db.saveRecipe(p); editing = null; }, '配方已保存'));
  },
  delRecipe: (d) => sheet(`删除「${recipe(d.id).name}」？`, '<p>删了不能恢复。以前的备料记录会留着。</p>', '删除', () => run(() => db.deleteRecipe(d.id), '已删除'), true),
  move: (d) => { const r = recipe(d.id), l = S.recipes.filter((x) => String(x.category_id) === String(r.category_id)), o = l[l.indexOf(r) + num(d.d)]; o ? run(() => db.swapRecipes(r, o), '顺序已调整', true) : toast('已经到头了'); },
  addCat: () => sheet('新分类', '<label>名称<input name="n" required maxlength="20" /></label>', '添加', (f) => f.n.value.trim() && run(() => db.addCategory(f.n.value.trim(), Math.max(0, ...S.cats.map((c) => num(c.sort_order))) + 1), '已添加')),
  renameCat: () => { const c = S.cats.find((x) => String(x.id) === String(recipeCat)); sheet('改分类名', `<label>名称<input name="n" value="${esc(c.name)}" required maxlength="20" /></label>`, '保存', (f) => f.n.value.trim() && run(() => db.renameCategory(c.id, f.n.value.trim()), '已保存')); },
  delCat: () => sheet('删除这个空分类？', '<p>分类里没有配方，删除不影响别的。</p>', '删除', () => run(() => db.deleteCategory(recipeCat), '已删除'), true),
  approve: async (d) => { if (await run(() => db.setRole(d.id, 'manager'), '已批准', true)) account(); },
  removeStaff: async (d) => { if (await run(() => db.removeStaff(d.id), '已停用', true)) account(); },
  logout: async () => { await db.signOut(); location.reload(); }, retry: () => boot(), password: passwordSheet,
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b && !busy) { if (b.tagName === 'BUTTON' && b.type === 'submit' && !b.closest('form')) e.preventDefault(); A[b.dataset.a]?.(b.dataset); } });
document.addEventListener('submit', (e) => { e.preventDefault(); if (e.target.id === 'sheetForm' && sheetSubmit && !busy) sheetSubmit(e.target.elements); });
document.addEventListener('input', (e) => {
  const d = e.target.dataset, v = e.target.value;
  if (e.target.name === 'days') $('otherDays').hidden = v !== 'x';
  if (d.i === 'value') { prep.value = v; paintPrep(); }
  if (d.i === 'by') { prep.by = num(v); prep.value = ''; render(); }
  if (d.i === 'stockQ') { stockQ = v; const q = key(v); $('stockList').innerHTML = stockRows(S.materials.filter((m) => pass(m, stockFilter) && key(m.name).includes(q)).sort((a, b) => RANK[stockState(a)] - RANK[stockState(b)])); }
  if (d.i === 'count') counting.v[d.id] = v;
  if (d.i === 'countUnit') counting.u[d.id] = v;
  if (d.i === 'e') editing[d.k] = v;
  if (d.i === 'ei') editing.items[d.n][d.k] = v;
});
// 换人换手机也看到最新的：切回来或每分钟刷新一次，正在填东西时不刷新
const idle = () => !busy && !$('sheet').open && !counting && !editing && !prep && !$('app').hidden && document.visibilityState === 'visible';
async function refresh() { if (!idle()) return; try { const s = await db.load(); if (idle()) { S = s; loadedAt = Date.now(); render(); } } catch { /* 下次再试 */ } }
setInterval(refresh, 60000);
document.addEventListener('visibilitychange', () => { if (Date.now() - loadedAt > 10000) refresh(); });

/* ---------- 登录 ---------- */
const show = (id) => ['auth', 'wait', 'app'].forEach((x) => ($(x).hidden = x !== id));
async function boot() {
  try {
    me.email = await db.session();
    if (!me.email) return show('auth');
    me.role = await db.role();
    if (me.role === 'pending' || !me.role) { $('waitMail').textContent = me.email; return show('wait'); }
    await reload(); show('app'); render();
    if (db.recovery && !boot.done) passwordSheet();
    boot.done = true;
  } catch (e) { show('auth'); $('authMsg').textContent = friendly(e.message); }
}
async function auth(up) {
  const m = $('email').value.trim(), p = $('password').value; if (!m || !p) return ($('authMsg').textContent = '请填邮箱和密码');
  $('authMsg').textContent = '请稍等…';
  try {
    if (up) { if (!(await db.signUp(m, p))) return ($('authMsg').textContent = '注册好了。请先到邮箱里点确认链接，再回来登录。'); }
    else await db.signIn(m, p);
    $('authMsg').textContent = ''; await boot();
  } catch (e) { $('authMsg').textContent = /Invalid login/.test(e.message) ? '邮箱或密码不对' : /already registered/.test(e.message) ? '这个邮箱已经注册过，请直接登录' : friendly(e.message); }
}
$('authForm').onsubmit = (e) => { e.preventDefault(); auth(false); };
$('forgot').onclick = async () => {
  const m = $('email').value.trim(); if (!m) return ($('authMsg').textContent = '先在上面填邮箱，再点「忘记密码」');
  $('authMsg').textContent = '请稍等…';
  try { await db.forgot(m); $('authMsg').textContent = '如果这个邮箱注册过，会收到一封重设密码的邮件，点里面的链接就能设新密码。没看到就找找垃圾箱。'; }
  catch (e) { $('authMsg').textContent = /rate limit|security purposes/i.test(e.message) ? '发得太频繁了，过一小时再试' : friendly(e.message); }
};
$('signup').onclick = () => auth(true);
boot();
