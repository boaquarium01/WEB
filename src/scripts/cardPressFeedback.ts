/**
 * 全站商品卡點擊回饋：按下立刻縮小變暗（Android 輕震），放開後顯示「開啟中」轉圈，
 * 讓顧客知道已經點到了；從商品頁按返回時自動還原。
 */
const CARD_SELECTOR = '.product-stagger-card__link, .spotlight__hit';

export function initCardPressFeedback(): void {
	if ((window as Window & { __cardPressInit?: boolean }).__cardPressInit) return;
	(window as Window & { __cardPressInit?: boolean }).__cardPressInit = true;

	const cardOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>(CARD_SELECTOR) : null);
	const clearPressed = () => document.querySelectorAll('.is-card-pressed').forEach((el) => el.classList.remove('is-card-pressed'));

	document.addEventListener('pointerdown', (event) => {
		const card = cardOf(event.target);
		if (!card || (event as PointerEvent).button > 0) return;
		card.classList.add('is-card-pressed');
		try { navigator.vibrate?.(6); } catch { /* 不支援就略過 */ }
	}, { passive: true });
	['pointerup', 'pointercancel', 'dragstart'].forEach((type) => document.addEventListener(type, clearPressed, { passive: true }));
	// 手指滑動捲頁時取消按下效果
	document.addEventListener('scroll', clearPressed, { passive: true, capture: true });

	document.addEventListener('click', (event) => {
		const card = cardOf(event.target);
		if (!card) return;
		const mouse = event as MouseEvent;
		// 開新分頁（Ctrl／⌘／中鍵）不顯示開啟中
		if (mouse.metaKey || mouse.ctrlKey || mouse.shiftKey || mouse.button !== 0 || event.defaultPrevented) return;
		document.querySelectorAll('.is-card-opening').forEach((el) => el.classList.remove('is-card-opening'));
		card.classList.add('is-card-opening');
		card.setAttribute('aria-busy', 'true');
	});

	// 從商品頁按返回（瀏覽器快取還原頁面）時清掉狀態
	window.addEventListener('pageshow', () => {
		clearPressed();
		document.querySelectorAll('.is-card-opening').forEach((el) => { el.classList.remove('is-card-opening'); el.removeAttribute('aria-busy'); });
	});
}
