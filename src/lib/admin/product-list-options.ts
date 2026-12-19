/**
 * 後台「商品」與「庫存」兩頁共用的排序、狀態篩選選項（只改這裡，兩頁會一起變）。
 * 第一個選項就是預設值。
 */
export const PRODUCT_SORT_OPTIONS = [
	{ value: 'updated-desc', label: '最新變動' },
	{ value: 'default', label: '分類順序' },
	{ value: 'name-asc', label: '名稱↑' },
	{ value: 'price-asc', label: '價格↑' },
	{ value: 'price-desc', label: '價格↓' },
	{ value: 'stock-asc', label: '庫存↑' },
	{ value: 'stock-desc', label: '庫存↓' },
] as const;

export const PRODUCT_STATUS_OPTIONS = [
	{ value: 'all', label: '全部狀態' },
	{ value: 'enabled', label: '上架' },
	{ value: 'live', label: '活體' },
	{ value: 'disabled', label: '未上架' },
	{ value: 'sellable', label: '販售' },
	{ value: 'unsellable', label: '禁售' },
	{ value: 'no-price', label: '無價格' },
	{ value: 'no-stock', label: '無庫存' },
	{ value: 'no-image', label: '無圖片' },
] as const;

export type ProductSort = (typeof PRODUCT_SORT_OPTIONS)[number]['value'];
export type ProductStatus = (typeof PRODUCT_STATUS_OPTIONS)[number]['value'];

export const DEFAULT_PRODUCT_SORT: ProductSort = PRODUCT_SORT_OPTIONS[0].value;
export const DEFAULT_PRODUCT_STATUS: ProductStatus = PRODUCT_STATUS_OPTIONS[0].value;
