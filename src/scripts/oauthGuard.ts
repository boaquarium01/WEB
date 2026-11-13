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

/**
 * 主畫面 App（iPhone 加入主畫面）用 Google／LINE 登入時，登入是在 App 上方另開的瀏覽視窗完成的，
 * 底下的頁面不會自己更新。回到頁面（切回 App、關掉登入視窗）時檢查一次登入狀態，已登入就直接前往下一步。
 */
export function continueWhenSignedIn(target: string): void {
	let checking = false;
	const check = async () => {
		if (checking || document.visibilityState !== 'visible') return;
		checking = true;
		try {
			const response = await fetch('/api/auth/get-session', { credentials: 'same-origin', cache: 'no-store' });
			const session = response.ok ? await response.json().catch(() => null) : null;
			if (session?.user) {
				try { sessionStorage.removeItem('oauth-pending'); } catch { /* 無痕模式 */ }
				window.location.replace(target);
			}
		} catch {
			/* 網路不穩時下次回到頁面再檢查 */
		} finally {
			checking = false;
		}
	};
	document.addEventListener('visibilitychange', check);
	window.addEventListener('focus', check);
	window.addEventListener('pageshow', (event) => { if (event.persisted) void check(); });
	// 已開始社群登入、但頁面一直開著（登入視窗疊在上面）時，每 3 秒檢查一次，最多 5 分鐘
	let ticks = 0;
	const timer = window.setInterval(() => {
		if (++ticks > 100) { window.clearInterval(timer); return; }
		let pending = false;
		try { pending = sessionStorage.getItem('oauth-pending') === '1'; } catch { /* 無痕模式 */ }
		if (pending) void check();
	}, 3000);
}

// ── 主畫面 App 登入交接（見 src/lib/auth/app-handoff.ts） ──

const HANDOFF_KEY = 'app-login-handoff';
type Handoff = { s: string; next: string; at: number };

export function isStandaloneApp(): boolean {
	return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * 社群登入的「登入完成」網址。主畫面 App 才走交接：產生密碼 s 存在 App 裡，網址只帶 SHA-256(s)；
 * 一般瀏覽器直接回傳原本的 next。
 */
export async function socialCallbackURL(next: string): Promise<string> {
	if (!isStandaloneApp()) return next;
	try {
		const s = hex(crypto.getRandomValues(new Uint8Array(32)));
		const h = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
		localStorage.setItem(HANDOFF_KEY, JSON.stringify({ s, next, at: Date.now() } satisfies Handoff));
		return `/account/app-login-done?h=${h}&next=${encodeURIComponent(next)}`;
	} catch {
		return next;
	}
}

/** 主畫面 App：有進行中的登入交接時，回到 App 就領取登入狀態，成功後前往下一步（10 分鐘內有效） */
export function resumeAppHandoff(): void {
	if (!isStandaloneApp()) return;
	const read = (): Handoff | null => {
		try {
			const data = JSON.parse(localStorage.getItem(HANDOFF_KEY) ?? 'null') as Handoff | null;
			if (data && Date.now() - data.at < 10 * 60 * 1000) return data;
			localStorage.removeItem(HANDOFF_KEY);
		} catch { /* 無痕模式 */ }
		return null;
	};
	if (!read()) return;
	let busy = false;
	const claim = async () => {
		const data = read();
		if (!data || busy || document.visibilityState !== 'visible') return;
		busy = true;
		try {
			const response = await fetch('/api/auth/app-handoff/claim', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ s: data.s }) });
			const result = response.ok ? await response.json().catch(() => null) : null;
			if (result?.status === 'ok' || result?.status === 'expired') localStorage.removeItem(HANDOFF_KEY);
			if (result?.status === 'ok') window.location.replace(data.next);
		} catch {
			/* 網路不穩時稍後再試 */
		} finally {
			busy = false;
		}
	};
	document.addEventListener('visibilitychange', claim);
	window.addEventListener('focus', claim);
	window.addEventListener('pageshow', () => void claim());
	const timer = window.setInterval(() => (read() ? void claim() : window.clearInterval(timer)), 2500);
	void claim();
}

/** 回傳 true 才繼續社群登入；false 表示已改開外部瀏覽器或已顯示提示 */
export function readyForSocialLogin(setStatus: (message: string, isError?: boolean) => void): boolean {
	const app = detectInAppBrowser();
	if (!app) {
		try { sessionStorage.setItem('oauth-pending', '1'); } catch { /* 無痕模式 */ }
		return true;
	}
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
