// 真实数据：连 Supabase
const db = (() => {
  const recovery = /type=recovery/.test(location.hash);   // 从「忘记密码」邮件点进来的，要在客户端清掉网址前记住
  const sb = window.supabase.createClient(CONFIG.url, CONFIG.key);
  const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  // Supabase 一次最多给 1000 行，超过要分页
  async function all(make) {
    let out = [];
    for (let from = 0; ; from += 1000) {
      const rows = ok(await make().range(from, from + 999));
      out = out.concat(rows);
      if (rows.length < 1000) return out;
    }
  }
  const rpc = async (fn, args) => ok(await sb.rpc(fn, args));
  return {
    demo: false, recovery,
    async forgot(email) { ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); },
    async setPassword(password) { ok(await sb.auth.updateUser({ password })); },
    async session() { const { data } = await sb.auth.getSession(); return data?.session?.user?.email || null; },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password) { const d = ok(await sb.auth.signUp({ email, password })); return !!d.session; },
    async signOut() { await sb.auth.signOut(); },
    role: () => rpc('lt_request_access'),
    async load() {
      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      const [cats, recipes, items, settings, materials, batches] = await Promise.all([
        all(() => sb.from('recipe_categories_v2').select('*').order('sort_order').order('id')),
        all(() => sb.from('recipes_v2').select('*').order('sort_order').order('id')),
        all(() => sb.from('recipe_items_v2').select('*').order('sort_order').order('id')),
        all(() => sb.from('lt_recipe_settings').select('*').order('recipe_id')),
        all(() => sb.from('lt_materials').select('*').eq('archived', false).order('name').order('id')),
        all(() => sb.from('lt_batches').select('*').eq('cancelled', false).or(`portions_left.gt.0,made_at.gte.${since}`).order('made_at', { ascending: false }).order('id')),
      ]);
      return { cats, recipes, items, settings, materials, batches };
    },
    makeBatch: (p) => rpc('lt_make_batch', { p }),
    batchChange: (id, kind, qty) => rpc('lt_batch_change', { p_batch: id, p_kind: kind, p_qty: qty }),
    cancelBatch: (id) => rpc('lt_cancel_batch', { p_batch: id }),
    stockChange: (kind, items, note) => rpc('lt_stock_change', { p_kind: kind, p_items: items, p_note: note || '' }),
    async stockLog(id) { return ok(await sb.from('lt_stock_log').select('*').eq('material_id', id).order('at', { ascending: false }).limit(40)); },
    async saveMaterial(m) {
      const { id, ...rest } = m;
      if (id) ok(await sb.from('lt_materials').update(rest).eq('id', id)); else ok(await sb.from('lt_materials').insert(rest));
    },
    async addMaterials(list) { ok(await sb.from('lt_materials').insert(list)); },
    async setShelf(recipe_id, shelf_days) { ok(await sb.from('lt_recipe_settings').upsert({ recipe_id, shelf_days, updated_at: new Date().toISOString() })); },
    saveRecipe: (p) => rpc('lt_save_recipe', { p }),
    async deleteRecipe(id) { ok(await sb.from('recipes_v2').delete().eq('id', id)); },
    async swapRecipes(a, b) {
      ok(await sb.from('recipes_v2').update({ sort_order: b.sort_order }).eq('id', a.id));
      ok(await sb.from('recipes_v2').update({ sort_order: a.sort_order }).eq('id', b.id));
    },
    async addCategory(name, sort_order) { ok(await sb.from('recipe_categories_v2').insert({ name, sort_order })); },
    async renameCategory(id, name) { ok(await sb.from('recipe_categories_v2').update({ name }).eq('id', id)); },
    async deleteCategory(id) { ok(await sb.from('recipe_categories_v2').delete().eq('id', id)); },
    async staff() { return ok(await sb.from('lt_staff').select('*').order('created_at')); },
    async setRole(id, role) { ok(await sb.from('lt_staff').update({ role }).eq('user_id', id)); },
    async removeStaff(id) { ok(await sb.from('lt_staff').delete().eq('user_id', id)); },
  };
})();
