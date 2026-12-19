/**
 * Sanity Image Pipeline：URL 建構、srcset、LQIP（極小模糊預覽）
 */
import { createImageUrlBuilder, type SanityImageSource } from '@sanity/image-url';
import { readSanityProjectDataset } from './env';

type ImageUrlBuilder = ReturnType<typeof createImageUrlBuilder>;

/** 與 fetchProducts／fetchPromotions 共用 env，避免列表有圖、詳情 SanityImage 卻缺 projectId 而空白 */
function readProject() {
  return readSanityProjectDataset();
}

/** 單一建構器（與舊程式相容）；缺 asset 或格式錯誤時回傳 null */
export function urlForImage(source: SanityImageSource | undefined | null): ReturnType<ImageUrlBuilder['image']> | null {
  const { projectId, dataset } = readProject();
  if (!source || !projectId) return null;
  try {
    /** 忽略 Studio 裁切／熱點，網址對應完整原圖（版型再用 object-fit 控制顯示） */
    return createImageUrlBuilder({ projectId, dataset }).image(source).ignoreImageParams();
  } catch {
    return null;
  }
}

/** 響應式寬度列表（與 srcset 搭配） */
export const SANITY_IMAGE_WIDTHS = [400, 600, 800, 1200, 1600] as const;

export function buildSrcSet(source: SanityImageSource, widths: readonly number[] = SANITY_IMAGE_WIDTHS): string {
  const parts: string[] = [];
  for (const w of widths) {
    const b = urlForImage(source);
    if (!b) break;
    try {
      const u = b.width(w).fit('max').auto('format').format('webp').quality(85).url();
      parts.push(`${u} ${w}w`);
    } catch {
      /* 略過無法解析的寬度 */
    }
  }
  return parts.join(', ');
}

/** LQIP：極小尺寸 + blur，供首屏前顯示 */
export function buildLqipUrl(source: SanityImageSource): string | null {
  const b = urlForImage(source);
  if (!b) return null;
  try {
    return b.width(24).fit('max').blur(22).format('webp').quality(25).url();
  } catch {
    return null;
  }
}

/** 單一預設 src（fallback） */
export function buildDefaultSrc(source: SanityImageSource, width = 800): string | null {
  const b = urlForImage(source);
  if (!b) return null;
  try {
    return b.width(width).fit('max').auto('format').format('webp').quality(85).url();
  } catch {
    return null;
  }
}

/**
 * Sanity 圖片網址改出多種寬度的 srcset，讓瀏覽器依螢幕大小只下載需要的尺寸
 * （例如手機上 170px 寬的商品卡不必下載 1200px 的圖）。非 Sanity 網址回傳 undefined。
 */
export function sanitySrcset(url: string | null | undefined, widths: readonly number[] = [320, 480, 720, 960]): string | undefined {
  if (!url) return undefined;
  const wm = url.startsWith('/wm/');
  if (!wm && !url.includes('cdn.sanity.io')) return undefined;
  try {
    return widths
      .map((w) => {
        const u = new URL(url, 'https://x.invalid');
        u.searchParams.set('w', String(w));
        if (!wm && !u.searchParams.has('auto')) u.searchParams.set('auto', 'format');
        return `${wm ? u.pathname + u.search : u.toString()} ${w}w`;
      })
      .join(', ');
  } catch {
    return undefined;
  }
}
