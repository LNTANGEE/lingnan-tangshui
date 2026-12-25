// 试用版：示例数据只在这个页面里，不连数据库
const db = (() => {
  const now = Date.now(), H = 36e5, D = 24 * H, iso = (t) => new Date(t).toISOString();
  let n = 0; const nid = () => 'd' + (++n);
  const cats = [{ id: 'c1', name: '糖水', sort_order: 1 }, { id: 'c2', name: '小吃', sort_order: 2 }];
  const recipes = [], items = [], settings = [], materials = [], batches = [], log = [];
  const R = (id, cat, name, base, amt, y, days, list) => {
    recipes.push({ id, category_id: cat, name, base_name: base, base_amount: amt, yield_per_batch: y, making_steps: '1. 示例步骤：材料洗净备好\n2. 按上面的量下锅煮透\n3. 放凉后冷藏', sort_order: recipes.length + 1 });
    list.forEach(([item_name, amount, unit = 'g', note = ''], i) => items.push({ id: nid(), recipe_id: id, item_name, amount, unit, note, sort_order: i }));
    settings.push({ recipe_id: id, shelf_days: days });
  };
  R('r1', 'c1', '示例 红豆沙', '红豆', 1000, 20, 3, [['红豆', 1000], ['水', 6000], ['冰糖', 600], ['陈皮', 15, 'g', '先泡软']]);
  R('r2', 'c1', '示例 木薯糖水', '水', 3000, 15, 3, [['木薯', 1500], ['水', 3000], ['红糖', 400], ['姜', 50]]);
  R('r3', 'c1', '示例 双皮奶', '牛奶', 2000, 10, 4, [['牛奶', 2000, 'ml'], ['蛋清', 300], ['白糖', 160]]);
  R('r4', 'c2', '示例 钵仔糕', '粘米粉', 500, 24, 4, [['粘米粉', 500], ['澄面', 100], ['红糖', 300], ['水', 1200], ['红豆', 150]]);
  const M = (name, unit, qty, low, target, pack_name = '', pack_size = 0, x = {}) =>
    materials.push({ id: 'm' + name, name, aliases: [], unit, track: true, qty, counted: true, low_level: low, target_level: target, pack_name, pack_size, archived: false, last_count_at: iso(now - 2 * D), ...x });
  M('红豆', 'g', 8500, 3000, 15000, '袋', 5000); M('冰糖', 'g', 1200, 2000, 10000, '袋', 5000); M('陈皮', 'g', 180, 50, 500, '包', 250);
  M('木薯', 'g', 0, 3000, 9000); M('红糖', 'g', 3600, 1000, 5000, '包', 1000); M('姜', 'g', 700, 200, 1000);
  M('牛奶', 'ml', 9000, 4000, 12000, '盒', 1000); M('蛋清', 'g', 900, 600, 2000); M('白糖', 'g', 4200, 1000, 5000, '袋', 1000);
  M('粘米粉', 'g', 0, 1000, 5000, '袋', 500, { counted: false, last_count_at: null }); M('澄面', 'g', 2000, 500, 2500, '袋', 500);
  M('水', 'g', 0, 0, 0, '', 0, { track: false, counted: false });
  const B = (rid, made, left, ago, days) => {
    const r = recipes.find((x) => x.id === rid), k = made / r.yield_per_batch;
    batches.push({ id: nid(), recipe_id: rid, recipe_name: r.name, input_text: r.base_name + ' ' + r.base_amount * k, ratio: k, portions_planned: made, portions_made: made, portions_left: left, made_at: iso(now - ago * H), shelf_days: days, expires_at: iso(now - ago * H + days * D), items: items.filter((i) => i.recipe_id === rid).map((i) => ({ item_name: i.item_name, amount: i.amount * k, unit: i.unit })), note: '', cancelled: false, created_by: '示例店长' });
  };
  B('r1', 40, 26, 3, 3); B('r1', 20, 5, 55, 3); B('r3', 20, 7, 98, 4); B('r2', 15, 9, 27, 3); B('r4', 24, 0, 50, 4);
  const mat = (id) => materials.find((m) => m.id === id), bat = (id) => batches.find((b) => b.id === id);
  const put = (m, kind, delta, note = '', batch_id = null) => { m.qty += delta; log.unshift({ id: nid(), material_id: m.id, kind, delta, qty_after: m.qty, note, batch_id, by_email: '试用', at: iso(Date.now()) }); };
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const setShelf = async (recipe_id, shelf_days) => { const s = settings.find((x) => x.recipe_id === recipe_id); s ? (s.shelf_days = shelf_days) : settings.push({ recipe_id, shelf_days }); };
  let staff = [{ user_id: 'u1', email: '老板', role: 'owner' }, { user_id: 'u2', email: '示例店长', role: 'manager' }, { user_id: 'u3', email: '新来的店长', role: 'pending' }];
  return {
    demo: true, recovery: false, forgot: async () => {}, setPassword: async () => {}, session: async () => '试用', signIn: async () => {}, signUp: async () => true, signOut: async () => {}, role: async () => 'owner',
    load: async () => copy({ cats, recipes: [...recipes].sort((a, b) => a.sort_order - b.sort_order), items, settings, materials: materials.filter((m) => !m.archived), batches: batches.filter((b) => !b.cancelled).sort((a, b) => b.made_at.localeCompare(a.made_at)) }),
    async makeBatch(p) {
      batches.push({ ...copy(p), portions_left: p.portions_made, expires_at: iso(new Date(p.made_at).getTime() + p.shelf_days * D), cancelled: false, created_by: '试用' });
      p.items.forEach((i) => { const m = i.material_id && mat(i.material_id); if (m && m.track && m.counted && i.deduct > 0) put(m, 'prep', -i.deduct, p.recipe_name, p.id); });
      await setShelf(p.recipe_id, p.shelf_days);
    },
    async batchChange(id, kind, q) { const b = bat(id); if (kind !== 'count' && q > b.portions_left) throw new Error('这批只剩 ' + b.portions_left + ' 份'); b.portions_left = kind === 'count' ? q : b.portions_left - q; },
    async cancelBatch(id) { const b = bat(id); if (b.portions_left !== b.portions_made) throw new Error('这批已经用过，不能撤销，请改剩余份数'); b.cancelled = true; log.filter((l) => l.batch_id === id && l.kind === 'prep').forEach((l) => put(mat(l.material_id), 'cancel', -l.delta, '撤销 ' + b.recipe_name, id)); },
    async stockChange(kind, list, note) { list.forEach(({ material_id, qty }) => { const m = mat(material_id); put(m, kind, kind === 'in' ? qty : kind === 'waste' ? -qty : qty - m.qty, note); m.counted = true; if (kind === 'count') m.last_count_at = iso(Date.now()); }); },
    stockLog: async (id) => copy(log.filter((l) => l.material_id === id).slice(0, 40)),
    async saveMaterial(m) { m.id ? Object.assign(mat(m.id), m) : materials.push({ id: nid(), qty: 0, counted: false, archived: false, last_count_at: null, ...m }); },
    async addMaterials(l) { l.forEach((m) => materials.push({ id: nid(), aliases: [], qty: 0, counted: false, low_level: 0, target_level: 0, pack_name: '', pack_size: 0, archived: false, last_count_at: null, ...m })); },
    setShelf,
    async saveRecipe(p) {
      const id = p.id || nid(), v = { category_id: p.category_id, making_steps: p.making_steps, name: p.name, base_name: p.base_name, base_amount: p.base_amount, yield_per_batch: p.yield_per_batch };
      p.id ? Object.assign(recipes.find((r) => r.id === id), v) : recipes.push({ id, sort_order: 99 + n, ...v });
      for (let i = items.length - 1; i >= 0; i--) if (items[i].recipe_id === id) items.splice(i, 1);
      p.items.forEach((x, i) => items.push({ id: nid(), recipe_id: id, ...x, sort_order: i })); return id;
    },
    async deleteRecipe(id) { recipes.splice(recipes.findIndex((r) => r.id === id), 1); },
    async swapRecipes(a, b) { recipes.find((r) => r.id === a.id).sort_order = b.sort_order; recipes.find((r) => r.id === b.id).sort_order = a.sort_order; },
    async addCategory(name, sort_order) { cats.push({ id: nid(), name, sort_order }); },
    async renameCategory(id, name) { cats.find((c) => c.id === id).name = name; },
    async deleteCategory(id) { cats.splice(cats.findIndex((c) => c.id === id), 1); },
    staff: async () => copy(staff), async setRole(id, role) { staff.find((s) => s.user_id === id).role = role; }, async removeStaff(id) { staff = staff.filter((s) => s.user_id !== id); },
  };
})();
