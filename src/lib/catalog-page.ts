/** 商品列表頁的篩選與轉址判斷（頁面與元件共用） */
import type { listCatalogCategories, listCatalogProducts } from './services/catalog';

export const CATALOG_PAGE_SIZE = 12;
export type CatalogData = {
	categories: Awaited<ReturnType<typeof listCatalogCategories>>;
	products: Awaited<ReturnType<typeof listCatalogProducts>>;
};

export function filterCatalog(data: CatalogData, url: URL) {
	const rawCategory = url.searchParams.get('category')?.trim() ?? '';
	const query = url.searchParams.get('q')?.trim() ?? '';
	const activeCategory = data.categories.some((category) => category.slug === rawCategory) ? rawCategory : '';
	const needle = query.toLocaleLowerCase('zh-TW');
	const filtered = data.products.filter((product) => {
		if (activeCategory && product.categorySlug !== activeCategory) return false;
		if (!needle) return true;
		return [product.name, product.excerpt ?? '', product.categoryLabel ?? '', product.searchText ?? ''].join(' ').toLocaleLowerCase('zh-TW').includes(needle);
	});
	return { rawCategory, activeCategory, query, filtered };
}

/**
 * 需要轉址時回傳網址：
 * - 分類已改名或刪除（舊連結、搜尋引擎收錄的網址）→ 全部商品
 * - 頁數超過最後一頁 → 最後一頁
 */
export function catalogRedirect(data: CatalogData, url: URL, page: number): string | null {
	const { rawCategory, activeCategory, filtered } = filterCatalog(data, url);
	const params = new URLSearchParams(url.search);
	if (rawCategory && !activeCategory) {
		params.delete('category');
		return `/products/1${params.size ? `?${params}` : ''}`;
	}
	const pageCount = Math.max(1, Math.ceil(filtered.length / CATALOG_PAGE_SIZE));
	return page > pageCount ? `/products/${pageCount}${params.size ? `?${params}` : ''}` : null;
}
