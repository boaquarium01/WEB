/**
 * 後台異動紀錄：只記「真的改到資料」的操作（新增、修改、刪除、出貨、發推播…），由 middleware 自動記錄；
 * 讀取、上傳圖片、測試推播、失敗的操作、存檔但內容沒變都不記。
 * 記下誰、什麼時間、做了什麼、對象是什麼。只記摘要，不記密碼等敏感欄位。
 */
import { and, desc, eq, gte, inArray, isNotNull, like, lt, notInArray, notLike, or, sql, type SQL } from 'drizzle-orm';
import { getDb } from '../db/client';
import { adminAuditLogs } from '../db/schema';
import { orderStatusLabel, paymentStatusLabel } from '../services/order';
import { shippingStatusLabel } from '../services/order-management';

import type { PermissionKey } from './permissions';

type Fields = Record<string, unknown>;
import type { Change } from './audit-snapshot';

const pick = (fields: Fields, ...keys: string[]) => {
	for (const key of keys) {
		const value = fields[key];
		if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 80);
		if (typeof value === 'number') return String(value);
	}
	return '';
};

/** 讀取請求內容的摘要（不吃掉原本的請求） */
export async function readRequestFields(request: Request): Promise<Fields> {
	const type = request.headers.get('content-type') ?? '';
	try {
		if (type.includes('application/json')) {
			const json = (await request.clone().json()) as Fields;
			// sanity-dashboard：實際操作在內層 path／method／body
			if (typeof json.path === 'string' && 'method' in json) {
				let body: Fields = {};
				try { body = typeof json.body === 'string' ? JSON.parse(json.body) : (json.body as Fields) ?? {}; } catch { /* 忽略 */ }
				const data = (body.data ?? body) as Fields;
				return { innerPath: json.path, innerMethod: json.method, name: data?.name, title: data?.title };
			}
			return json;
		}
		if (type.includes('form')) {
			if (type.includes('multipart') && Number(request.headers.get('content-length') ?? 0) > 200_000) return { upload: true };
			const form = await request.clone().formData();
			const out: Fields = {};
			for (const [key, value] of form) if (typeof value === 'string' && !/password|secret|token/i.test(key)) out[key] = value;
			return out;
		}
	} catch {
		/* 讀不到就只記路徑 */
	}
	return {};
}

/** 用 POST 送出、但不會改到資料的請求 */
export function isReadOnlyRequest(path: string, f: Fields): boolean {
	if (path.startsWith('/api/admin/sanity-dashboard')) return String(f.innerMethod ?? '').toUpperCase() === 'GET'; // 後台讀商品／分類也走 POST
	if (path.startsWith('/api/admin/sanity-upload')) return true; // 圖片要存檔才會用到，存檔時會記
	return path.includes('/shop/notifications') && f.intent === 'test';
}

/** 把「路徑＋動作」翻成看得懂的中文 */
export function describeAction(path: string, method: string, f: Fields): { action: string; target: string } {
	const p = path.replace(/^\/admin\/[^/]+/, '');
	const intent = pick(f, 'intent', '_action', '_form', 'action');
	const order = p.match(/\/shop\/orders\/([^/]+)/)?.[1];
	if (order) {
		const map: Record<string, string> = { confirm_payment: '確認收款', mark_shipped: '標記出貨', complete: '完成訂單', cancel: '取消訂單', create_cvs_shipment: '建立超商寄件單', update_member_note: '修改會員備註', save_address: '修改收件資料' };
		return { action: map[intent] ?? `訂單操作（${intent || method}）`, target: `訂單 ${decodeURIComponent(order)}` };
	}
	if (p.startsWith('/shop/discounts/points')) {
		const map: Record<string, string> = { toggle: '點數回饋開關', base: '修改點數基礎規則', tiers: '修改會員等級', 'rule-add': '新增分類／商品回饋', 'rule-delete': '移除分類／商品回饋', 'campaign-add': '新增店慶', 'campaign-toggle': '啟用／停用店慶', 'campaign-delete': '刪除店慶', adjust: '發送／扣除會員點數', tier: '調整會員等級' };
		return { action: map[intent] ?? '點數回饋操作', target: pick(f, 'name', 'note', 'userId') };
	}
	if (p.startsWith('/shop/discounts')) {
		const map: Record<string, string> = { save: '儲存折扣碼', toggle: '啟用／停用折扣碼', delete: '刪除折扣碼' };
		return { action: map[intent] ?? '折扣碼操作', target: pick(f, 'code') };
	}
	if (p.startsWith('/shop/notifications')) {
		const map: Record<string, string> = { send: '發送推播', test: '測試推播', 'toggle-notify': '切換訂閱者通知', 'delete-sub': '移除訂閱者', 'delete-campaign': '刪除推播紀錄' };
		return { action: map[intent] ?? '推播操作', target: pick(f, 'title') };
	}
	if (p.startsWith('/shop/shipping')) return { action: intent === 'bank' ? '修改匯款帳戶' : '修改運費設定', target: pick(f, 'name', 'bankName') };
	if (p.startsWith('/shop/admins')) {
		const map: Record<string, string> = { add: '新增夥伴', remove: '移除夥伴', permissions: '修改夥伴權限' };
		return { action: map[intent] ?? '管理員設定', target: pick(f, 'email') };
	}
	if (p.startsWith('/shop/members')) return { action: intent === 'update_member' ? '修改會員資料' : '會員操作', target: pick(f, 'name', 'email', 'userId') };
	if (p.startsWith('/shop/home-display') || path.startsWith('/api/admin/announcement') || path.startsWith('/api/admin/hero-slides')) {
		return { action: path.includes('hero') ? '修改首頁輪播圖' : path.includes('announcement') ? '修改公告條' : '修改首頁陳列', target: '' };
	}
	if (path.startsWith('/api/admin/product-commerce')) {
		const map: Record<string, string> = { 'save-changes': '修改價格／庫存', 'bulk-update': '批次修改價格／庫存', 'save-sales-settings': '修改購買設定', sync: '同步商品規格' };
		return { action: map[intent] ?? '商品銷售設定', target: pick(f, 'sanityProductId') };
	}
	if (path.startsWith('/api/admin/suppliers') || p.startsWith('/shop/suppliers')) return { action: '修改供應廠商', target: '' };
	if (path.startsWith('/api/admin/home-reviews')) return { action: '修改首頁顧客評價', target: '' };
	if (path.startsWith('/api/admin/sanity-upload')) return { action: '上傳圖片', target: '' };
	if (path.startsWith('/api/admin/sanity-dashboard')) {
		const inner = String(f.innerPath ?? '');
		const m = String(f.innerMethod ?? '').toUpperCase();
		const kind = inner.includes('/promotions') ? '促銷分頁' : inner.includes('/categories') ? '分類' : '商品';
		const verb = m === 'POST' ? '新增' : m === 'DELETE' ? '刪除' : '修改';
		return { action: inner.includes('batch-sort-order') ? '調整商品排序' : `${verb}${kind}`, target: pick(f, 'name', 'title') };
	}
	if (p.startsWith('/shop/inventory') || p.startsWith('/shop/products')) return { action: '修改庫存', target: pick(f, 'sku', 'productName') };
	return { action: `${method} ${p}`, target: '' };
}

export async function writeAuditLog(entry: { actorEmail: string; actorName: string | null; role: string; path: string; method: string; status: number; fields: Fields; changes?: Change[]; target?: string }): Promise<void> {
	const described = describeAction(entry.path, entry.method, entry.fields);
	// 快照讀得到名稱時（例如商品名稱）優先顯示名稱，而不是代碼
	const target = entry.target || described.target;
	await getDb().insert(adminAuditLogs).values({
		actorEmail: entry.actorEmail,
		actorName: entry.actorName,
		role: entry.role,
		action: described.action,
		target: target || null,
		path: entry.path.slice(0, 300),
		status: entry.status,
		changes: entry.changes?.length ? entry.changes : null,
	});
}

/** 顯示時略過舊版記下的雜訊（開商品、讀清單、上傳圖片、失敗的操作）；資料庫裡的原始紀錄不刪 */
const realChange = and(
	lt(adminAuditLogs.status, 400),
	notInArray(adminAuditLogs.action, ['上傳圖片', '測試推播']),
	or(isNotNull(adminAuditLogs.changes), notInArray(adminAuditLogs.action, ['修改商品', '修改分類', '修改促銷分頁', '修改價格／庫存', '同步商品規格'])),
);

export async function listAuditLogs(options: { actor?: string; days?: number; page?: number } = {}) {
	const days = options.days ?? 7;
	const since = new Date(Date.now() - days * 86_400_000);
	const where = and(realChange, gte(adminAuditLogs.createdAt, since), options.actor ? eq(adminAuditLogs.actorEmail, options.actor) : undefined);
	const pageSize = 50;
	const page = Math.max(1, options.page ?? 1);
	const [rows, [{ total }]] = await Promise.all([
		getDb().select().from(adminAuditLogs).where(where).orderBy(desc(adminAuditLogs.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
		getDb().select({ total: sql<number>`count(*)::int` }).from(adminAuditLogs).where(where),
	]);
	return { rows, total, page, pageSize };
}

const actionCol = adminAuditLogs.action;
const pathCol = adminAuditLogs.path;
const isContent = like(pathCol, '/api/admin/sanity-dashboard%');
const isCommerce = like(pathCol, '/api/admin/product-commerce%');

/** 各後台分頁的「異動紀錄」範圍：標題、需要的權限、要列出哪些紀錄 */
export const AUDIT_SCOPES = {
	all: { label: '全部', permission: 'admins', where: undefined },
	orders: { label: '訂單', permission: 'orders', where: like(pathCol, '/admin/%/shop/orders%') },
	products: { label: '商品', permission: 'products', where: or(isCommerce, and(isContent, notLike(actionCol, '%促銷分頁'), notLike(actionCol, '%分類'), notLike(actionCol, '%排序')), like(pathCol, '/admin/%/shop/products%')) },
	promotions: { label: '促銷分頁', permission: 'products', where: and(isContent, like(actionCol, '%促銷分頁')) },
	sorting: { label: '分類與排序', permission: 'products', where: and(isContent, or(like(actionCol, '%分類'), like(actionCol, '%排序'))) },
	inventory: { label: '價格／庫存', permission: 'inventory', where: or(inArray(actionCol, ['修改價格／庫存', '批次修改價格／庫存', '修改庫存']), like(pathCol, '/admin/%/shop/products%')) },
	suppliers: { label: '供應廠商', permission: 'products', where: or(like(pathCol, '/api/admin/suppliers%'), like(pathCol, '/admin/%/shop/suppliers%')) },
	members: { label: '會員', permission: 'members', where: like(pathCol, '/admin/%/shop/members%') },
	home: { label: '首頁陳列', permission: 'homeDisplay', where: or(like(pathCol, '/admin/%/shop/home-display%'), like(pathCol, '/api/admin/announcement%'), like(pathCol, '/api/admin/hero-slides%'), like(pathCol, '/api/admin/home-reviews%')) },
	notifications: { label: '通知', permission: 'notifications', where: like(pathCol, '/admin/%/shop/notifications%') },
	discounts: { label: '折扣碼', permission: 'discounts', where: like(pathCol, '/admin/%/shop/discounts%') },
	shipping: { label: '運費設定', permission: 'shipping', where: like(pathCol, '/admin/%/shop/shipping%') },
	admins: { label: '管理員設定', permission: 'admins', where: like(pathCol, '/admin/%/shop/admins%') },
} satisfies Record<string, { label: string; permission: PermissionKey; where: SQL | undefined }>;

export type AuditScope = keyof typeof AUDIT_SCOPES;
export const isAuditScope = (value: string): value is AuditScope => Object.hasOwn(AUDIT_SCOPES, value);

/** 後台頁面路徑 → 異動紀錄範圍 */
export function auditScopeForPath(path: string): AuditScope {
	const p = path.replace(/^\/admin\/[^/]+/, '');
	const rules: [string, AuditScope][] = [
		['/shop/orders', 'orders'], ['/dashboard', 'products'], ['/shop/products', 'inventory'], ['/shop/inventory', 'inventory'],
		['/shop/suppliers', 'suppliers'], ['/shop/members', 'members'], ['/shop/home-display', 'home'], ['/shop/notifications', 'notifications'],
		['/shop/discounts', 'discounts'], ['/shop/shipping', 'shipping'], ['/shop/admins', 'admins'],
	];
	return rules.find(([prefix]) => p.startsWith(prefix))?.[1] ?? 'all';
}

/** 顯示用：訂單狀態代碼換成中文 */
const statusLabels: Record<string, (code: string) => string> = { 訂單狀態: orderStatusLabel, 付款狀態: paymentStatusLabel, 出貨狀態: shippingStatusLabel };
const readableChanges = (changes: Change[]): Change[] => changes.map((c) => (statusLabels[c.f] ? { f: c.f, b: statusLabels[c.f]!(c.b), a: statusLabels[c.f]!(c.a) } : c));
/** 顯示用：早期紀錄只存了網址或「訂單操作」，依路徑與狀態變化換成看得懂的名稱 */
function readableAction(row: { action: string; path: string }, changes: Change[]): string {
	if (/^(POST|PUT|PATCH|DELETE) /.test(row.action)) return describeAction(row.path, 'POST', {}).action;
	if (!row.action.startsWith('訂單操作')) return row.action;
	const next = changes.find((c) => c.f === '訂單狀態')?.a ?? '';
	return ({ PROCESSING: '確認收款', SHIPPED: '標記出貨', COMPLETED: '完成訂單', CANCELLED: '取消訂單' } as Record<string, string>)[next] ?? '訂單操作';
}

const SCOPED_PAGE_SIZE = 30;
export async function listScopedAuditLogs(options: { scope: AuditScope; target?: string; page?: number }) {
	const page = Math.max(1, Math.floor(options.page ?? 1));
	const rows = await getDb().select().from(adminAuditLogs)
		.where(and(realChange, AUDIT_SCOPES[options.scope].where, options.target ? eq(adminAuditLogs.target, options.target) : undefined))
		.orderBy(desc(adminAuditLogs.createdAt)).limit(SCOPED_PAGE_SIZE + 1).offset((page - 1) * SCOPED_PAGE_SIZE);
	return {
		hasMore: rows.length > SCOPED_PAGE_SIZE,
		rows: rows.slice(0, SCOPED_PAGE_SIZE).map((row) => {
			const changes = Array.isArray(row.changes) ? (row.changes as Change[]) : [];
			return {
			id: row.id, time: row.createdAt.toISOString(), actor: row.actorName ?? row.actorEmail, owner: row.role === 'owner',
			action: readableAction(row, changes), target: row.target ?? '', failed: row.status >= 400,
			changes: readableChanges(changes),
			};
		}),
	};
}

/** 只保留一年內的紀錄（由排程或管理頁觸發） */
export async function pruneAuditLogs(): Promise<void> {
	await getDb().delete(adminAuditLogs).where(lt(adminAuditLogs.createdAt, new Date(Date.now() - 365 * 86_400_000)));
}
