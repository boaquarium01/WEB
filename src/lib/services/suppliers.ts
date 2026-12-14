/**
 * 供應廠商清單：商品管理 → 進階 → 供應廠商 維護；存在 store_settings 的 suppliers。
 * 商品只存廠商名稱（Sanity product.supplier），前台商品頁顯示「供應廠商：」。
 */
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { storeSettings } from '../db/schema';

const KEY = 'suppliers';
export const MAX_SUPPLIERS = 200;

export type Supplier = { name: string; visible: boolean };

/** visible：前台商品頁是否顯示「供應廠商：」 */
export const DEFAULT_SUPPLIERS: Supplier[] = [
	{ name: '名人水族器材有限公司（MR.AQUA）', visible: true },
	{ name: '水博館水族', visible: true },
	{ name: '邰港科技股份有限公司（TAIKONG）', visible: true },
	{ name: '淞亮股份有限公司（SL-AQUA）', visible: true },
	{ name: '福祥寵物用品有限公司', visible: true },
	{ name: '宗洋水族有限公司（TZONG YANG）', visible: true },
	{ name: '紳堡企業股份有限公司', visible: true },
	{ name: '長榮水族寵物有限公司', visible: false },
	{ name: '欣茂電器企業有限公司', visible: true },
	{ name: '海豐飼料', visible: false },
	{ name: '大興', visible: false },
	{ name: '上鴻雅柏水族（UP AQUA）', visible: false },
	{ name: 'OTTO 大展水族', visible: false },
	{ name: '員富水族（Aqua Yuan Fu）', visible: false },
	{ name: '9999', visible: false },
	{ name: '石林石材', visible: false },
];

function normalize(raw: unknown): Supplier[] {
	const list = Array.isArray(raw) ? raw : [];
	const seen = new Set<string>();
	const out: Supplier[] = [];
	for (const item of list) {
		// 舊格式是純字串陣列，視為不顯示
		const obj = typeof item === 'object' && item ? (item as Partial<Supplier>) : { name: String(item ?? ''), visible: false };
		const name = String(obj.name ?? '').trim().slice(0, 40);
		if (!name || seen.has(name)) continue;
		seen.add(name);
		out.push({ name, visible: obj.visible === true });
	}
	return out.slice(0, MAX_SUPPLIERS);
}

export async function getSuppliers(): Promise<Supplier[]> {
	try {
		const [row] = await getDb().select({ value: storeSettings.value }).from(storeSettings).where(eq(storeSettings.key, KEY)).limit(1);
		return row ? normalize(row.value) : DEFAULT_SUPPLIERS;
	} catch (error) {
		console.error('[suppliers] unavailable', error);
		return DEFAULT_SUPPLIERS;
	}
}

export async function saveSuppliers(input: unknown, updatedBy: string): Promise<Supplier[]> {
	const value = normalize((input as { items?: unknown })?.items ?? input);
	const updatedAt = new Date();
	await getDb().insert(storeSettings).values({ key: KEY, value, updatedBy, updatedAt })
		.onConflictDoUpdate({ target: storeSettings.key, set: { value, updatedBy, updatedAt } });
	return value;
}

/** 商品的廠商要在前台顯示時回傳名稱，否則回傳 null */
export async function visibleSupplierName(name: string | null | undefined): Promise<string | null> {
	const target = String(name ?? '').trim();
	if (!target) return null;
	const list = await getSuppliers();
	return list.some((item) => item.name === target && item.visible) ? target : null;
}
