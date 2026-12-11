/**
 * 套用新的商品分類（來源：POS銷售與官網上架總覽 試算表「分類銷售」分頁）
 *
 * 用法：
 *   node scripts/apply-categories.mjs <分類.json> [--env .dev.vars] [--apply]
 * 不加 --apply 只列出結果、不寫入。
 *
 * 做的事：
 *   1. 依試算表新增／更新分類（名稱、網址代號、活體／水草僅限宅配、排序）
 *   2. 依商品名稱自動歸類（活體用試算表的品種清單，其他用關鍵字），寫回商品的分類
 *   3. 舊分類沒有商品後刪除
 */
import fs from 'node:fs';
import { createClient } from '@sanity/client';

const args = process.argv.slice(2);
const sheetPath = args.find((a) => a.endsWith('.json'));
const envPath = args.includes('--env') ? args[args.indexOf('--env') + 1] : '.dev.vars';
const apply = args.includes('--apply');
if (!sheetPath) throw new Error('請提供分類 JSON 檔');

const env = Object.fromEntries(fs.readFileSync(envPath, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^"|"$/g, '')]; }));
const client = createClient({ projectId: env.PUBLIC_SANITY_PROJECT_ID, dataset: env.PUBLIC_SANITY_DATASET, token: env.SANITY_API_TOKEN, apiVersion: '2024-01-01', useCdn: false });

const sheet = JSON.parse(fs.readFileSync(sheetPath, 'utf8'));
const { categories, liveNames } = sheet;

/** 用品關鍵字（依序比對，先中先得） */
const KEYWORDS = [
	['aquatic-plant-supplies', /CO2|二氧化碳|水草肥|液肥|底肥|水草泥|水草用/i],
	['heating-cooling', /加溫|加熱|冷水機|冷卻|風扇|溫控|控溫|鈦合金|雙迴路/],
	['lighting', /燈|LED|照明/i],
	['filtration', /過濾|濾材|濾棉|過濾棉|圓桶|濾桶|生化球|陶瓷環|淨水/],
	['air-pumps', /打氣|空氣幫浦|沉水馬達|水流|造浪|馬達|氣泵/],
	['tanks', /缸|魚缸|缸架|缸組/],
	['food', /飼料|食譜|豐年蝦|紅蟲|血蟲|飼/],
	['water-care', /水質|除氯|硝化|淨化|檢測|試劑|鹽|藥|水劑/],
	['aquascape-decor', /沉木|造景|石頭|飾品|擺飾|底砂|砂/],
];
const LIVE_SLUGS = new Set(categories.filter((c) => c.isLive).map((c) => c.slug));

function classify(product) {
	const name = String(product.name ?? '').trim();
	for (const [slug, names] of Object.entries(liveNames)) if (names.includes(name)) return [slug, '品種清單'];
	if (/鬥魚/.test(name)) return ['betta', '名稱'];
	const old = String(product.categorySlug ?? '');
	if (old === 'crustaceans') return ['shrimp-snail', '舊分類'];
	if (old === 'fish' || old === 'tropical-fish') return ['tropical-fish', '舊分類（魚類預設）'];
	for (const [slug, re] of KEYWORDS) if (re.test(name)) return [slug, '關鍵字'];
	if (old === 'medication') return ['water-care', '舊分類'];
	if (LIVE_SLUGS.has(old) || categories.some((c) => c.slug === old)) return [old, '維持'];
	return ['accessories', '其他'];
}

const catId = (slug) => `category-${slug}`;
const rank = (n) => `0|i${String(n).padStart(5, '0')}:`;

const existingCats = await client.fetch(`*[_type == "category" && !(_id in path("drafts.**"))]{ _id, name, "slug": slug.current }`);
const products = await client.fetch(`*[_type == "product" && !(_id in path("drafts.**"))]{ _id, name, "categorySlug": category->slug.current, "categoryId": category._ref }`);

const plan = products.map((p) => { const [slug, why] = classify(p); return { ...p, target: slug, why }; });
const bySlug = {};
for (const p of plan) (bySlug[p.target] ??= []).push(p);
console.log(`Sanity ${env.PUBLIC_SANITY_PROJECT_ID}：${products.length} 個商品、${existingCats.length} 個舊分類`);
for (const c of categories) {
	const list = bySlug[c.slug] ?? [];
	const reasons = {};
	list.forEach((p) => { reasons[p.why] = (reasons[p.why] ?? 0) + 1; });
	console.log(`${String(c.order).padStart(2)} ${c.name.padEnd(12, '　')} ${String(list.length).padStart(3)} 個 ${JSON.stringify(reasons)}`);
}
const unknown = plan.filter((p) => !categories.some((c) => c.slug === p.target));
if (unknown.length) console.log('未對應到新分類：', unknown.map((p) => `${p.name}→${p.target}`));
const sample = plan.filter((p) => ['關鍵字', '其他', '舊分類（魚類預設）'].includes(p.why)).map((p) => `${p.name} → ${p.target}（${p.why}）`);
if (sample.length) console.log('\n需留意的自動歸類：\n' + sample.join('\n'));

if (!apply) { console.log('\n（試跑，未寫入；加 --apply 才會寫入）'); process.exit(0); }

// 1. 分類：沿用同網址代號的既有分類，其餘新建
const tx = client.transaction();
for (const c of categories) {
	const same = existingCats.find((e) => e.slug === c.slug);
	const id = same?._id ?? catId(c.slug);
	tx.createIfNotExists({ _id: id, _type: 'category', name: c.name, slug: { _type: 'slug', current: c.slug } });
	tx.patch(id, { set: { name: c.name, slug: { _type: 'slug', current: c.slug }, isLive: c.isLive, orderRank: rank(c.order), sortOrder: c.order } });
	c._id = id;
}
await tx.commit();
// 2. 商品改分類（分批）
const idOf = Object.fromEntries(categories.map((c) => [c.slug, c._id]));
const moves = plan.filter((p) => p.categoryId !== idOf[p.target]);
for (let i = 0; i < moves.length; i += 100) {
	const t = client.transaction();
	for (const p of moves.slice(i, i + 100)) t.patch(p._id, { set: { category: { _type: 'reference', _ref: idOf[p.target] } } });
	await t.commit();
}
console.log(`\n已更新 ${categories.length} 個分類、${moves.length} 個商品`);
// 3. 刪除沒有商品的舊分類
const keep = new Set(Object.values(idOf));
for (const old of existingCats.filter((e) => !keep.has(e._id))) {
	const refs = await client.fetch('count(*[references($id)])', { id: old._id });
	if (refs === 0) { await client.delete(old._id); console.log(`已刪除舊分類：${old.name}`); }
	else console.log(`保留舊分類（仍有 ${refs} 筆引用）：${old.name}`);
}
