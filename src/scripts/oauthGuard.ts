/**
 * 社群登入前的檢查：在 LINE／Facebook／Instagram 等 App 內建瀏覽器裡登入 Google／LINE，
 * 常會在登入途中被切到 Safari／Chrome，回來時找不到登入紀錄（state_mismatch）。
 * - LINE 內建瀏覽器：加上 openExternalBrowser=1，讓 LINE 改用手機預設瀏覽器開啟本頁。
 * - 其他 App 內建瀏覽器：提示改用 Safari／Chrome，並提供複製連結。
 */
type InApp = 'line' | 'other' | null;

export function detectInAppBrowser(ua = navigator.userAgent): InApp {
	if (/\bLine\//i.test(ua)) return 'line';
	if (/FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|Threads|KAKAOTALK|; wv\)/i.test(ua)) return 'other';
	return null;
}

/** 回傳 true 才繼續社群登入；false 表示已改開外部瀏覽器或已顯示提示 */
export function readyForSocialLogin(setStatus: (message: string, isError?: boolean) => void): boolean {
	const app = detectInAppBrowser();
	if (!app) return true;
	if (app === 'line') {
		const url = new URL(window.location.href);
		url.searchParams.set('openExternalBrowser', '1');
		setStatus('正在改用手機瀏覽器開啟，開啟後請再按一次登入。');
		window.location.replace(url.toString());
		return false;
	}
	setStatus('目前在 App 內建瀏覽器，無法使用 Google／LINE 登入。請點右上角「⋯」選擇「用瀏覽器開啟」，或複製連結到 Safari／Chrome 開啟。', true);
	void navigator.clipboard?.writeText(window.location.href).then(() => setStatus('已複製本頁連結。請到 Safari 或 Chrome 貼上開啟，再用 Google／LINE 登入。', true)).catch(() => {});
	return false;
}
