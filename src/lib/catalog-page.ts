/** 商品列表頁的篩選與轉址判斷（頁面與元件共用） */
import type { listCatalogCategories, listCatalogProducts } from './services/catalog';

/** 桌面版一列 5 項、最多 6 列 */
const DESKTOP_PAGE_SIZE = 30;
/** 手機一列 2 項、8 列 */
const MOBILE_PAGE_SIZE = 16;

/** 每頁筆數依裝置決定（平板比照桌面） */
export const catalogPageSize = (request: Request) =>
	/Mobi/i.test(request.headers.get('user-agent') ?? '') ? MOBILE_PAGE_SIZE : DESKTOP_PAGE_SIZE;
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

/** 分頁要顯示的頁碼；null 代表「…」。固定含首頁、末頁與目前頁前後各一頁 */
export function catalogPageNumbers(page: number, pageCount: number): Array<number | null> {
	const pages = [...new Set([1, page - 1, page, page + 1, pageCount])].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b);
	return pages.flatMap((n, i) => {
		const gap = i > 0 ? n - pages[i - 1]! : 1;
		// 只缺一頁時直接補上頁碼，不用「…」
		return gap === 2 ? [n - 1, n] : gap > 2 ? [null, n] : [n];
	});
}

/**
 * 需要轉址時回傳網址：
 * - 分類已改名或刪除（舊連結、搜尋引擎收錄的網址）→ 全部商品
 * - 頁數超過最後一頁 → 最後一頁
 */
export function catalogRedirect(data: CatalogData, url: URL, page: number, pageSize: number): string | null {
	const { rawCategory, activeCategory, filtered } = filterCatalog(data, url);
	const params = new URLSearchParams(url.search);
	if (rawCategory && !activeCategory) {
		params.delete('category');
		return `/products/1${params.size ? `?${params}` : ''}`;
	}
	const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
	return page > pageCount ? `/products/${pageCount}${params.size ? `?${params}` : ''}` : null;
}
