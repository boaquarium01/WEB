/**
 * 操作紀錄的「修改前後」：寫入前後各讀一次被修改的資料（快照），比對出有變的欄位。
 * 每種功能各自決定要比對哪些欄位；讀不到或不支援的操作就不記前後值（不影響原本的操作）。
 */
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { adminUsers, discountCodes, orders, shippingMethods } from '../db/schema';
import { getSanityClient } from '../sanity/client';
import { getProductSalesSettings, listAdminSkus } from '../services/admin-catalog';
import { getAdminMember } from '../services/admin-members';
import { getAnnouncementBar } from '../services/announcement';
import { getHeroSlides } from '../services/hero-slides';
import { getHomeReviews } from '../services/home-reviews';
import { getBankTransferInfo } from '../services/payment';
import { getSuppliers } from '../services/suppliers';
import { PERMISSIONS, getPartnerPermissions } from './permissions';

/** values：顯示用的欄位（長文字會截短）；full：完整內容，用來判斷資料到底有沒有變 */
export type Snapshot = { values: Record<string, string>; target?: string; full?: string };
export type Change = { f: string; b: string; a: string };

type Fields = Record<string, unknown>;

const str = (value: unknown): string => {
	if (value === null || value === undefined || value === '') return '—';
	if (typeof value === 'boolean') return value ? '是' : '否';
	if (value instanceof Date) return new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', dateStyle: 'short', timeStyle: 'short', hour12: false }).format(value);
	if (Array.isArray(value)) return value.map(str).join('、') || '—';
	if (typeof value === 'object') return JSON.stringify(value);
	const text = String(value).replace(/\s+/g, ' ').trim();
	return text.length > 80 ? `${text.slice(0, 80)}…` : text;
};
/** 完整內容轉成可比對的字串：鍵排序、略過每次寫入都會變的欄位 */
const VOLATILE = new Set(['_rev', '_updatedAt', 'updatedAt', 'updatedBy', 'reserved']);
const fingerprint = (value: unknown): string => JSON.stringify(value, (key, v) => {
	if (VOLATILE.has(key)) return undefined;
	return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v;
}) ?? '';
/** 圖片：張數＋內容代碼；換圖或調整順序時代碼會變，張數不變也看得出有動過 */
const imagesLabel = (value: unknown): string => {
	const ids = (Array.isArray(value) ? value : []).filter((id): id is string => typeof id === 'string' && Boolean(id));
	if (!ids.length) return '無';
	let hash = 0;
	for (const ch of ids.join('|')) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
	return `${ids.length} 張（${hash.toString(36).slice(-4)}）`;
};
const money = (n: number | null | undefined) => (n == null ? '—' : n > 0 ? `$${n.toLocaleString('zh-TW')}` : '價格洽詢');
const field = (f: Fields, key: string) => (typeof f[key] === 'string' ? (f[key] as string).trim() : '');
const portableText = (body: unknown) => Array.isArray(body)
	? body.map((b) => (b as { _type?: string; children?: { text?: string }[] })._type === 'image' ? '［圖片］' : ((b as { children?: { text?: string }[] }).children ?? []).map((c) => c.text ?? '').join('')).join(' / ')
	: '';

/** 依路徑與送出的欄位，讀取「目前」的資料 */
export async function takeSnapshot(path: string, f: Fields): Promise<Snapshot | null> {
	const p = path.replace(/^\/admin\/[^/]+/, '');

	// 價格／庫存（商品編輯頁、Excel 匯入）
	if (path.startsWith('/api/admin/product-commerce')) {
		const id = field(f, 'sanityProductId');
		if (!id) return { values: {}, full: fingerprint(await listAdminSkus()) }; // 同步全部商品
		const [allRows, sales] = await Promise.all([listAdminSkus({ sanityProductId: id }), getProductSalesSettings(id).catch(() => null)]);
		const tiers = (sales?.priceTiers ?? []).map(({ minQuantity, maxQuantity, unitPrice }) => ({ minQuantity, maxQuantity, unitPrice }));
		const rows = allRows.filter((r) => r.skuActive);
		const values: Record<string, string> = {};
		for (const r of rows) {
			const label = r.skuName && r.skuName !== r.productName ? `（${r.skuName}）` : '';
			values[`售價${label}`] = money(r.sellingPrice);
			values[`庫存${label}`] = r.onHand < 0 ? '不限量' : String(r.onHand);
			values[`販售${label}`] = r.saleEnabled ? '是' : '否';
			values[`貨號${label}`] = str(r.sku);
			values[`條碼${label}`] = str(r.barcode);
			values[`備貨天數${label}`] = str(r.preparationDays);
		}
		if (sales) {
			values['最低購買數量'] = str(sales.minimumPurchaseQuantity);
			values['多件優惠'] = str(tiers.map((t) => `${t.minQuantity}${t.maxQuantity == null ? ' 件以上' : `–${t.maxQuantity} 件`} $${t.unitPrice}`));
		}
		return { values, target: rows[0]?.productName, full: fingerprint([allRows, sales?.minimumPurchaseQuantity, tiers]) };
	}

	// 商品、分類、促銷分頁（Sanity）
	if (path.startsWith('/api/admin/sanity-dashboard')) {
		const inner = String(f.innerPath ?? '');
		const m = inner.match(/^\/api\/(products|categories|promotions)\/([^/?]+)/);
		if (!m) return null;
		const id = decodeURIComponent(m[2]);
		const client = getSanityClient().withConfig({ useCdn: false });
		if (id === 'batch-sort-order') return { values: {}, full: fingerprint(await client.fetch(`*[_type == "product"] | order(_id){ _id, sortOrder }`)) };
		if (m[1] === 'products') {
			const doc = await client.fetch<Record<string, unknown> | null>(
				`*[_id == $id][0]{ name, "slug": slug.current, excerpt, body, enabled, homeDeliveryOnly, featured, heroSpotlight, sortOrder, seoTitle, seoKeywords, seoDescription, "category": category->name, supplier, "imageIds": [image.asset._ref] + coalesce(gallery[].asset._ref, []), "optionImageIds": specifications[].options[].image.asset._ref, specificationsEnabled, "specs": specifications[]{ name, "options": options[].name }, "full": @ }`,
				{ id },
			);
			if (!doc) return { values: {} };
			const specs = Array.isArray(doc.specs) ? (doc.specs as { name: string; options: string[] }[]).map((s) => `${s.name}：${(s.options ?? []).join('、')}`).join('／') : '';
			return {
				target: String(doc.name ?? ''),
				full: fingerprint(doc.full),
				values: {
					品項全名: str(doc.name), 網址代號: str(doc.slug), 分類: str(doc.category), 短述: str(doc.excerpt), 內文: str(portableText(doc.body)),
					上架: str(doc.enabled !== false), 僅限宅配: str(Boolean(doc.homeDeliveryOnly)), 主打商品: str(Boolean(doc.heroSpotlight)), 首頁熱銷: str(Boolean(doc.featured)), 分類內排序: str(doc.sortOrder),
					供應廠商: str(doc.supplier), 圖片: imagesLabel(doc.imageIds), 規格選項圖片: imagesLabel(doc.optionImageIds), 規格: doc.specificationsEnabled ? str(specs) : '單一規格',
					'SEO 標題': str(doc.seoTitle), 'SEO 關鍵字': str(doc.seoKeywords), 'SEO 描述': str(doc.seoDescription),
				},
			};
		}
		if (m[1] === 'categories') {
			const doc = await client.fetch<Record<string, unknown> | null>(`*[_id == $id][0]{ name, "slug": slug.current, isLive, "full": @ }`, { id });
			return doc ? { target: String(doc.name ?? ''), full: fingerprint(doc.full), values: { 分類名稱: str(doc.name), 網址代號: str(doc.slug), '活體／水草（僅限宅配）': str(Boolean(doc.isLive)) } } : { values: {} };
		}
		const doc = await client.fetch<Record<string, unknown> | null>(`*[_id == $id][0]{ title, "slug": slug.current, content, "images": count(promoImages), "full": @ }`, { id });
		return doc ? { target: String(doc.title ?? ''), full: fingerprint(doc.full), values: { 標題: str(doc.title), 網址代號: str(doc.slug), 內容: str(doc.content), 圖片數: str(doc.images) } } : { values: {} };
	}

	// 訂單
	const orderNumber = p.match(/^\/shop\/orders\/([^/]+)/)?.[1];
	if (orderNumber) {
		const [o] = await getDb().select().from(orders).where(eq(orders.orderNumber, decodeURIComponent(orderNumber))).limit(1);
		if (!o) return null;
		const addr = (o.shippingAddress ?? {}) as Record<string, unknown>;
		const shipment = (o.logistics ?? {}) as Record<string, unknown>;
		return {
			full: fingerprint(o),
			values: {
				訂單狀態: str(o.status), 付款狀態: str(o.paymentStatus), 出貨狀態: str(o.shippingStatus),
				收件人: str(addr.recipientName ?? addr.name), 電話: str(addr.phone), 地址: str([addr.city, addr.district, addr.address ?? addr.line1].filter(Boolean).join('')),
				訂單備註: str(o.note), 寄件代碼: str(shipment.paymentNo),
			},
		};
	}

	// 折扣碼（點數回饋頁不是折扣碼）
	if (p.startsWith('/shop/discounts') && !p.startsWith('/shop/discounts/points')) {
		const id = field(f, 'id');
		const code = field(f, 'code').toUpperCase().replace(/\s+/g, '');
		const where = id ? eq(discountCodes.id, id) : code ? eq(discountCodes.code, code) : null;
		if (!where) return null;
		const [d] = await getDb().select().from(discountCodes).where(where).limit(1);
		if (!d) return { values: {}, target: code };
		return {
			target: d.code,
			full: fingerprint(d),
			values: {
				代碼: d.code, 說明: str(d.description), 折扣方式: { AMOUNT: '折抵金額', PERCENT: '打折', FREE_SHIPPING: '免運' }[d.type] ?? d.type,
				折扣值: str(d.value), 最高折抵: str(d.maxDiscount), 最低消費: money(d.minSubtotal), 開始: str(d.startsAt), 結束: str(d.endsAt),
				總次數上限: str(d.usageLimit), 每人限用: str(d.perUserLimit), 限首購: str(d.firstOrderOnly), 排除活體: str(d.excludeLive), 自動套用: str(d.autoApply), 啟用: str(d.isActive),
			},
		};
	}

	// 運費、匯款帳戶
	if (p.startsWith('/shop/shipping')) {
		if (field(f, '_form') === 'bank') {
			const b = await getBankTransferInfo();
			return { full: fingerprint(b), values: { 銀行: str(b.bankName), 戶名: str(b.accountName), 帳號: str(b.accountNumber) } };
		}
		const id = field(f, 'id');
		if (!id) return null;
		const [m] = await getDb().select().from(shippingMethods).where(eq(shippingMethods.id, id)).limit(1);
		return m ? { target: m.name, full: fingerprint(m), values: { 名稱: m.name, 運費: `$${m.fee}`, 免運門檻: m.freeShippingThreshold == null ? '不提供' : `$${m.freeShippingThreshold}`, 啟用: str(m.isActive) } } : null;
	}

	// 會員
	if (p.startsWith('/shop/members')) {
		const userId = field(f, 'userId');
		if (!userId) return null;
		const m = await getAdminMember(userId);
		if (!m) return null;
		return { target: m.displayName ?? m.name, full: fingerprint([m.name, m.displayName, m.email, m.phone, m.bankAccountLastFive, m.note]), values: { 姓名: str(m.name), 暱稱: str(m.displayName), Email: str(m.email), 手機: str(m.phone), 匯款末五碼: str(m.bankAccountLastFive), 後台備註: str(m.note) } };
	}

	// 夥伴權限
	if (p.startsWith('/shop/admins') && field(f, 'intent') === 'permissions') {
		const allowed = await getPartnerPermissions();
		return { values: Object.fromEntries(PERMISSIONS.map((perm) => [`夥伴可用：${perm.label}`, allowed.has(perm.key) ? '開' : '關'])) };
	}

	// 夥伴名單
	if (p.startsWith('/shop/admins')) {
		const list = await getDb().select({ email: adminUsers.email }).from(adminUsers).orderBy(adminUsers.email);
		return { values: {}, full: fingerprint(list) };
	}

	// 供應廠商
	if (path.startsWith('/api/admin/suppliers') || p.startsWith('/shop/suppliers')) {
		const list = await getSuppliers();
		return { full: fingerprint(list), values: { 廠商: str(list.map((s) => s.name)), 前台顯示: str(list.filter((s) => s.visible).map((s) => s.name)) } };
	}

	// 價格／庫存清單頁（表單送出）
	if (p.startsWith('/shop/products')) {
		const row = (await listAdminSkus()).find((r) => r.productSkuId === field(f, 'productSkuId'));
		return row ? { target: row.productName, full: fingerprint(row), values: { 售價: money(row.sellingPrice), 庫存: row.onHand < 0 ? '不限量' : String(row.onHand), 販售: str(row.saleEnabled) } } : null;
	}

	// 首頁陳列：顧客評價、公告條、輪播圖
	if (path.startsWith('/api/admin/home-reviews')) return { values: {}, full: fingerprint(await getHomeReviews()) };
	if (path.startsWith('/api/admin/announcement')) {
		const bar = await getAnnouncementBar();
		return { full: fingerprint(bar), values: { 公告條: str(bar.enabled), 只在首頁: str(bar.homeOnly), ...Object.fromEntries(bar.items.map((item, i) => [`公告 ${i + 1}`, str(`${item.badge ? `［${item.badge}］` : ''}${item.text}`)])) } };
	}
	if (path.startsWith('/api/admin/hero-slides')) {
		const slides = await getHeroSlides();
		return { full: fingerprint(slides), values: Object.fromEntries(slides.map((s, i) => [`輪播 ${i + 1}`, str(`${s.title || '（無標題）'}${s.href ? ` → ${s.href}` : ''}`)])) };
	}
	return null;
}

/** 前後都讀得到、而且完整內容相同＝按了儲存但資料沒變 */
export function isUnchanged(before: Snapshot | null, after: Snapshot | null): boolean {
	return Boolean(before && after) && before!.full === after!.full && diffSnapshots(before, after).length === 0;
}

/** 比對前後快照，只留下有變的欄位 */
export function diffSnapshots(before: Snapshot | null, after: Snapshot | null): Change[] {
	if (!before && !after) return [];
	const b = before?.values ?? {};
	const a = after?.values ?? {};
	const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])];
	return keys
		.filter((k) => (b[k] ?? '—') !== (a[k] ?? '—'))
		.slice(0, 40)
		.map((k) => ({ f: k, b: b[k] ?? '（無）', a: a[k] ?? '（已移除）' }));
}
