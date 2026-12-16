/**
 * 橫向商品列：慢速自動滾動，往左往右都無限接續。
 * 沿用瀏覽器原生捲動（手機滑動手感不變），前後複製幾組商品，停下來時再跳回中間那組。
 */
const SPEED = 28; // 每秒移動的 px
const RESUME_MS = 1200; // 使用者停止操作後多久恢復自動滾動
const BASE = 2; // 平常停留在第幾組（前後各留兩組給快速滑動）

function setup(rail: HTMLElement): void {
	if (rail.dataset.loopInit === '1') return;
	const originals = [...rail.children] as HTMLElement[];
	if (originals.length === 0) return;
	rail.dataset.loopInit = '1';

	const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
	let copies = 1;
	let setWidth = 0;
	let pos = 0;
	let written = 0;
	let holding = false;
	let hovering = false;
	let visible = false;
	let resumeAt = 0;
	let last = 0;
	let frame = 0;

	const addCopy = () => {
		for (const item of originals) {
			const clone = item.cloneNode(true) as HTMLElement;
			clone.setAttribute('aria-hidden', 'true');
			clone.tabIndex = -1;
			rail.append(clone);
		}
		copies += 1;
	};
	const measure = () => {
		const second = rail.children[originals.length] as HTMLElement;
		setWidth = second.getBoundingClientRect().left - originals[0]!.getBoundingClientRect().left;
		while (setWidth > 0 && copies < BASE + 3 + Math.ceil(rail.clientWidth / setWidth)) addCopy();
	};
	const normalize = (value: number) => BASE * setWidth + ((((value % setWidth) + setWidth) % setWidth) || 0);
	const write = (value: number) => {
		pos = value;
		rail.scrollLeft = value;
		written = rail.scrollLeft;
	};
	const pauseBriefly = () => {
		resumeAt = performance.now() + RESUME_MS;
	};

	const tick = (now: number) => {
		frame = requestAnimationFrame(tick);
		const elapsed = Math.min(now - last, 50);
		last = now;
		if (setWidth <= 0 || holding || now < resumeAt) return;
		const next = normalize(pos);
		if (hovering || reduced.matches || rail.querySelector(':focus-visible')) {
			if (Math.abs(next - pos) > 1) write(next);
			return;
		}
		write(normalize(next + (SPEED * elapsed) / 1000));
	};
	const update = () => {
		const run = visible && !document.hidden;
		if (run && !frame) {
			last = performance.now();
			frame = requestAnimationFrame(tick);
		} else if (!run && frame) {
			cancelAnimationFrame(frame);
			frame = 0;
		}
	};

	addCopy();
	measure();
	write(BASE * setWidth);

	// 不是程式寫入的捲動＝使用者在滑（含放手後的慣性），等停下來再接手
	rail.addEventListener('scroll', () => {
		if (Math.abs(rail.scrollLeft - written) <= 2) return;
		pos = written = rail.scrollLeft;
		pauseBriefly();
	}, { passive: true });
	rail.addEventListener('touchstart', () => { holding = true; }, { passive: true });
	for (const type of ['touchend', 'touchcancel'] as const) {
		rail.addEventListener(type, () => { holding = false; pauseBriefly(); }, { passive: true });
	}

	// 滑鼠：停留時暫停，按住可拖曳；拖曳後放開不會誤開商品
	let dragFrom: { x: number; pos: number } | null = null;
	let dragged = false;
	rail.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hovering = true; });
	rail.addEventListener('pointerleave', () => { hovering = false; });
	rail.addEventListener('dragstart', (e) => e.preventDefault());
	rail.addEventListener('pointerdown', (e) => {
		if (e.pointerType !== 'mouse' || e.button !== 0) return;
		dragFrom = { x: e.clientX, pos };
		dragged = false;
		holding = true;
	});
	window.addEventListener('pointermove', (e) => {
		if (!dragFrom) return;
		const delta = e.clientX - dragFrom.x;
		if (Math.abs(delta) > 5) dragged = true;
		if (dragged) write(normalize(dragFrom.pos - delta));
	});
	for (const type of ['pointerup', 'pointercancel'] as const) {
		window.addEventListener(type, () => {
			if (!dragFrom) return;
			dragFrom = null;
			holding = false;
			pauseBriefly();
		});
	}
	rail.addEventListener('click', (e) => {
		if (!dragged) return;
		e.preventDefault();
		dragged = false;
	}, true);

	new IntersectionObserver((entries) => {
		visible = entries.some((entry) => entry.isIntersecting);
		update();
	}).observe(rail);
	document.addEventListener('visibilitychange', update);
	new ResizeObserver(() => {
		const ratio = setWidth > 0 ? (normalize(pos) - BASE * setWidth) / setWidth : 0;
		measure();
		if (!holding) write((BASE + ratio) * setWidth);
	}).observe(rail);
}

export function initLoopRails(): void {
	document.querySelectorAll<HTMLElement>('[data-loop-rail]').forEach(setup);
}
