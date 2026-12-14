import type { APIRoute } from 'astro';
import { saveSuppliers } from '../../../lib/services/suppliers';

export const prerender = false;

/** 後台儲存供應廠商清單（/api/admin/* 已由 middleware 檢查管理員） */
export const POST: APIRoute = async ({ locals, request }) => {
	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
	if (!locals.user || !locals.isAdmin) return json({ error: '沒有權限' }, 403);
	try {
		const value = await saveSuppliers(await request.json(), String(locals.user.email ?? ''));
		return json({ ok: true, value });
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : '儲存失敗' }, 400);
	}
};
