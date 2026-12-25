// node build.mjs <输出目录> [supabase地址] [anon key] [supabase.js 路径]
import { readFileSync as r, writeFileSync as w, mkdirSync } from 'node:fs';
const here = new URL('.', import.meta.url).pathname, f = (n) => r(here + n, 'utf8');
const [out, url, key, lib] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const put = (s, a, b) => s.replace(a, () => b), safe = (s) => s.replace(/<\/script/gi, '<\\/script');
const page = (js, demo) => put(put(put(f('shell.html'), '/*CSS*/', f('style.css')), '<!--DEMO-->', demo), '/*JS*/', safe(js));
w(out + '/demo.html', page(f('db-demo.js') + f('app.js'), '<div class="demo">试用版：里面都是示例数据，可以随便点，刷新后还原</div>'));
if (url) w(out + '/index.html', page(r(lib, 'utf8') + `\nconst CONFIG=${JSON.stringify({ url, key })};\n` + f('db-supabase.js') + f('app.js'), ''));
