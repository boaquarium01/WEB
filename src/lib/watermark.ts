/**
 * 商品圖浮水印：/wm/images/<projectId>/<dataset>/<file>?w=...
 * 向 Sanity CDN 取圖，用 Cloudflare Images binding 在右下角疊上「水博館水族」(public/watermark.png)，並快取結果。
 * 原圖不變；失敗時退回原圖，避免網站缺圖。
 */
type ImagesBinding = {
	input(stream: ReadableStream): {
		transform(o: Record<string, unknown>): any;
		draw(overlay: any, o: Record<string, unknown>): any;
	};
};
export type WatermarkEnv = { IMAGES?: ImagesBinding; ASSETS?: { fetch(req: Request | string): Promise<Response> } };

export const WM_PREFIX = '/wm/images/';
const ALLOWED_PARAMS = ['w', 'h', 'fit', 'q', 'rect', 'crop'];

export async function handleWatermark(request: Request, env: WatermarkEnv, ctx: ExecutionContext): Promise<Response> {
	const url = new URL(request.url);
	const path = url.pathname.slice(WM_PREFIX.length);
	if (!/^[a-z0-9]+\/[a-z0-9_-]+\/[a-f0-9]+-\d+x\d+\.(png|jpe?g|webp|gif)$/i.test(path)) return new Response('Not found', { status: 404 });

	const upstream = new URL(`https://cdn.sanity.io/images/${path}`);
	for (const k of ALLOWED_PARAMS) { const v = url.searchParams.get(k); if (v) upstream.searchParams.set(k, v); }
	upstream.searchParams.set('fm', 'jpg');
	if (!upstream.searchParams.has('q')) upstream.searchParams.set('q', '85');

	const accept = request.headers.get('Accept') ?? '';
	const format = accept.includes('image/avif') ? 'image/avif' : accept.includes('image/webp') ? 'image/webp' : 'image/jpeg';
	const cacheKey = new Request(`${url.origin}${url.pathname}?${upstream.searchParams}&_f=${format}&_v=3`);
	const cache = (caches as any).default as Cache;
	const hit = await cache.match(cacheKey);
	if (hit) return hit;

	const source = await fetch(upstream.toString());
	if (!source.ok || !source.body) return new Response('Not found', { status: source.status || 404 });
	if (!env.IMAGES || !env.ASSETS) return Response.redirect(upstream.toString(), 302);

	// 推算輸出寬度：檔名含原始尺寸，fit=max 不放大
	const dims = path.match(/-(\d+)x(\d+)\./)!;
	const rect = (url.searchParams.get('rect') ?? '').split(',').map(Number);
	const ow = rect.length === 4 && rect[2] > 0 ? rect[2] : Number(dims[1]);
	const oh = rect.length === 4 && rect[3] > 0 ? rect[3] : Number(dims[2]);
	const reqW = Number(url.searchParams.get('w')) || 0;
	const reqH = Number(url.searchParams.get('h')) || 0;
	let outW = reqW || ow;
	if (!reqW && reqH) outW = Math.round((Math.min(reqH, oh) / oh) * ow);
	const markW = Math.max(70, Math.round(outW * 0.26));
	const outH = Math.round((outW / ow) * oh);
	const markH = Math.round((markW * 84) / 420);
	const pad = Math.max(6, Math.round(outW * 0.03));

	try {
		const mark = await env.ASSETS.fetch(new Request(`${url.origin}/watermark.png`));
		if (!mark.ok || !mark.body) throw new Error('watermark missing');
		const result = await env.IMAGES.input(source.body)
			.draw(env.IMAGES.input(mark.body).transform({ width: markW, height: markH, fit: 'scale-down' }), { opacity: 0.6, top: outH - markH - pad, left: outW - markW - pad })
			.output({ format, quality: 85 });
		const res = result.response() as Response;
		const out = new Response(res.body, { headers: { 'Content-Type': format, 'Cache-Control': 'public, max-age=31536000, immutable', Vary: 'Accept' } });
		ctx.waitUntil(cache.put(cacheKey, out.clone()));
		return out;
	} catch (error) {
		console.error('[watermark] failed', error);
		return Response.redirect(upstream.toString(), 302);
	}
}

/** cdn.sanity.io 商品圖網址 → 浮水印網址（保留 w/h 等參數）；非 Sanity 網址原樣回傳 */
export function toWatermarkUrl(src: string): string {
	const m = src.match(/^https:\/\/cdn\.sanity\.io\/images\/([^?]+)(\?.*)?$/);
	if (!m) return src;
	const params = new URLSearchParams(m[2]?.slice(1) ?? '');
	const keep = new URLSearchParams();
	for (const k of ALLOWED_PARAMS) { const v = params.get(k); if (v) keep.set(k, v); }
	const q = keep.toString();
	return `${WM_PREFIX}${m[1]}${q ? `?${q}` : ''}`;
}
