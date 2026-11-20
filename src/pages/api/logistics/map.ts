/**
 * GET /api/logistics/map?type=UNIMARTC2C&return=/checkout
 * 自動送出表單到綠界電子地圖；選好門市後綠界會 POST 回 /api/logistics/map-reply。
 */
import type { APIRoute } from 'astro';
import { saveReturnPath } from '../../../lib/ecpay/cvs-store-cookie';
import { isCvsSubType, mapForm } from '../../../lib/ecpay/logistics';
import { escapeHtml } from '../../../lib/email/templates';

export const GET: APIRoute = ({ url, cookies, request }) => {
	const type = url.searchParams.get('type');
	if (!isCvsSubType(type)) return new Response('不支援的超商類型', { status: 400 });
	saveReturnPath(cookies, url, url.searchParams.get('return') ?? '/checkout');
	const { action, fields } = mapForm(type, new URL('/api/logistics/map-reply', url.origin).toString(), '', /Mobi|Android|iPhone|iPad|iPod/i.test(request.headers.get('user-agent') ?? ''));
	const inputs = Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`).join('');
	const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>前往選擇門市…</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;color:#1f2d2c;background:#f6f9f8}p{font-size:15px}button{margin-top:8px;padding:10px 18px;border:0;border-radius:999px;background:#156a66;color:#fff;font-size:15px}</style></head>
<body><form id="f" method="post" action="${escapeHtml(action)}">${inputs}<p>正在前往超商門市地圖…</p><noscript><button type="submit">前往選擇門市</button></noscript></form>
<script>document.getElementById('f').submit()</script></body></html>`;
	return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
};
