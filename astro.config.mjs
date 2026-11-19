// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
	output: 'server',
	adapter: cloudflare(),
	// 本機開發的 Astro 工具列會蓋住手機版底部固定按鈕（只出現在本機，正式站本來就沒有）
	devToolbar: { enabled: false },
	// 跨站表單防護改在 src/middleware.ts 做（規則相同），才能放行綠界門市地圖／物流狀態的回傳
	security: { checkOrigin: false },
	// 手指／滑鼠一按下連結就先載入下一頁（比放開時才開始載入快約 0.1–0.3 秒）
	prefetch: { prefetchAll: true, defaultStrategy: 'tap' },
	vite: {
		plugins: [tailwindcss()],
	},
});
