import type { APIRoute } from 'astro';
import { trackDelivery } from '../../../lib/services/push-campaigns';

export const prerender = false;

/** 背景程式回報推播已顯示／被點擊（不需登入；只更新該筆送達紀錄的時間） */
export const POST: APIRoute = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { id?: unknown; event?: unknown } | null;
	const id = typeof body?.id === 'string' ? body.id : '';
	const event = body?.event === 'click' ? 'click' : body?.event === 'shown' ? 'shown' : null;
	if (id && event) await trackDelivery(id, event).catch((error) => console.error('[push] track', error));
	return new Response(null, { status: 204 });
};
