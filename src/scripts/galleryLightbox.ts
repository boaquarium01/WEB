import { applyBodyScrollLock, releaseBodyScrollLock } from './scrollLock';

export type GalleryItem = { src: string; alt: string };

type Options = {
  pageRootSelector: string;
  triggerSelector: string;
  ignoreSelector?: string;
  /** 若沒有 data-index，可提供用 trigger 計算 index 的函式 */
  indexOfTrigger?: (trigger: HTMLElement) => number;
  /** 取得整個 gallery（每次 open 重新收集，確保順序即時） */
  collectItems: () => GalleryItem[];

  lightboxId: string;
  backdropId: string;
  closeBtnId: string;
  shellId: string;
  imgId: string;
  counterId?: string;
  prevBtnId?: string;
  nextBtnId?: string;

  wheelDismiss?: boolean;
  wheelDismissThreshold?: number;
  swipeDownDismiss?: boolean;
  /** 可縮放：雙擊／雙指／滾輪放大，放大後拖曳移動 */
  zoomable?: boolean;
  zoomBtnId?: string;
};

function el<T extends Element>(id: string): T | null {
  const n = document.getElementById(id);
  return (n instanceof Element ? (n as T) : null);
}

export function setupGalleryLightbox(opts: Options): void {
  const pageRoot = document.querySelector(opts.pageRootSelector);
  if (!(pageRoot instanceof HTMLElement)) return;

  const lb = el<HTMLElement>(opts.lightboxId);
  const backdrop = el<HTMLButtonElement>(opts.backdropId);
  const closeBtn = el<HTMLButtonElement>(opts.closeBtnId);
  const shell = el<HTMLElement>(opts.shellId);
  const lbImg = el<HTMLImageElement>(opts.imgId);
  const counterEl = opts.counterId ? el<HTMLElement>(opts.counterId) : null;
  const prevBtn = opts.prevBtnId ? el<HTMLButtonElement>(opts.prevBtnId) : null;
  const nextBtn = opts.nextBtnId ? el<HTMLButtonElement>(opts.nextBtnId) : null;
  if (!lb || !backdrop || !closeBtn || !shell || !lbImg) return;

  if (pageRoot.dataset.galleryLbBound === '1') return;
  pageRoot.dataset.galleryLbBound = '1';

  const swipeAllowed = () =>
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const reducedMotion =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let gallery: GalleryItem[] = [];
  let index = 0;
  let open = false;
  let navigating = false;
  let wheelSum = 0;
  let navToken = 0;
  let navTimer: ReturnType<typeof window.setTimeout> | null = null;
  const preloaded = new Set<string>();

  const clearNavTimer = () => {
    if (navTimer) {
      window.clearTimeout(navTimer);
      navTimer = null;
    }
  };

  const clearLbImgVisualState = () => {
    lbImg.style.transition = '';
    lbImg.style.transform = '';
    lbImg.style.opacity = '';
    shell.classList.remove('is-dragging');
  };

  const springBackLbImg = () => {
    shell.classList.remove('is-dragging');
    if (reducedMotion) {
      clearLbImgVisualState();
      return;
    }
    lbImg.style.transition = 'transform 0.26s cubic-bezier(0.25, 0.88, 0.4, 1), opacity 0.2s ease-out';
    lbImg.style.transform = 'translate3d(0, 0, 0) scale(1)';
    lbImg.style.opacity = '1';
    const onSpringEnd = (e: TransitionEvent) => {
      if (e.target !== lbImg || e.propertyName !== 'transform') return;
      lbImg.removeEventListener('transitionend', onSpringEnd);
      clearLbImgVisualState();
    };
    lbImg.addEventListener('transitionend', onSpringEnd);
  };

  const updateLbNavVisibility = () => {
    const show = open && gallery.length >= 2 && !swipeAllowed();
    if (prevBtn) prevBtn.hidden = !show;
    if (nextBtn) nextBtn.hidden = !show;
  };

  const preloadSrc = (src: string) => {
    const s = String(src ?? '').trim();
    if (!s) return;
    if (preloaded.has(s)) return;
    preloaded.add(s);
    const img = new Image();
    img.decoding = 'async';
    img.loading = 'eager';
    img.src = s;
  };

  const preloadIndex = (i: number) => {
    const item = gallery[i];
    if (!item) return;
    preloadSrc(item.src);
  };

  // ── 縮放（用 CSS 的 scale／translate，不影響滑動動畫用的 transform） ──
  const MAX_ZOOM = 4;
  const DOUBLE_ZOOM = 2.5;
  const zoomBtn = opts.zoomBtnId ? el<HTMLButtonElement>(opts.zoomBtnId) : null;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  const isZoomed = () => zoom > 1.01;
  const clampPan = () => {
    const w = lbImg.offsetWidth;
    const h = lbImg.offsetHeight;
    const limitX = Math.max(0, (w * zoom - Math.min(w * zoom, window.innerWidth)) / 2 + (w * zoom > window.innerWidth ? 0 : 0));
    const limitY = Math.max(0, (h * zoom - Math.min(h * zoom, window.innerHeight)) / 2);
    const maxX = Math.max(limitX, (w * zoom - w) / 2);
    const maxY = Math.max(limitY, (h * zoom - h) / 2);
    panX = Math.max(-maxX, Math.min(maxX, panX));
    panY = Math.max(-maxY, Math.min(maxY, panY));
  };
  const applyZoom = () => {
    if (!opts.zoomable) return;
    if (!isZoomed()) { zoom = 1; panX = 0; panY = 0; }
    clampPan();
    lbImg.style.scale = isZoomed() ? String(zoom) : '';
    lbImg.style.translate = isZoomed() ? `${panX}px ${panY}px` : '';
    lb.classList.toggle('is-zoomed', isZoomed());
    if (zoomBtn) {
      zoomBtn.setAttribute('aria-label', isZoomed() ? '縮小回原尺寸' : '放大圖片');
      zoomBtn.innerHTML = `<i class="fa-solid ${isZoomed() ? 'fa-magnifying-glass-minus' : 'fa-magnifying-glass-plus'}" aria-hidden="true"></i>`;
    }
  };
  /** 以畫面上某一點為中心縮放（該點維持在手指／游標下） */
  const zoomAt = (next: number, clientX?: number, clientY?: number) => {
    next = Math.max(1, Math.min(MAX_ZOOM, next));
    if (clientX !== undefined && clientY !== undefined) {
      const rect = lbImg.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const ratio = next / zoom;
      panX += (clientX - cx) * (1 - ratio);
      panY += (clientY - cy) * (1 - ratio);
    }
    zoom = next;
    applyZoom();
  };
  const resetZoom = () => { zoom = 1; panX = 0; panY = 0; applyZoom(); };

  const render = () => {
    const item = gallery[index];
    if (!item) return;
    resetZoom();
    lbImg.alt = item.alt;
    // Avoid forcing a reload/repaint when src is unchanged (can cause flicker on some WebViews).
    if (lbImg.src !== item.src) lbImg.src = item.src;
    if (counterEl) {
      counterEl.textContent = `${index + 1} / ${gallery.length}`;
      counterEl.hidden = false;
    }
    updateLbNavVisibility();
    // Warm cache for adjacent items to reduce flicker on fast swipes.
    if (gallery.length >= 2) {
      preloadIndex((index + 1) % gallery.length);
      preloadIndex((index - 1 + gallery.length) % gallery.length);
    }
  };

  const finalizeClose = () => {
    open = false;
    navigating = false;
    wheelSum = 0;
    navToken += 1;
    clearNavTimer();
    clearLbImgVisualState();
    lb.classList.remove('is-closing');
    lb.classList.remove('is-closing-swipe');
    lb.hidden = true;
    lb.setAttribute('aria-hidden', 'true');
    resetZoom();
    releaseBodyScrollLock();
    lbImg.removeAttribute('src');
    lbImg.alt = '';
    if (counterEl) {
      counterEl.textContent = '';
      counterEl.hidden = true;
    }
    updateLbNavVisibility();
  };

  const close = ({ animate = true, dismissSwipe = false, dismissDy = 0, dismissVy = 0 } = {}) => {
    if (!open) return;
    if (reducedMotion) animate = false;
    if (lb.classList.contains('is-closing')) return;

    if (!animate) {
      finalizeClose();
      return;
    }

    lb.classList.toggle('is-closing-swipe', Boolean(dismissSwipe));
    lb.classList.add('is-closing');
    navigating = true;
    if (!dismissSwipe) {
      clearLbImgVisualState();
    } else {
      shell.classList.remove('is-dragging');
      const inertia = Math.max(0, Math.min(dismissVy * 220, 220));
      const targetDy = Math.max(140, dismissDy * DRAG_FOLLOW + inertia);
      lbImg.style.transition = 'transform 0.24s cubic-bezier(0.12, 0.82, 0.26, 1), opacity 0.22s ease-out';
      lbImg.style.transform = `translate3d(0, ${targetDy}px, 0) scale(0.97)`;
      lbImg.style.opacity = '0';
    }

    const token = ++navToken;
    clearNavTimer();
    navTimer = window.setTimeout(() => {
      if (navToken !== token) return;
      finalizeClose();
    }, 260);

    const onDone = (e: TransitionEvent) => {
      if (e.target !== lb) return;
      lb.removeEventListener('transitionend', onDone);
      if (navToken !== token) return;
      finalizeClose();
    };
    lb.addEventListener('transitionend', onDone);
  };

  const showNext = () => {
    if (gallery.length < 2) return;
    index = (index + 1) % gallery.length;
    render();
  };
  const showPrev = () => {
    if (gallery.length < 2) return;
    index = (index - 1 + gallery.length) % gallery.length;
    render();
  };

  const playSwap = (direction: 'next' | 'prev') => {
    if (gallery.length < 2) return;
    if (reducedMotion) {
      clearLbImgVisualState();
      if (direction === 'next') showNext();
      else showPrev();
      return;
    }
    if (navigating) return;
    navigating = true;
    navToken += 1;
    const token = navToken;
    let swapped = false;
    clearNavTimer();
    // Fallback: if transitionend is lost (fast swipes / iOS), recover navigation state.
    navTimer = window.setTimeout(() => {
      if (!open) return;
      if (navToken !== token) return;
      // Ensure we still advance at least once (prevents "same image" on lost transitionend).
      if (!swapped) {
        if (direction === 'next') showNext();
        else showPrev();
      }
      navigating = false;
      clearLbImgVisualState();
    }, 900);
    shell.classList.remove('is-dragging');
    // Preload the target image early to reduce flash on swap.
    const targetIndex = direction === 'next' ? (index + 1) % gallery.length : (index - 1 + gallery.length) % gallery.length;
    preloadIndex(targetIndex);
    const w = Math.min(window.innerWidth * 0.48, 480);
    const exitX = direction === 'next' ? -w : w;
    lbImg.style.transition = 'transform 0.2s cubic-bezier(0.45, 0, 0.75, 1), opacity 0.16s ease-out';
    lbImg.style.transform = `translate3d(${exitX}px, 0, 0) scale(0.97)`;
    lbImg.style.opacity = '0.55';

    const onExitEnd = (e: TransitionEvent) => {
      if (e.target !== lbImg || e.propertyName !== 'transform') return;
      lbImg.removeEventListener('transitionend', onExitEnd);
      if (!open || navToken !== token) return;
      swapped = true;
      if (direction === 'next') showNext();
      else showPrev();
      lbImg.style.transition = 'none';
      lbImg.style.transform = `translate3d(${-exitX}px, 0, 0) scale(0.97)`;
      lbImg.style.opacity = '0.72';
      void lbImg.offsetHeight;
      lbImg.style.transition = 'transform 0.3s cubic-bezier(0.22, 1, 0.32, 1), opacity 0.24s ease-out';
      lbImg.style.transform = 'translate3d(0, 0, 0) scale(1)';
      lbImg.style.opacity = '1';
      const onEnterEnd = (e: TransitionEvent) => {
        if (e.target !== lbImg || e.propertyName !== 'transform') return;
        lbImg.removeEventListener('transitionend', onEnterEnd);
        if (!open || navToken !== token) return;
        clearLbImgVisualState();
        navigating = false;
        clearNavTimer();
      };
      lbImg.addEventListener('transitionend', onEnterEnd);
    };
    lbImg.addEventListener('transitionend', onExitEnd);
  };

  const openAt = (i: number) => {
    gallery = opts.collectItems();
    if (!gallery.length) return;
    index = Math.max(0, Math.min(i, gallery.length - 1));
    open = true;
    navigating = false;
    wheelSum = 0;
    navToken += 1;
    clearNavTimer();
    render();
    clearLbImgVisualState();
    lb.hidden = false;
    lb.setAttribute('aria-hidden', 'false');
    applyBodyScrollLock();
    closeBtn.focus({ preventScroll: true });
  };

  pageRoot.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (opts.ignoreSelector && t.closest(opts.ignoreSelector)) return;
    const trig = t.closest(opts.triggerSelector);
    if (!(trig instanceof HTMLElement) || !pageRoot.contains(trig)) return;
    e.preventDefault();
    const fromAttr = Number(trig.getAttribute('data-index') || '');
    const i = Number.isFinite(fromAttr) ? fromAttr : opts.indexOfTrigger ? opts.indexOfTrigger(trig) : 0;
    openAt(i);
  });

  backdrop.addEventListener('click', () => close({ animate: true }));
  closeBtn.addEventListener('click', () => close({ animate: true }));

  if (prevBtn) {
    prevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      playSwap('prev');
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      playSwap('next');
    });
  }

  document.addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close({ animate: true });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      playSwap('next');
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      playSwap('prev');
    }
  });

  // ── 縮放手勢：在滑動切換之前攔截（capture），放大中或雙指時不觸發切換／關閉 ──
  if (opts.zoomable) {
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch: { dist: number; zoom: number } | null = null;
    let pan: { x: number; y: number; panX: number; panY: number } | null = null;
    let tap: { t: number; x: number; y: number } | null = null;
    let moved = false;
    const distance = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    const midpoint = () => { const [a, b] = [...pointers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };

    shell.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!open) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = false;
      if (pointers.size === 2) {
        pinch = { dist: distance(), zoom };
        pan = null;
        clearLbImgVisualState();
        e.stopImmediatePropagation();
      } else if (isZoomed()) {
        pan = { x: e.clientX, y: e.clientY, panX, panY };
        shell.setPointerCapture(e.pointerId);
        e.stopImmediatePropagation();
      }
    }, { capture: true });

    shell.addEventListener('pointermove', (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      const prev = pointers.get(e.pointerId)!;
      if (Math.abs(prev.x - e.clientX) + Math.abs(prev.y - e.clientY) > 2) moved = true;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size >= 2) {
        const mid = midpoint();
        zoomAt(pinch.zoom * (distance() / pinch.dist), mid.x, mid.y);
        e.stopImmediatePropagation();
      } else if (pan) {
        panX = pan.panX + (e.clientX - pan.x);
        panY = pan.panY + (e.clientY - pan.y);
        applyZoom();
        e.stopImmediatePropagation();
      }
    }, { capture: true });

    const endPointer = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      const wasGesture = Boolean(pinch || pan);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 0) pan = null;
      if (zoom < 1.05) resetZoom();
      // 觸控雙擊：放大到 2.5 倍或還原
      if (e.pointerType !== 'mouse' && !moved && !wasGesture) {
        const now = e.timeStamp;
        if (tap && now - tap.t < 300 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 30) {
          tap = null;
          if (isZoomed()) resetZoom(); else zoomAt(DOUBLE_ZOOM, e.clientX, e.clientY);
          e.stopImmediatePropagation();
          return;
        }
        tap = { t: now, x: e.clientX, y: e.clientY };
      }
      if (wasGesture) e.stopImmediatePropagation();
    };
    shell.addEventListener('pointerup', endPointer, { capture: true });
    shell.addEventListener('pointercancel', endPointer, { capture: true });

    // 滑鼠雙擊放大／還原
    lbImg.addEventListener('dblclick', (e) => {
      if (!open) return;
      e.preventDefault();
      if (isZoomed()) resetZoom(); else zoomAt(DOUBLE_ZOOM, e.clientX, e.clientY);
    });
    // 滾輪：往上放大；放大中往下縮小（還原後再往下才是原本的關閉手勢）
    lb.addEventListener('wheel', (e: WheelEvent) => {
      if (!open) return;
      if (e.deltaY < 0 || isZoomed()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        zoomAt(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
      }
    }, { passive: false });
    zoomBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isZoomed()) resetZoom(); else zoomAt(DOUBLE_ZOOM);
    });
    // 放大時左右鍵不切換；+／- 鍵縮放
    document.addEventListener('keydown', (e) => {
      if (!open) return;
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(zoom * 1.25); }
      else if (e.key === '-') { e.preventDefault(); zoomAt(zoom / 1.25); }
      else if (isZoomed() && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.stopImmediatePropagation(); }
    }, { capture: true });
  }

  // 觸控：左右滑切換 + 往下滑退出（與 promo 相同手感）
  const SWIPE_MIN_PX = 42;
  const SWIPE_DOMINANCE = 1.1;
  const DISMISS_MIN_PX = 78;
  const DISMISS_DOMINANCE = 1.2;
  const DRAG_FOLLOW = 1.14;
  let swipePointerId: number | null = null;
  let swipeStartX = 0;
  let swipeStartY = 0;
  let swipeLastX = 0;
  let swipeLastY = 0;
  let swipeLastT = 0;
  let swipeVy = 0;
  let gesture: 'swipe' | 'dismiss' | null = null;

  const applyDragVisual = (dx: number, dy: number) => {
    lbImg.style.transition = 'none';
    if (gesture === 'dismiss') {
      const followY = dy * DRAG_FOLLOW;
      const clamped = Math.max(0, Math.min(dy / 280, 0.6));
      lbImg.style.transform = `translate3d(0, ${followY}px, 0)`;
      lbImg.style.opacity = String(1 - clamped);
    } else {
      lbImg.style.transform = `translate3d(${dx * DRAG_FOLLOW}px, 0, 0)`;
      lbImg.style.opacity = '';
    }
  };

  const endSwipePointer = (e: PointerEvent, cancelled: boolean) => {
    if (!swipeAllowed()) return;
    if (swipePointerId !== e.pointerId) return;
    swipePointerId = null;
    const gestureAtEnd = gesture;
    gesture = null;
    try {
      shell.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!open || gallery.length < 2) {
      clearLbImgVisualState();
      return;
    }
    if (cancelled || navigating) {
      springBackLbImg();
      return;
    }
    const dx = e.clientX - swipeStartX;
    const dy = e.clientY - swipeStartY;
    if (opts.swipeDownDismiss !== false && gestureAtEnd === 'dismiss') {
      const speedDismiss = swipeVy > 0.55 && dy > 30;
      if ((dy > DISMISS_MIN_PX && Math.abs(dy) > Math.abs(dx) * DISMISS_DOMINANCE) || speedDismiss) {
        close({ animate: true, dismissSwipe: true, dismissDy: dy, dismissVy: swipeVy });
      }
      else springBackLbImg();
      return;
    }
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * SWIPE_DOMINANCE) {
      springBackLbImg();
      return;
    }
    playSwap(dx < 0 ? 'next' : 'prev');
  };

  shell.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      if (!swipeAllowed()) return;
      if (!open || gallery.length < 2 || navigating) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      swipePointerId = e.pointerId;
      swipeStartX = e.clientX;
      swipeStartY = e.clientY;
      swipeLastX = e.clientX;
      swipeLastY = e.clientY;
      swipeLastT = e.timeStamp;
      swipeVy = 0;
      gesture = null;
      shell.classList.remove('is-dragging');
      shell.setPointerCapture(e.pointerId);
    },
    { passive: true }
  );

  shell.addEventListener(
    'pointermove',
    (e: PointerEvent) => {
      if (!swipeAllowed()) return;
      if (swipePointerId !== e.pointerId || !open || gallery.length < 2 || navigating) return;
      const dx = e.clientX - swipeStartX;
      const dy = e.clientY - swipeStartY;
      const dt = Math.max(1, e.timeStamp - swipeLastT);
      swipeVy = (e.clientY - swipeLastY) / dt;
      swipeLastX = e.clientX;
      swipeLastY = e.clientY;
      swipeLastT = e.timeStamp;
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      shell.classList.add('is-dragging');
      if (!gesture) {
        if (dy > 0 && Math.abs(dy) > Math.abs(dx) * DISMISS_DOMINANCE) gesture = 'dismiss';
        else gesture = 'swipe';
      }
      applyDragVisual(dx, dy);
    },
    { passive: true }
  );

  shell.addEventListener('pointerup', (e) => endSwipePointer(e, false), { passive: true });
  shell.addEventListener('pointercancel', (e) => endSwipePointer(e, true), { passive: true });
  shell.addEventListener('lostpointercapture', (e: PointerEvent) => {
    if (!swipeAllowed()) return;
    if (swipePointerId === e.pointerId && shell.classList.contains('is-dragging')) {
      swipePointerId = null;
      gesture = null;
      springBackLbImg();
    }
  });

  if (opts.wheelDismiss) {
    lb.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (!open) return;
        if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
        if (e.deltaY <= 0) return;
        wheelSum += e.deltaY;
        if (wheelSum > (opts.wheelDismissThreshold ?? 140)) close({ animate: true });
      },
      { passive: true }
    );
  }
}

