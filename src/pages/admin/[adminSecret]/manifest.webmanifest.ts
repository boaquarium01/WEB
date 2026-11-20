/**
 * 後台專用的「加入主畫面」設定：名稱與前台分開，開啟後直接進後台。
 * 放在後台密鑰路徑底下，只有登入的管理員讀得到（Layout 以 use-credentials 載入）。
 */
import type { APIRoute } from 'astro';
import { getAdminBasePath } from '../../../lib/admin/path';

export const prerender = false;

export const GET: APIRoute = () => {
	const base = getAdminBasePath();
	const manifest = {
		name: '水博館水族｜後台',
		short_name: '水博館後台',
		description: '水博館水族官方網站後台：訂單、商品、庫存與會員管理',
		id: `${base}/`,
		start_url: `${base}/shop`,
		scope: `${base}/`,
		icons: [
			{ src: '/admin-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
			{ src: '/admin-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
		],
		theme_color: '#ffffff',
		background_color: '#ffffff',
		display: 'standalone',
	};
	return new Response(JSON.stringify(manifest), {
		headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'private, no-store' },
	});
};
