import type { APIRoute } from 'astro';
import { readSanityProjectDataset } from '../../../lib/sanity/env';

export const prerender = false;

/**
 * 後台裁切圖片用：由伺服器代為讀取 Sanity 原圖（瀏覽器直接讀 cdn.sanity.io 會被 CORS 擋下）。
 * 只允許本站 Sanity 專案的圖片網址；需後台登入（由 middleware 檢查 /api/admin/*）。
 */
export const GET: APIRoute = async ({ url, locals }) => {
	if (!locals.user || !locals.isAdmin) return new Response('Forbidden', { status: 403 });
	const { projectId } = readSanityProjectDataset();
	let target: URL;
	try {
		target = new URL(url.searchParams.get('url') ?? '');
	} catch {
		return new Response('Bad Request', { status: 400 });
	}
	if (target.protocol !== 'https:' || target.hostname !== 'cdn.sanity.io' || !target.pathname.startsWith(`/images/${projectId}/`)) {
		return new Response('Forbidden', { status: 403 });
	}
	target.search = '?w=2000&fm=webp&q=92';
	const response = await fetch(target.toString());
	if (!response.ok) return new Response('Not Found', { status: 404 });
	return new Response(response.body, {
		headers: { 'Content-Type': response.headers.get('content-type') ?? 'image/webp', 'Cache-Control': 'private, max-age=300' },
	});
};
