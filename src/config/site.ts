/** 首頁／預設網頁標題、og:title（約 30 字內，主關鍵字放前面） */
export const SITE_TITLE =
  '水博館水族｜中壢水族館－魚缸、魚缸保養、水族器材、淡水魚';

/** 內頁標題後綴：店名＋最常被搜尋的「中壢水族館」 */
export const SITE_TITLE_SHORT = '中壢水族館 水博館水族';

/** 內頁標題：自動加上店名；已經手動寫了店名就不重複 */
export const pageTitle = (title: string): string => (title.includes('水博館') ? title : `${title}｜${SITE_TITLE_SHORT}`);

/** 預設 meta description（Google 約顯示前 80–120 字，重要的詞放前面） */
export const SITE_DESCRIPTION =
  '水博館水族（水博館）是桃園中壢水族館，水博館水族專注於淡水魚水族販售，每週新增極品特選。秉持「專業、用心、苛求完美」的理念，專營觀賞魚、水草造景、魚缸訂製、魚缸保養與水族器材提供完整水族系統規劃，線上買魚、活體宅配到府，桃園水族、中壢水族魚友歡迎來店參觀諮詢。';

/** 首頁 meta keywords：最常被搜尋的詞放前面（Google 不參考此欄位，主要給其他搜尋引擎；真正有效的是標題與描述） */
export const SITE_KEYWORDS = [
  '水博館',
  '水博館水族',
  '桃園水族',
  '中壢水族',
  '水族',
  '線上買魚',
  '中壢水族館',
  '桃園水族館',
  '魚缸',
  '魚缸保養',
  '水族器材',
  '淡水魚',
  '水草造景',
];
