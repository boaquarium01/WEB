/**
 * 訂單狀態變更時通知顧客（推播＋Email）。失敗只記 log，不影響呼叫端。
 */
import { isSyntheticProviderEmail } from '../auth/policies.js';
import { sendAuthEmail } from '../email/adapter';
import { orderCancelledEmail } from '../email/templates';
import { getPublicEnv } from '../env';
import { getAdminOrder } from './admin-orders';
import { sendOrderPush } from './push';

const orderPath = (orderNumber: string) => `/account/orders/${encodeURIComponent(orderNumber)}`;

function absoluteUrl(path: string, origin?: string): string {
	let base = origin ?? '';
	if (!base) {
		try { base = String(getPublicEnv().PUBLIC_SITE_URL ?? ''); } catch { base = ''; }
	}
	return base ? new URL(path, base).toString() : path;
}

/** 下單成功推播（Email 確認信由結帳頁另外寄） */
export async function pushOrderCreated(userId: string, orderNumber: string, total: number): Promise<void> {
	await sendOrderPush(userId, {
		title: '訂單成立，感謝您的訂購 🐟',
		body: `訂單 ${orderNumber}，金額 NT$${total.toLocaleString('zh-TW')}。請於 72 小時內完成轉帳並回報末五碼。`,
		url: orderPath(orderNumber),
		tag: `order-${orderNumber}`,
	});
}

/** 訂單取消：推播＋Email。回傳是否有通知到（給後台提示用） */
export async function notifyOrderCancelled(orderNumber: string, options?: { reason?: string; origin?: string }): Promise<{ pushed: number; emailed: boolean }> {
	const result = { pushed: 0, emailed: false };
	try {
		const order = await getAdminOrder(orderNumber);
		if (!order) return result;
		const reason = options?.reason;
		if (order.userId) {
			result.pushed = await sendOrderPush(order.userId, {
				title: '您的訂單已取消',
				body: `訂單 ${order.orderNumber} 已取消${reason ? `（${reason}）` : ''}。如有疑問請聯絡我們。`,
				url: orderPath(order.orderNumber),
				tag: `order-${order.orderNumber}`,
			});
		}
		if (order.customerEmail && order.customerEmailVerified && !isSyntheticProviderEmail(order.customerEmail)) {
			result.emailed = await sendAuthEmail({ to: order.customerEmail, ...orderCancelledEmail(order, absoluteUrl(orderPath(order.orderNumber), options?.origin), reason) });
		}
	} catch (error) {
		console.error(`[order-notify] 取消通知 ${orderNumber} 失敗：`, error);
	}
	return result;
}
