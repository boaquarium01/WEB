/**
 * GET /robots.txt：只有正式網域可被收錄並附上網站地圖；測試站一律禁止收錄。
 * （測試站通常已被 src/worker.ts 先攔下，這裡再擋一次以防萬一）
 */
import type { APIRoute } from 'astro';

export const prerender = false;

const INDEXABLE_HOSTS = new Set(['boaquarium.com', 'www.boaquarium.com']);

export const GET: APIRoute = ({ url }) => {
	const body = INDEXABLE_HOSTS.has(url.hostname)
		? `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /account\nDisallow: /cart\nDisallow: /checkout\n\nSitemap: https://boaquarium.com/sitemap.xml\n`
		: 'User-agent: *\nDisallow: /\n';
	return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
};
