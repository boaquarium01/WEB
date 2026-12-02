/**
 * 正式版建置（boaquarium.com）。
 *
 * 建置時會把 PUBLIC_* 寫死進程式（例如後台「預覽／QR」的網址），來源是 .env 與 .dev.vars
 * （Cloudflare 外掛會讀 .dev.vars），而且不會被 --mode 或外部環境變數蓋掉。
 * 所以建置期間暫時把 .env、.dev.vars 換成正式版（.env.prod、.dev.vars.prod），
 * 建置完（成功或失敗）一定還原成 V2 測試站的檔案。
 *
 * 用法：npm run build:prod（deploy:prod 會先執行這個）
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, renameSync } from 'node:fs';

const SWAPS = [
	{ file: '.env', prod: '.env.prod' },
	{ file: '.dev.vars', prod: '.dev.vars.prod' },
];
const backupOf = (file) => `${file}.v2-backup`;

for (const { file, prod } of SWAPS) {
	if (!existsSync(prod)) {
		console.error(`找不到 ${prod}（正式版設定），無法建置正式版`);
		process.exit(1);
	}
	if (!/^PUBLIC_SITE_URL=https:\/\/boaquarium\.com\s*$/m.test(readFileSync(prod, 'utf8'))) {
		console.error(`${prod} 的 PUBLIC_SITE_URL 不是 https://boaquarium.com，請確認後再建置`);
		process.exit(1);
	}
	if (existsSync(backupOf(file))) {
		console.error(`發現 ${backupOf(file)}：上次建置可能中斷。請確認後把它改回 ${file} 再重試。`);
		process.exit(1);
	}
}

const swapped = [];
let status = 1;
try {
	for (const { file, prod } of SWAPS) {
		if (existsSync(file)) renameSync(file, backupOf(file));
		swapped.push(file);
		copyFileSync(prod, file);
	}
	const result = spawnSync(process.execPath, ['node_modules/astro/bin/astro.mjs', 'build', '--mode', 'prod'], { stdio: 'inherit' });
	status = result.status ?? 1;
} finally {
	for (const file of swapped) {
		if (existsSync(backupOf(file))) renameSync(backupOf(file), file);
	}
}
process.exit(status);
