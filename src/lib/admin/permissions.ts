/**
 * 後台權限：總管理員（ADMIN_EMAILS）一律全部可用；夥伴（admin_users）依「夥伴權限」設定逐項開關。
 * 設定存在 store_settings 的 partner_permissions，由總管理員在「管理員設定」修改。
 */
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { storeSettings } from '../db/schema';

export const PERMISSIONS = [
	{ key: 'orders', label: '訂單處理', desc: '查看訂單、核對付款、出貨、完成與取消訂單', partnerDefault: true },
	{ key: 'products', label: '商品與價格', desc: '新增、編輯商品、價格、Excel 大量編輯、促銷分頁', partnerDefault: true },
	{ key: 'inventory', label: '庫存', desc: '庫存數量與異動紀錄', partnerDefault: true },
	{ key: 'members', label: '會員資料', desc: '查看會員、編輯備註與地址', partnerDefault: true },
	{ key: 'homeDisplay', label: '首頁陳列', desc: '輪播圖、公告條、熱銷商品', partnerDefault: true },
	{ key: 'revenue', label: '營收報表', desc: '總覽的營收趨勢、營運管理', partnerDefault: false },
	{ key: 'discounts', label: '折扣碼', desc: '新增、編輯、停用折扣碼', partnerDefault: false },
	{ key: 'notifications', label: '推播通知', desc: '發送推播、管理訂閱者', partnerDefault: false },
	{ key: 'shipping', label: '運費與匯款帳戶', desc: '配送方式、運費、免運門檻、匯款帳戶', partnerDefault: false },
	{ key: 'memberDelete', label: '刪除會員', desc: '刪除會員帳號', partnerDefault: false },
	{ key: 'memberExport', label: '會員資料匯出', desc: '匯出會員名單與聯絡資料', partnerDefault: false },
	{ key: 'admins', label: '管理員設定', desc: '新增、移除夥伴，查看操作紀錄', partnerDefault: false },
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];
export const ALL_PERMISSIONS = new Set<PermissionKey>(PERMISSIONS.map((p) => p.key));
export const permissionLabel = (key: string) => PERMISSIONS.find((p) => p.key === key)?.label ?? key;

const KEY = 'partner_permissions';
const CACHE_MS = 30_000;
let cache: { at: number; value: Set<PermissionKey> } | null = null;

const defaults = () => new Set<PermissionKey>(PERMISSIONS.filter((p) => p.partnerDefault).map((p) => p.key));

/** 夥伴目前可用的權限（短暫快取；修改後立即清掉） */
export async function getPartnerPermissions(): Promise<Set<PermissionKey>> {
	if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
	let value = defaults();
	try {
		const [row] = await getDb().select({ value: storeSettings.value }).from(storeSettings).where(eq(storeSettings.key, KEY)).limit(1);
		const saved = row?.value as { allowed?: unknown } | undefined;
		if (Array.isArray(saved?.allowed)) value = new Set(saved.allowed.filter((k): k is PermissionKey => ALL_PERMISSIONS.has(k as PermissionKey)));
	} catch {
		value = cache?.value ?? value;
	}
	cache = { at: Date.now(), value };
	return value;
}

export async function savePartnerPermissions(allowed: string[], updatedBy: string): Promise<void> {
	const value = { allowed: allowed.filter((k) => ALL_PERMISSIONS.has(k as PermissionKey)) };
	await getDb().insert(storeSettings).values({ key: KEY, value, updatedBy, updatedAt: new Date() })
		.onConflictDoUpdate({ target: storeSettings.key, set: { value, updatedBy, updatedAt: new Date() } });
	cache = null;
}

/** 後台路徑需要的權限；null 表示登入後台即可（總覽、登入頁） */
export function permissionForPath(path: string, slug: string): PermissionKey | null {
	const shop = `/admin/${slug}/shop`;
	const rules: [string, PermissionKey][] = [
		[`${shop}/admins`, 'admins'],
		[`${shop}/shipping`, 'shipping'],
		[`${shop}/discounts`, 'discounts'],
		[`${shop}/notifications`, 'notifications'],
		[`${shop}/operations`, 'revenue'],
		[`${shop}/orders`, 'orders'],
		[`${shop}/members`, 'members'],
		[`${shop}/home-display`, 'homeDisplay'],
		[`${shop}/inventory`, 'inventory'],
		[`${shop}/products`, 'inventory'],
		[`/admin/${slug}/dashboard`, 'products'],
		['/api/admin/announcement', 'homeDisplay'],
		['/api/admin/hero-slides', 'homeDisplay'],
		['/api/admin/product-commerce', 'products'],
		['/api/admin/sanity-dashboard', 'products'],
		['/api/admin/sanity-upload', 'products'],
	];
	return rules.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1] ?? null;
}
