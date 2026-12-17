import type { APIRoute } from 'astro';
import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from '../../../lib/db/client';
import { products, shippingMethods } from '../../../lib/db/schema';
import { getCartView } from '../../../lib/services/cart';
import { DiscountError, quoteDiscount } from '../../../lib/services/discounts';
import { getLoyaltySettings, getMemberTierKey, getPointsBalance } from '../../../lib/services/loyalty';
import { applyTierShipping, boostLabel, computeEarn, getTier, maxRedeemable, pointsToDollars } from '../../../lib/services/loyalty-rules';
import { getShippingFee } from '../../../lib/services/shipping';

export const prerender = false;

/**
 * 結帳頁試算點數：可折抵多少、勾選後總額、完成後可得幾點。
 * 金額全部在伺服器重算；實際下單時 placeOrderFromCart 會再算一次。
 */
export const POST: APIRoute = async ({ locals, request }) => {
	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
	const user = locals.user;
	if (!user) return json({ error: '請先登入' }, 401);
	let body: { shippingMethodId?: unknown; cartItemIds?: unknown; code?: unknown; usePoints?: unknown };
	try {
		body = await request.json();
	} catch {
		return json({ error: '資料格式錯誤' }, 400);
	}
	try {
		const settings = await getLoyaltySettings();
		if (!settings.enabled) return json({ enabled: false });
		const db = getDb();
		const cart = await getCartView(user.id);
		const selected = Array.isArray(body.cartItemIds) ? new Set(body.cartItemIds.map(String)) : null;
		const items = selected ? cart.items.filter((item) => selected.has(item.cartItemId)) : cart.items;
		if (!items.length) return json({ error: '購物車是空的' }, 400);
		const [rawMethod] = await db.select({ fee: shippingMethods.fee, freeShippingThreshold: shippingMethods.freeShippingThreshold })
			.from(shippingMethods)
			.where(and(eq(shippingMethods.id, String(body.shippingMethodId ?? '')), eq(shippingMethods.isActive, true)))
			.limit(1);
		const [tierKey, balance, types] = await Promise.all([
			getMemberTierKey(user.id, db),
			getPointsBalance(user.id, db),
			db.select({ id: products.id, productType: products.productType }).from(products).where(inArray(products.id, [...new Set(items.map((item) => item.productId))])),
		]);
		const method = rawMethod ? applyTierShipping(settings, tierKey, rawMethod) : null;
		const typeById = new Map(types.map((row) => [row.id, row.productType]));
		const lines = items.map((item) => ({ productId: item.productId, productType: typeById.get(item.productId) ?? null, lineSubtotal: item.lineTotal }));
		const subtotal = lines.reduce((sum, line) => sum + line.lineSubtotal, 0);
		let discount = 0;
		let goodsDiscount = 0;
		let shippingFee = method ? getShippingFee(method, subtotal) : 0;
		const code = String(body.code ?? '').trim();
		if (code && method) {
			try {
				const quote = await quoteDiscount(db, { code, userId: user.id, lines, shippingMethod: method });
				discount = quote.discount;
				goodsDiscount = quote.goodsDiscount;
				shippingFee = quote.shippingFee;
			} catch (error) {
				if (!(error instanceof DiscountError)) throw error;
			}
		}
		const maxUsable = maxRedeemable(settings, balance, subtotal - goodsDiscount);
		const pointsUsed = body.usePoints === true ? maxUsable : 0;
		const pointsDiscount = pointsToDollars(settings, pointsUsed);
		const earn = computeEarn(settings, {
			tier: tierKey,
			at: new Date(),
			lines: lines.map((line) => ({ productId: line.productId, category: line.productType, lineSubtotal: line.lineSubtotal })),
			goodsDiscount,
			pointsDiscount,
		});
		const tier = getTier(settings, tierKey);
		return json({
			enabled: true,
			tierName: tier.name,
			tierFreeShipping: tier.freeShipping,
			balance,
			unit: settings.redeemUnit,
			maxUsable,
			maxDiscount: pointsToDollars(settings, maxUsable),
			pointsUsed,
			pointsDiscount,
			shippingFee,
			discount,
			total: subtotal + shippingFee - discount - pointsDiscount,
			earn: earn.points,
			boost: earn.boosts.length ? earn.boosts.map((b) => `${b.name} ${boostLabel(b)}`).join('、') : null,
			awardDelayDays: settings.awardDelayDays,
		});
	} catch (error) {
		console.error('[checkout] points quote failed', error);
		return json({ error: '點數暫時無法使用' }, 500);
	}
};
