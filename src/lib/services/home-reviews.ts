/**
 * 首頁「顧客評價」：後台「首頁陳列」可新增/修改/排序；存在 store_settings 的 home_reviews。
 * 評論只存日期，前台顯示時依今天自動換算成「3 週前」「2 個月前」等。
 * 內文用【】包住的字會以螢光筆標示。
 */
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client';
import { storeSettings } from '../db/schema';

export type HomeReview = { name: string; text: string; rating: number; date: string };
export type HomeReviews = { score: string; count: string; items: HomeReview[] };

const KEY = 'home_reviews';
export const MAX_REVIEWS = 30;

export const DEFAULT_REVIEWS: HomeReviews = {
	score: '4.7',
	count: '577+',
	items: [
		{name: "GG LIAO", text: "【新手友善】的店家，很細心耐心的解答，魚也非常活潑健康。", rating: 5, date: "2026-12-07"},
		{name: "朱小朱", text: "原本差點放棄養魚，老闆耐心詢問我們之前的養法，提供關鍵的改善方式，讓我們【更有把魚養好的信心】了。", rating: 5, date: "2026-11-14"},
		{name: "Miles chien", text: "飼養水龜新手到店購置設備，【商品齊全】、店員說明非常細心！附近就有停車場也很方便。", rating: 5, date: "2026-11-14"},
		{name: "Catherine Jhang", text: "家裡的魚生病了，老闆非常用心解說水質問題，照著做之後【魚都康復了】！", rating: 5, date: "2026-07-14"},
		{name: "林志鴻", text: "剛買的鬥魚不吃飯、只躲在底部，經老闆耐心指導後終於願意吃飼料了，【下次買魚依然是我的首選】。", rating: 5, date: "2026-05-14"},
		{name: "黃柏維", text: "【專業又實惠】的水族店，店員都會交代清楚照料方法或添加劑量，也可以訂製造景。", rating: 5, date: "2026-02-14"},
		{name: "游宏恩", text: "專業、【不亂推銷】、會根據需要詳細解答，水草買回去也沒爛黃，魚隻也都很健康。", rating: 5, date: "2024-12-14"},
		{name: "楊凱琳", text: "我們家魚缸本來死的死、爛的爛，店員耐心教照顧方式和換水步驟，半年來【直接爆缸】！", rating: 5, date: "2024-12-14"},
		{name: "黑狗", text: "第一次養魚，老闆有耐心介紹設備及注意事項，【店內商品魚隻齊全】，感謝老闆。", rating: 5, date: "2026-11-14"},
		{name: "Chu Neil", text: "老闆娘熱情仔細介紹！新手小白可以學到很多養魚知識！【價錢公道】！超推薦！", rating: 5, date: "2026-09-14"},
		{name: "Tammy", text: "魚超可愛，【都是健康的】，養了一段時間才上來評論，老闆娘也很細心。", rating: 5, date: "2026-07-14"},
		{name: "游婷茹", text: "【店裡乾淨明亮沒有異味】，魚都照顧的很好，店員態度親切，用品齊全。", rating: 5, date: "2026-06-14"},
		{name: "Brian Chen", text: "服務人員超級好，會用心介紹商品，並且【告知養魚會遇到的困難與如何解決】，給一個超讚！", rating: 5, date: "2026-05-14"},
		{name: "Jennifer", text: "老闆很專業耐心的分享養蝦的知識和注意事項！【米蝦們都很健康】！", rating: 5, date: "2026-03-14"},
		{name: "林柔安", text: "耐心解說養魚知識，還【在產品上標記用量及用法】，完全沒有不耐煩，因為他們真的很專業！", rating: 5, date: "2024-12-14"},
		{name: "葉卉珊", text: "短髮姐姐人超好，【陪我們講解了兩個多小時】，東西也不貴，推薦大家來看魚～", rating: 5, date: "2024-12-14"},
	],
};

const CACHE_MS = 15_000;
let cache: { at: number; value: HomeReviews } | null = null;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalize(raw: unknown): HomeReviews {
	const value = (raw ?? {}) as Partial<HomeReviews>;
	const items = Array.isArray(value.items) ? value.items : [];
	return {
		score: String(value.score ?? DEFAULT_REVIEWS.score).trim().slice(0, 4),
		count: String(value.count ?? DEFAULT_REVIEWS.count).trim().slice(0, 8),
		items: items
			.map((item) => ({
				name: String(item?.name ?? '').trim().slice(0, 30),
				text: String(item?.text ?? '').trim().slice(0, 200),
				rating: Math.min(5, Math.max(1, Math.round(Number(item?.rating) || 5))),
				date: DATE_RE.test(String(item?.date ?? '')) ? String(item.date) : '',
			}))
			.filter((item) => item.name && item.text)
			.slice(0, MAX_REVIEWS),
	};
}

export async function getHomeReviews(): Promise<HomeReviews> {
	if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
	try {
		const [row] = await getDb().select({ value: storeSettings.value }).from(storeSettings).where(eq(storeSettings.key, KEY)).limit(1);
		const value = row ? normalize(row.value) : DEFAULT_REVIEWS;
		cache = { at: Date.now(), value };
		return value;
	} catch (error) {
		console.error('[home-reviews] unavailable', error);
		return cache?.value ?? DEFAULT_REVIEWS;
	}
}

export async function saveHomeReviews(input: unknown, updatedBy: string): Promise<HomeReviews> {
	const value = normalize(input);
	if (value.items.some((item) => !item.date)) throw new Error('每則評論都要填評論日期');
	const updatedAt = new Date();
	await getDb().insert(storeSettings).values({ key: KEY, value, updatedBy, updatedAt })
		.onConflictDoUpdate({ target: storeSettings.key, set: { value, updatedBy, updatedAt } });
	cache = null;
	return value;
}

/** 依今天（台灣時間）換算相對時間：今天／N 天前／N 週前／N 個月前／N 年前 */
export function relativeReviewTime(date: string, now = new Date()): string {
	if (!DATE_RE.test(date)) return '';
	const today = new Date(now.getTime() + 8 * 3600_000);
	const [y, m, d] = date.split('-').map(Number) as [number, number, number];
	const days = Math.floor((Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - Date.UTC(y, m - 1, d)) / 86400_000);
	if (days <= 0) return '今天';
	if (days < 7) return `${days} 天前`;
	if (days < 30) return `${Math.floor(days / 7)} 週前`;
	let months = (today.getUTCFullYear() - y) * 12 + (today.getUTCMonth() + 1 - m);
	if (today.getUTCDate() < d) months -= 1;
	if (months < 12) return `${Math.max(1, months)} 個月前`;
	return `${Math.floor(months / 12)} 年前`;
}

/** 把【重點】拆成片段，前台用 <mark> 顯示 */
export function reviewSegments(text: string): { text: string; mark: boolean }[] {
	return text.split(/(【[^】]*】)/).filter(Boolean).map((part) =>
		part.startsWith('【') && part.endsWith('】') ? { text: part.slice(1, -1), mark: true } : { text: part, mark: false });
}
