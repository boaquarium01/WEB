/**
 * 後台操作紀錄：所有後台的「寫入」請求（新增、修改、刪除、出貨、發推播…）都由 middleware 自動記錄，
 * 記下誰、什麼時間、做了什麼、對象是什麼。只記摘要，不記密碼等敏感欄位。
 */
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { adminAuditLogs } from '../db/schema';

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

/** 把「路徑＋動作」翻成看得懂的中文 */
export function describeAction(path: string, method: string, f: Fields): { action: string; target: string } {
	const p = path.replace(/^\/admin\/[^/]+/, '');
	const intent = pick(f, 'intent', '_form', 'action');
	const order = p.match(/\/shop\/orders\/([^/]+)/)?.[1];
	if (order) {
		const map: Record<string, string> = { confirm_payment: '確認收款', mark_shipped: '標記出貨', complete: '完成訂單', cancel: '取消訂單', create_cvs_shipment: '建立超商寄件單', update_member_note: '修改會員備註', save_address: '修改收件資料' };
		return { action: map[intent] ?? `訂單操作（${intent || method}）`, target: `訂單 ${decodeURIComponent(order)}` };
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

export async function listAuditLogs(options: { actor?: string; days?: number; page?: number } = {}) {
	const days = options.days ?? 7;
	const since = new Date(Date.now() - days * 86_400_000);
	const where = options.actor ? and(gte(adminAuditLogs.createdAt, since), eq(adminAuditLogs.actorEmail, options.actor)) : gte(adminAuditLogs.createdAt, since);
	const pageSize = 50;
	const page = Math.max(1, options.page ?? 1);
	const [rows, [{ total }]] = await Promise.all([
		getDb().select().from(adminAuditLogs).where(where).orderBy(desc(adminAuditLogs.createdAt)).limit(pageSize).offset((page - 1) * pageSize),
		getDb().select({ total: sql<number>`count(*)::int` }).from(adminAuditLogs).where(where),
	]);
	return { rows, total, page, pageSize };
}

/** 只保留一年內的紀錄（由排程或管理頁觸發） */
export async function pruneAuditLogs(): Promise<void> {
	await getDb().delete(adminAuditLogs).where(lt(adminAuditLogs.createdAt, new Date(Date.now() - 365 * 86_400_000)));
}
