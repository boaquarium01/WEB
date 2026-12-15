/**
 * GET /api/admin/audit?scope=products&target=商品名稱&page=1
 * 各後台分頁的「異動紀錄」：只回傳該分頁相關的紀錄，且要有該分頁的權限才看得到。
 */
import type { APIRoute } from 'astro';
import { AUDIT_SCOPES, isAuditScope, listScopedAuditLogs } from '../../../lib/admin/audit';

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });
	if (!locals.user || !locals.isAdmin) return json({ error: '沒有權限' }, 403);
	const scope = url.searchParams.get('scope') ?? '';
	if (!isAuditScope(scope)) return json({ error: '不支援的分頁' }, 400);
	if (!locals.adminPermissions?.has(AUDIT_SCOPES[scope].permission)) return json({ error: '沒有權限查看這一頁的異動紀錄' }, 403);
	try {
		return json(await listScopedAuditLogs({
			scope,
			target: url.searchParams.get('target')?.trim().slice(0, 120) || undefined,
			page: Number(url.searchParams.get('page')) || 1,
		}));
	} catch (error) {
		console.error('[audit] 讀取失敗', error);
		return json({ error: '異動紀錄暫時無法讀取，請稍後再試' }, 500);
	}
};
