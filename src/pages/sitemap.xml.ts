/**
 * GET /sitemap.xml：給搜尋引擎的網站地圖，每次讀取時依目前上架商品、分類、促銷頁自動產生。
 * 網址一律用目前網域（正式站 boaquarium.com；測試站另有 robots.txt 擋收錄）。
 */
import type { APIRoute } from 'astro';
import { listCatalogCategories, listCatalogProducts } from '../lib/services/catalog';
import { getAllPromotionSlugs } from '../lib/sanity/fetchPromotions';

export const prerender = false;

const escapeXml = (value: string) => value.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

export const GET: APIRoute = async ({ url }) => {
	const origin = url.origin;
	const entries: Array<{ path: string; priority: string; changefreq: string }> = [
		{ path: '/', priority: '1.0', changefreq: 'daily' },
		{ path: '/products/1', priority: '0.9', changefreq: 'daily' },
		{ path: '/shopping-guide', priority: '0.5', changefreq: 'monthly' },
		{ path: '/terms', priority: '0.2', changefreq: 'yearly' },
		{ path: '/privacy', priority: '0.2', changefreq: 'yearly' },
	];

	const [categories, products, promotions] = await Promise.all([
		listCatalogCategories().catch(() => []),
		listCatalogProducts().catch(() => []),
		getAllPromotionSlugs().catch(() => [] as string[]),
	]);
	for (const category of categories) {
		entries.push({ path: `/products/1?category=${encodeURIComponent(category.slug)}`, priority: '0.7', changefreq: 'daily' });
	}
	for (const slug of promotions) {
		entries.push({ path: `/promo/${encodeURIComponent(slug)}`, priority: '0.7', changefreq: 'weekly' });
	}
	for (const product of products) {
		if (!product.slug) continue;
		entries.push({ path: `/product/${encodeURIComponent(product.slug)}`, priority: '0.8', changefreq: 'weekly' });
	}

	const seen = new Set<string>();
	const body = entries
		.filter((entry) => (seen.has(entry.path) ? false : (seen.add(entry.path), true)))
		.map((entry) => `  <url><loc>${escapeXml(origin + entry.path)}</loc><changefreq>${entry.changefreq}</changefreq><priority>${entry.priority}</priority></url>`)
		.join('\n');

	return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`, {
		headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
	});
};
