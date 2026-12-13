/**
 * 全站換頁回饋：點連結或送出表單的瞬間，頁面頂端出現細進度條（並在按鈕上顯示按下效果），
 * 讓顧客知道「已經點到了，正在載入」。從返回鍵回到頁面（瀏覽器快取）時自動收起。
 */
export function initNavProgress(): void {
	const w = window as Window & { __navProgressInit?: boolean };
	if (w.__navProgressInit) return;
	w.__navProgressInit = true;

	const bar = document.createElement('div');
	bar.className = 'nav-progress';
	bar.setAttribute('aria-hidden', 'true');
	document.body.appendChild(bar);
	let safetyTimer = 0;

	const start = () => {
		bar.classList.remove('is-done');
		bar.classList.remove('is-active');
		void bar.offsetWidth;
		bar.classList.add('is-active');
		document.documentElement.setAttribute('aria-busy', 'true');
		// 若換頁被取消（例如下載檔案、同頁錨點），10 秒後自動收起
		window.clearTimeout(safetyTimer);
		safetyTimer = window.setTimeout(done, 10_000);
	};
	const done = () => {
		window.clearTimeout(safetyTimer);
		document.documentElement.removeAttribute('aria-busy');
		if (!bar.classList.contains('is-active')) return;
		bar.classList.add('is-done');
		window.setTimeout(() => bar.classList.remove('is-active', 'is-done'), 260);
	};

	const isNavigation = (a: HTMLAnchorElement, event: MouseEvent) => {
		if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
		if (a.target && a.target !== '_self') return false;
		if (a.hasAttribute('download')) return false;
		const href = a.getAttribute('href') ?? '';
		if (!href || href.startsWith('#') || /^(mailto|tel|sms|javascript):/i.test(href)) return false;
		const url = new URL(a.href, location.href);
		if (url.origin !== location.origin) return false;
		// 只改 #錨點的同頁連結不算換頁
		if (url.pathname === location.pathname && url.search === location.search && url.hash) return false;
		return true;
	};

	// 用冒泡階段：讓頁面自己的點擊處理（例如攔下來改用其他方式）先決定
	document.addEventListener('click', (event) => {
		const a = event.target instanceof Element ? event.target.closest('a[href]') : null;
		if (!(a instanceof HTMLAnchorElement)) return;
		if (!isNavigation(a, event)) return;
		start();
		if (a.classList.contains('cart-float')) a.classList.add('is-loading');
	});
	document.addEventListener('submit', (event) => {
		if (event.defaultPrevented) return;
		const form = event.target;
		if (!(form instanceof HTMLFormElement)) return;
		// 由程式攔截處理（fetch）的表單不顯示；一般送出才顯示
		window.setTimeout(() => { if (!event.defaultPrevented) start(); }, 0);
	});
	window.addEventListener('pageshow', () => { done(); document.querySelectorAll('.cart-float.is-loading').forEach((el) => el.classList.remove('is-loading')); });
	window.addEventListener('pagehide', () => window.clearTimeout(safetyTimer));
}
