/**
 * 主畫面 App（iPhone「加入主畫面」）的社群登入交接。
 *
 * iPhone 的主畫面 App 和 Safari 是分開的 cookie 空間：在 App 裡按 LINE／Google 登入時，
 * 授權常會跳到 LINE App 或 Safari 完成，登入成功的是 Safari，不是主畫面 App。
 *
 * 交接流程：
 * 1. App 產生只有自己知道的密碼 s，把 h = SHA-256(s) 放進登入完成網址。
 * 2. 在任何瀏覽器完成登入後，登入完成頁呼叫 /app-handoff/complete，記下「h 的主人已登入」（10 分鐘內有效）。
 * 3. App 回來時用 s 呼叫 /app-handoff/claim，伺服器比對 SHA-256(s) 後，替 App 建立自己的登入狀態（一次性）。
 * 只看得到網址裡 h 的人無法反推出 s，所以無法冒領。
 */
import type { BetterAuthPlugin } from 'better-auth';
import { createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';

const HEX64 = /^[0-9a-f]{64}$/;
const identifierOf = (h: string) => `app-handoff:${h}`;

async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const appHandoff = () =>
	({
		id: 'app-handoff',
		endpoints: {
			appHandoffComplete: createAuthEndpoint(
				'/app-handoff/complete',
				{ method: 'POST', body: z.object({ h: z.string() }), use: [sessionMiddleware] },
				async (ctx) => {
					const h = ctx.body.h.toLowerCase();
					if (!HEX64.test(h)) return ctx.json({ ok: false });
					const identifier = identifierOf(h);
					await ctx.context.internalAdapter.deleteVerificationByIdentifier(identifier).catch(() => {});
					await ctx.context.internalAdapter.createVerificationValue({
						identifier,
						value: ctx.context.session.user.id,
						expiresAt: new Date(Date.now() + 10 * 60 * 1000),
					});
					return ctx.json({ ok: true });
				},
			),
			appHandoffClaim: createAuthEndpoint(
				'/app-handoff/claim',
				{ method: 'POST', body: z.object({ s: z.string().min(32).max(128) }) },
				async (ctx) => {
					const identifier = identifierOf(await sha256Hex(ctx.body.s));
					const record = await ctx.context.internalAdapter.findVerificationValue(identifier);
					if (!record) return ctx.json({ status: 'pending' as const });
					await ctx.context.internalAdapter.deleteVerificationByIdentifier(identifier);
					if (record.expiresAt < new Date()) return ctx.json({ status: 'expired' as const });
					const user = await ctx.context.internalAdapter.findUserById(record.value);
					if (!user) return ctx.json({ status: 'expired' as const });
					const session = await ctx.context.internalAdapter.createSession(user.id);
					await setSessionCookie(ctx, { session, user });
					return ctx.json({ status: 'ok' as const });
				},
			),
		},
		rateLimit: [{ pathMatcher: (path) => path === '/app-handoff/claim', window: 60, max: 60 }],
	}) satisfies BetterAuthPlugin;
