/**
 * 後台自訂推播：發送、測試、追蹤（顯示／點擊），以及訂閱者管理。
 * 對象是「開啟通知」的裝置；每台裝置一筆送達紀錄，背景程式回報顯示與點擊。
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { customers, pushCampaigns, pushDeliveries, pushSubscriptions, user } from '../db/schema';
import { deliverPush, isPushConfigured, type PushResult } from './push';

export type CampaignInput = { title: string; body: string; url: string };

/** 檢查推播內容；連結只允許本站路徑或本站網址 */
export function normalizeCampaign(input: CampaignInput, origin: string): CampaignInput {
	const title = input.title.trim();
	const body = input.body.trim();
	let url = input.url.trim() || '/';
	if (!title || title.length > 50) throw new Error('標題請填 1–50 字');
	if (!body || body.length > 150) throw new Error('內容請填 1–150 字');
	if (/^https?:\/\//i.test(url)) {
		const parsed = new URL(url);
		if (parsed.origin !== origin) throw new Error('連結只能是本站網址（例如 /promo/xxx 或 /product/xxx）');
		url = parsed.pathname + parsed.search + parsed.hash;
	}
	if (!url.startsWith('/') || url.startsWith('//')) throw new Error('連結請以 / 開頭，例如 /promo/weekly-fish');
	return { title, body, url };
}

/** 測試發送：只送給目前登入的管理員自己的裝置，不列入紀錄 */
export async function sendTestCampaign(userId: string, input: CampaignInput): Promise<number> {
	if (!isPushConfigured()) throw new Error('推播金鑰尚未設定');
	const rows = await getDb().select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
	if (!rows.length) throw new Error('您這個帳號還沒有在任何裝置開啟通知，請先到前台「我的訂單」開啟通知');
	const results = await Promise.all(rows.map((row) => deliverPush(row, { ...input, title: `[測試] ${input.title}`, tag: 'campaign-test' })));
	return results.filter((r) => r === 'sent').length;
}

/** 正式發送給所有「開啟通知」的裝置，並逐筆記錄 */
export async function sendCampaign(input: CampaignInput, createdBy: string | null): Promise<{ id: string; target: number; sent: number; failed: number }> {
	if (!isPushConfigured()) throw new Error('推播金鑰尚未設定');
	const db = getDb();
	const rows = await db.select().from(pushSubscriptions).where(and(eq(pushSubscriptions.wantsPromo, true), eq(pushSubscriptions.wantsOrder, true)));
	if (!rows.length) throw new Error('目前沒有開啟通知的訂閱者');
	const [campaign] = await db.insert(pushCampaigns).values({ ...input, createdBy, targetCount: rows.length }).returning({ id: pushCampaigns.id });
	const deliveries = await db
		.insert(pushDeliveries)
		.values(rows.map((row) => ({ campaignId: campaign.id, subscriptionId: row.id, userId: row.userId, status: 'pending' })))
		.returning({ id: pushDeliveries.id, subscriptionId: pushDeliveries.subscriptionId });
	const bySub = new Map(rows.map((row) => [row.id, row]));
	const outcome: { id: string; subscriptionId: string; result: PushResult }[] = [];
	// 一次送 20 台，避免同時連線過多
	for (let i = 0; i < deliveries.length; i += 20) {
		const chunk = deliveries.slice(i, i + 20);
		outcome.push(...(await Promise.all(chunk.map(async (d) => ({
			id: d.id,
			subscriptionId: d.subscriptionId!,
			result: await deliverPush(bySub.get(d.subscriptionId!)!, { ...input, tag: `campaign-${campaign.id}`, deliveryId: d.id }),
		})))));
	}
	for (const status of ['sent', 'failed', 'gone'] as const) {
		const ids = outcome.filter((o) => o.result === status).map((o) => o.id);
		if (ids.length) await db.update(pushDeliveries).set({ status }).where(inArray(pushDeliveries.id, ids));
	}
	const gone = outcome.filter((o) => o.result === 'gone').map((o) => o.subscriptionId);
	if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
	const sent = outcome.filter((o) => o.result === 'sent').length;
	const failed = outcome.length - sent;
	await db.update(pushCampaigns).set({ sentAt: new Date(), sentCount: sent, failedCount: failed }).where(eq(pushCampaigns.id, campaign.id));
	return { id: campaign.id, target: rows.length, sent, failed };
}

/** 背景程式回報：裝置已顯示（shown）或顧客點了通知（click） */
export async function trackDelivery(deliveryId: string, event: 'shown' | 'click'): Promise<void> {
	if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) return;
	const now = new Date();
	const set = event === 'click'
		? { clickedAt: sql`coalesce(${pushDeliveries.clickedAt}, ${now})`, shownAt: sql`coalesce(${pushDeliveries.shownAt}, ${now})` }
		: { shownAt: sql`coalesce(${pushDeliveries.shownAt}, ${now})` };
	await getDb().update(pushDeliveries).set(set).where(eq(pushDeliveries.id, deliveryId));
}

// ── 後台查詢 ──

export async function listCampaigns() {
	return getDb()
		.select({
			id: pushCampaigns.id, title: pushCampaigns.title, body: pushCampaigns.body, url: pushCampaigns.url,
			createdAt: pushCampaigns.createdAt, sentAt: pushCampaigns.sentAt, targetCount: pushCampaigns.targetCount,
			sentCount: pushCampaigns.sentCount, failedCount: pushCampaigns.failedCount,
			shownCount: sql<number>`(select count(*)::int from push_deliveries d where d.campaign_id = ${pushCampaigns.id} and d.shown_at is not null)`,
			clickCount: sql<number>`(select count(*)::int from push_deliveries d where d.campaign_id = ${pushCampaigns.id} and d.clicked_at is not null)`,
		})
		.from(pushCampaigns)
		.orderBy(desc(pushCampaigns.createdAt))
		.limit(50);
}

export async function campaignRecipients(campaignId: string) {
	return getDb()
		.select({ id: pushDeliveries.id, status: pushDeliveries.status, shownAt: pushDeliveries.shownAt, clickedAt: pushDeliveries.clickedAt, name: user.name, email: user.email, phone: customers.phone })
		.from(pushDeliveries)
		.leftJoin(user, eq(user.id, pushDeliveries.userId))
		.leftJoin(customers, eq(customers.userId, pushDeliveries.userId))
		.where(eq(pushDeliveries.campaignId, campaignId))
		.orderBy(sql`${pushDeliveries.clickedAt} desc nulls last`, sql`${pushDeliveries.shownAt} desc nulls last`);
}

export async function listSubscribers() {
	return getDb()
		.select({ id: pushSubscriptions.id, userAgent: pushSubscriptions.userAgent, wantsOrder: pushSubscriptions.wantsOrder, wantsPromo: pushSubscriptions.wantsPromo, createdAt: pushSubscriptions.createdAt, lastSentAt: pushSubscriptions.lastSentAt, name: user.name, email: user.email, phone: customers.phone })
		.from(pushSubscriptions)
		.leftJoin(user, eq(user.id, pushSubscriptions.userId))
		.leftJoin(customers, eq(customers.userId, pushSubscriptions.userId))
		.orderBy(desc(pushSubscriptions.createdAt));
}

export async function setSubscriberFlags(id: string, flags: { wantsOrder?: boolean; wantsPromo?: boolean }) {
	await getDb().update(pushSubscriptions).set(flags).where(eq(pushSubscriptions.id, id));
}

export async function deleteSubscriber(id: string) {
	await getDb().delete(pushSubscriptions).where(eq(pushSubscriptions.id, id));
}

export async function deleteCampaign(id: string) {
	await getDb().delete(pushCampaigns).where(eq(pushCampaigns.id, id));
}

/** 裝置名稱（從瀏覽器資訊粗略判斷） */
export function deviceLabel(ua: string | null): string {
	if (!ua) return '未知裝置';
	const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : '其他';
	const browser = /EdgA?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
	return browser ? `${os}・${browser}` : os;
}
