/**
 * 超商店到店：後台建立寄件單、接收綠界狀態回報。
 */
import { eq, inArray, sql } from 'drizzle-orm';
import { getSanityClient } from '../sanity/client';
import { getDb } from '../db/client';
import { orderItems, orders, products } from '../db/schema';
import {
	ARRIVED_CODES,
	CVS_LABEL,
	PICKED_UP_CODES,
	RETURNED_CODES,
	createCvsShipment,
	isCvsSubType,
	fullStoreName,
	verifyCheckMac,
	type OrderLogistics,
} from '../ecpay/logistics';
import type { ShippingAddressSnapshot } from './checkout';
import { sendOrderPush } from './push';

/** 後台按「建立寄件單」：向綠界取得寄件代碼並存到訂單 */
export async function createShipmentForOrder(orderNumber: string, origin: string): Promise<OrderLogistics> {
	const db = getDb();
	const [order] = await db.select().from(orders).where(eq(orders.orderNumber, orderNumber)).limit(1);
	if (!order) throw new Error('找不到訂單');
	const address = order.shippingAddress as ShippingAddressSnapshot;
	if (!isCvsSubType(address.cvsSubType) || !address.cvsStoreId) throw new Error('這筆訂單不是超商取貨');
	if (order.status === 'CANCELLED') throw new Error('訂單已取消，不能建立寄件單');
	if (order.paymentStatus !== 'PAID') throw new Error('請先確認收款再建立寄件單');
	const existing = order.logistics as OrderLogistics | null;
	if (existing?.paymentNo) throw new Error('這筆訂單已經建立過寄件單');
	const items = await db.select({ name: orderItems.productName }).from(orderItems).where(eq(orderItems.orderId, order.id));
	const logistics = await createCvsShipment({
		orderNumber: order.orderNumber,
		subType: address.cvsSubType,
		storeId: address.cvsStoreId,
		receiverName: address.recipientName,
		receiverPhone: address.phone,
		goodsAmount: order.total,
		goodsName: items[0]?.name ? `${items[0].name}${items.length > 1 ? '等' : ''}` : '水族用品',
		replyUrl: new URL('/api/logistics/status', origin).toString(),
		orderedAt: order.createdAt,
	});
	await db.update(orders).set({ logistics, updatedAt: new Date() }).where(eq(orders.id, order.id));
	return logistics;
}

/** 綠界狀態回報 */
export async function recordLogisticsStatus(params: Record<string, string>): Promise<void> {
	if (!verifyCheckMac(params)) throw new Error('CheckMacValue 驗證失敗');
	const tradeNo = params.MerchantTradeNo;
	if (!tradeNo) throw new Error('缺少 MerchantTradeNo');
	const db = getDb();
	const [order] = await db.select().from(orders).where(sql`${orders.logistics}->>'merchantTradeNo' = ${tradeNo}`).limit(1);
	if (!order) return; // 舊單或測試單，直接回 OK 讓綠界不再重送
	const prev = order.logistics as OrderLogistics;
	const code = String(params.RtnCode ?? '');
	if (prev.statusCode === code) return; // 同一狀態重送
	const next: OrderLogistics = { ...prev, statusCode: code, statusMessage: params.RtnMsg ?? '', statusAt: new Date().toISOString() };
	await db.update(orders).set({ logistics: next, updatedAt: new Date() }).where(eq(orders.id, order.id));

	const store = (order.shippingAddress as ShippingAddressSnapshot).cvsStoreName ?? '';
	const brand = CVS_LABEL[prev.subType];
	const url = `/account/orders/${encodeURIComponent(order.orderNumber)}`;
	const tag = `order-${order.orderNumber}`;
	if (ARRIVED_CODES.has(code)) {
		await sendOrderPush(order.userId, { title: '商品已到門市，請前往取貨 📦', body: `訂單 ${order.orderNumber} 已送達 ${fullStoreName(prev.subType, store)}，請於 7 天內攜帶證件取貨。`, url, tag });
	} else if (PICKED_UP_CODES.has(code)) {
		await sendOrderPush(order.userId, { title: '取貨完成，感謝您的訂購 🐟', body: `訂單 ${order.orderNumber} 已完成取貨，祝您養魚順利！`, url, tag });
	} else if (RETURNED_CODES.has(code)) {
		await sendOrderPush(order.userId, { title: '包裹未取，已退回店家', body: `訂單 ${order.orderNumber} 逾期未取已退回，如需重寄請與我們聯絡。`, url, tag });
	}
}

/**
 * 購物車是否含「僅限宅配」的商品：看商品分類的「活體／水草（僅限宅配）」開關，或商品本身的「僅限宅配」開關。
 * 讀不到分類時保守視為僅限宅配，避免活體被寄到超商。
 */
export async function hasLiveProducts(productIds: string[]): Promise<boolean> {
	return (await liveProductIds(productIds)).size > 0;
}

/** 回傳「僅限宅配」的商品 id（資料庫 id）；讀不到分類的商品也算在內 */
export async function liveProductIds(productIds: string[]): Promise<Set<string>> {
	const unique = [...new Set(productIds)];
	if (!unique.length) return new Set();
	const rows = await getDb().select({ id: products.id, sanityId: products.sanityProductId }).from(products).where(inArray(products.id, unique));
	const sanityIds = rows.map((row) => row.sanityId).filter((id): id is string => Boolean(id));
	const docs = sanityIds.length
		? await getSanityClient().withConfig({ useCdn: false }).fetch<Array<{ _id: string; live: boolean | null }>>(
			`*[_type == "product" && _id in $ids]{ _id, "live": category->isLive == true || homeDeliveryOnly == true }`,
			{ ids: sanityIds },
		)
		: [];
	const liveBySanity = new Map(docs.map((doc) => [doc._id, doc.live === true]));
	const live = new Set<string>();
	for (const row of rows) {
		if (!row.sanityId || !liveBySanity.has(row.sanityId) || liveBySanity.get(row.sanityId)) live.add(row.id);
	}
	for (const id of unique) if (!rows.some((row) => row.id === id)) live.add(id);
	return live;
}
