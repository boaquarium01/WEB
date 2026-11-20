import type { APIRoute } from 'astro';
import { upsertCartItem } from '../../../lib/services/cart';

export const prerender = false;

export const POST: APIRoute = async (context) => {
	const user = context.locals.user;
	const wantsJson = context.request.headers.get('accept')?.includes('application/json');
	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
	const form = await context.request.formData();
	const returnTo = String(form.get('returnTo') ?? '/cart');
	const productSkuId = String(form.get('productSkuId') ?? '');
	const quantity = Number(form.get('quantity') ?? 1);
	const buyNow = String(form.get('intent') ?? '') === 'buy-now';

	if (!user) {
		const next = encodeURIComponent(returnTo);
		if (wantsJson) return json({ redirect: `/account/login?next=${next}` }, 401);
		return context.redirect(`/account/login?next=${next}`);
	}

	try {
		// 直接購買：數量改成這次選的（不累加），且只結帳這一項；一般加入購物車則累加
		const { cartItemId, itemCount } = await upsertCartItem(user.id, productSkuId, quantity, buyNow ? 'set' : 'add');
		const checkoutUrl = cartItemId ? `/checkout?item=${encodeURIComponent(cartItemId)}` : '/checkout';
		if (wantsJson) return json({ itemCount, ...(buyNow ? { redirect: checkoutUrl } : {}) });
		if (buyNow) return context.redirect(checkoutUrl);
		const sep = returnTo.includes('?') ? '&' : '?';
		return context.redirect(`${returnTo}${sep}added=1`);
	} catch (error) {
		const message =
			error instanceof Error ? error.message : '加入購物車失敗';
		if (wantsJson) return json({ error: message }, 400);
		const sep = returnTo.includes('?') ? '&' : '?';
		return context.redirect(
			`${returnTo}${sep}error=${encodeURIComponent(message)}`,
		);
	}
};
