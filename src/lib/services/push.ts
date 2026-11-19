/**
 * 網頁推播（顧客端）：訂閱管理與發送。
 *
 * 環境變數（未設定時整個功能自動略過，不影響下單與後台操作）：
 * - VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY  推播金鑰（base64url 格式）
 * - VAPID_SUBJECT                         聯絡方式，例如 mailto:you@example.com
 */
import { buildPushHTTPRequest } from '@pushforge/builder';
import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from '../db/client';
import { pushSubscriptions } from '../db/schema';

function readEnv(name: string): string {
	const fromProcess = typeof process !== 'undefined' ? process.env?.[name] : undefined;
	const fromMeta = (import.meta.env as Record<string, string | undefined> | undefined)?.[name];
	return String(fromProcess ?? fromMeta ?? '').trim();
}

export function getVapidPublicKey(): string {
	return readEnv('VAPID_PUBLIC_KEY');
}

export function isPushConfigured(): boolean {
	return Boolean(readEnv('VAPID_PUBLIC_KEY') && readEnv('VAPID_PRIVATE_KEY'));
}

/** 把 base64url 金鑰組成 Web Crypto 使用的 JWK（公鑰是 0x04 + X + Y，各 32 bytes） */
function vapidJwk(): JsonWebKey {
	const publicKey = Buffer.from(readEnv('VAPID_PUBLIC_KEY'), 'base64url');
	return {
		kty: 'EC',
		crv: 'P-256',
		x: publicKey.subarray(1, 33).toString('base64url'),
		y: publicKey.subarray(33, 65).toString('base64url'),
		d: readEnv('VAPID_PRIVATE_KEY'),
	};
}

export type BrowserSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

/** 開啟通知＝訂單進度＋優惠一起收（後台「通知」頁一個開關同時控制） */
export async function savePushSubscription(userId: string, subscription: BrowserSubscription, userAgent: string | null): Promise<void> {
	const db = getDb();
	await db
		.insert(pushSubscriptions)
		.values({ userId, endpoint: subscription.endpoint, p256dh: subscription.keys.p256dh, auth: subscription.keys.auth, userAgent, wantsOrder: true, wantsPromo: true })
		// 同一台裝置換了登入帳號時，訂閱改歸目前的會員
		.onConflictDoUpdate({
			target: pushSubscriptions.endpoint,
			set: { userId, p256dh: subscription.keys.p256dh, auth: subscription.keys.auth, userAgent, wantsOrder: true, wantsPromo: true },
		});
}

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
export type PushResult = 'sent' | 'failed' | 'gone';

/** 送一則推播到一台裝置；404／410 代表裝置已取消授權 */
export async function deliverPush(target: PushTarget, payload: Record<string, unknown>): Promise<PushResult> {
	try {
		const { endpoint, headers, body } = await buildPushHTTPRequest({
			privateJWK: vapidJwk(),
			subscription: { endpoint: target.endpoint as `https://${string}`, keys: { p256dh: target.p256dh, auth: target.auth } },
			message: { payload: { icon: '/web-app-manifest-192x192.png', badge: '/favicon-96x96.png', ...payload }, adminContact: (readEnv('VAPID_SUBJECT') || 'mailto:noreply@example.com') as `mailto:${string}`, options: { ttl: 60 * 60 * 23 } },
		});
		const response = await fetch(endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(5000) });
		if (response.ok) return 'sent';
		if (response.status === 404 || response.status === 410) return 'gone';
		console.error('[push] 發送失敗：', response.status);
		return 'failed';
	} catch (error) {
		console.error('[push] 發送失敗：', error);
		return 'failed';
	}
}

/** 剛訂閱成功：馬上送一則「訂閱成功」到這台裝置 */
export async function sendWelcomePush(subscription: BrowserSubscription): Promise<boolean> {
	if (!isPushConfigured()) return false;
	const result = await deliverPush(
		{ endpoint: subscription.endpoint, p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
		{ title: '水博館水族｜通知已開啟 🎉', body: '訂閱成功！之後訂單進度、新魚到貨與優惠活動都會通知您。', url: '/account/orders', tag: 'welcome' },
	);
	return result === 'sent';
}

export async function removePushSubscription(userId: string, endpoint: string): Promise<void> {
	await getDb().delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}

export type PushMessage = { title: string; body: string; url: string; tag?: string };

/**
 * 推播給某位會員所有「開啟通知」的裝置。失敗只記 log，不會讓呼叫端（後台操作）失敗；
 * 裝置已取消授權（404／410）時自動刪除該筆訂閱。
 */
export async function sendOrderPush(userId: string, message: PushMessage): Promise<number> {
	if (!isPushConfigured()) return 0;
	try {
		const db = getDb();
		const rows = await db
			.select()
			.from(pushSubscriptions)
			.where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.wantsOrder, true), eq(pushSubscriptions.wantsPromo, true)));
		if (!rows.length) return 0;
		const payload = { ...message, icon: '/web-app-manifest-192x192.png', badge: '/favicon-96x96.png' };
		const privateJWK = vapidJwk();
		const adminContact = (readEnv('VAPID_SUBJECT') || 'mailto:noreply@example.com') as `mailto:${string}`;
		const gone: string[] = [];
		let sent = 0;
		await Promise.all(rows.map(async (row) => {
			try {
				const { endpoint, headers, body } = await buildPushHTTPRequest({
					privateJWK,
					subscription: { endpoint: row.endpoint as `https://${string}`, keys: { p256dh: row.p256dh, auth: row.auth } },
					message: { payload, adminContact, options: { ttl: 60 * 60 * 23 } },
				});
				const response = await fetch(endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(5000) });
				if (response.ok) sent += 1;
				else if (response.status === 404 || response.status === 410) gone.push(row.id);
				else console.error('[push] 發送失敗：', response.status);
			} catch (error) {
				console.error('[push] 發送失敗：', error);
			}
		}));
		if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
		if (sent) await db.update(pushSubscriptions).set({ lastSentAt: new Date() }).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.wantsOrder, true), eq(pushSubscriptions.wantsPromo, true)));
		return sent;
	} catch (error) {
		console.error('[push] sendOrderPush 失敗：', error);
		return 0;
	}
}
