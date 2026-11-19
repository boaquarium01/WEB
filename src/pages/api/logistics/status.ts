/**
 * POST /api/logistics/status：綠界主動回報物流狀態（伺服器對伺服器）。
 * 驗證 CheckMacValue → 更新訂單 logistics → 到店／已取貨時推播顧客。必須回 "1|OK"。
 */
import type { APIRoute } from 'astro';
import { recordLogisticsStatus } from '../../../lib/services/cvs-shipping';

export const POST: APIRoute = async ({ request }) => {
	const form = await request.formData().catch(() => null);
	const params: Record<string, string> = {};
	form?.forEach((value, key) => { params[key] = String(value); });
	try {
		await recordLogisticsStatus(params);
		return new Response('1|OK', { headers: { 'Content-Type': 'text/plain' } });
	} catch (error) {
		console.error('[logistics] 狀態回報處理失敗：', error);
		return new Response(`0|${error instanceof Error ? error.message : 'error'}`, { status: 400, headers: { 'Content-Type': 'text/plain' } });
	}
};
