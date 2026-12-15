/** 首頁／預設網頁標題、og:title（約 30 字內，主關鍵字放前面） */
export const SITE_TITLE =
  '中壢水族館｜水博館水族－魚缸、魚缸保養、水族器材、淡水魚';

/** 內頁標題後綴：店名＋最常被搜尋的「中壢水族館」 */
export const SITE_TITLE_SHORT = '中壢水族館 水博館水族';

/** 內頁標題：自動加上店名；已經手動寫了店名就不重複 */
export const pageTitle = (title: string): string => (title.includes('水博館') ? title : `${title}｜${SITE_TITLE_SHORT}`);

/** 商品描述：後台沒填 SEO 描述時，用「品名＋分類＋短述＋店名與服務」組成（約 120 字內） */
export function productDescription(product: { name: string; categoryLabel?: string | null; excerpt?: string | null }): string {
	const excerpt = String(product.excerpt ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
	const lead = `${product.name}${product.categoryLabel ? `（${product.categoryLabel}）` : ''}`;
	return `${lead}${excerpt ? `：${excerpt.replace(/[。．.]$/, '')}` : ''}。桃園中壢水族館「水博館水族」，提供魚缸、水族器材、觀賞魚與魚缸保養，可線上選購、LINE 詢問或來店參觀。`;
}

/** 預設 meta description（約 80–100 字） */
export const SITE_DESCRIPTION =
  '桃園中壢水族館「水博館水族」，專營淡水魚、水草造景、魚缸訂製、魚缸保養與水族器材。桃園在地經營，新竹、新北、台北魚友也歡迎來店參觀選購，活體可宅配到府。';

/** 主要服務地區與項目：首頁關鍵字會自動排列組合（地區 × 項目） */
export const SEO_AREAS = ['中壢', '桃園', '新竹', '新北', '台北'];
export const SEO_SERVICES = ['水族館', '魚缸', '魚缸保養', '水族器材'];
export const SITE_KEYWORDS = [
  '水博館水族',
  ...SEO_AREAS.flatMap((area) => SEO_SERVICES.map((service) => `${area}${service}`)),
  '淡水魚',
  '水草造景',
];
