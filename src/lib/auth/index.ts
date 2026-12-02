import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { genericOAuth, line } from 'better-auth/plugins/generic-oauth';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '../db/client';
import * as schema from '../db/schema';
import { getServerEnv } from '../env';
import { getRequestScope } from '../request-scope';
import { sendAuthEmail } from '../email/adapter';
import { passwordResetEmail, verificationOtpEmail } from '../email/templates';
import { ensureCustomerForUser } from '../services/customer';
import { isSyntheticProviderEmail, passwordPolicyMessage } from './policies.js';
import { appHandoff } from './app-handoff';

function createAuth() {
	const env = getServerEnv();
	const db = getDb();
	const lineProvider = env.LINE_CHANNEL_ID && env.LINE_CHANNEL_SECRET
		? {
				...line({
					providerId: 'line',
					clientId: env.LINE_CHANNEL_ID,
					clientSecret: env.LINE_CHANNEL_SECRET,
					// LINE email is optional and requires a separate permission grant.
					scopes: ['openid', 'profile'],
				}),
				// Always load the subject from LINE's authenticated UserInfo endpoint;
				// do not trust an unverified decoded ID-token payload as the account key.
				getUserInfo: async (tokens: { accessToken?: string | null }) => {
					if (!tokens.accessToken) return null;
					const response = await fetch('https://api.line.me/oauth2/v2.1/userinfo', {
						headers: { Authorization: `Bearer ${tokens.accessToken}` },
					});
					if (!response.ok) return null;
					const profile = await response.json() as { sub?: unknown; name?: unknown; picture?: unknown };
					if (typeof profile.sub !== 'string' || !profile.sub) return null;
					return {
						sub: profile.sub,
						name: typeof profile.name === 'string' && profile.name.trim() ? profile.name : 'LINE 會員',
						// Better Auth's user.email is required. This non-deliverable address
						// is never used as the member's contact email or identity key.
						email: `line-${encodeURIComponent(profile.sub)}@line-user.invalid`,
						emailVerified: false,
						image: typeof profile.picture === 'string' ? profile.picture : undefined,
					};
				},
			}
		: null;

	return betterAuth({
		database: drizzleAdapter(db, {
			provider: 'pg',
			schema: {
				user: schema.user,
				session: schema.session,
				account: schema.account,
				verification: schema.verification,
				rateLimit: schema.rateLimit,
			},
		}),
		secret: env.BETTER_AUTH_SECRET,
		baseURL: env.BETTER_AUTH_URL,
		socialProviders: {
			...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? {
				google: {
					clientId: env.GOOGLE_CLIENT_ID,
					clientSecret: env.GOOGLE_CLIENT_SECRET,
					// 不設 requireEmailVerification：它檢查的是「會員」的 email 是否驗證，
					// 先用 LINE 註冊再綁 Google 的會員，email 是 LINE 的佔位地址（未驗證），會永遠無法用 Google 登入。
					// Google 帳號本身已由 Google 驗證；且已關閉依 email 自動合併帳號，不會有冒用風險。
				},
			} : {}),
		},
		plugins: [
			appHandoff(),
			...(lineProvider ? [genericOAuth({ config: [lineProvider] })] : []),
			emailOTP({
				otpLength: 6,
				expiresIn: 10 * 60,
				allowedAttempts: 3,
				storeOTP: 'hashed',
				disableSignUp: true,
				overrideDefaultEmailVerification: true,
				sendVerificationOTP: async ({ email, otp, type }) => {
					if (type !== 'email-verification' || isSyntheticProviderEmail(email)) return;
					// .test 是保留網域，寄了只會退信；本機測試時改印在終端機
					if (email.endsWith('.test')) {
						if (import.meta.env?.DEV) console.info(`[email-otp] ${email} 驗證碼 ${otp}`);
						return;
					}
					await sendAuthEmail({ to: email, ...verificationOtpEmail(otp) });
				},
			}),
		],
		account: {
			accountLinking: {
				enabled: true,
				disableImplicitLinking: true,
				// Allow explicit linking from the signed-in security page. This does not
				// enable email-based auto-merging because implicit linking stays disabled.
				trustedProviders: ['google', 'line'],
				allowDifferentEmails: true,
				allowUnlinkingAll: false,
			},
			// 內建的「同一瀏覽器」檢查改由下方 hooks 自己做：主畫面 App 開始的登入，
			// 授權常在 LINE／Chrome 完成（不同瀏覽器），只對這種登入放寬；一般登入照樣嚴格比對。
			skipStateCookieCheck: true,
		},
		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				if (ctx.path.startsWith('/callback/')) {
					const state = String(ctx.query?.state ?? ctx.body?.state ?? '');
					if (!state) return;
					const cookieState = await ctx.getSignedCookie(ctx.context.createAuthCookie('state').name, ctx.context.secret);
					if (cookieState === state) return;
					// 沒有對應的 cookie：只允許「主畫面 App 登入交接」的流程（登入完成頁是 /account/app-login-done）
					const record = await ctx.context.internalAdapter.findVerificationValue(state).catch(() => null);
					let data: { callbackURL?: string; errorURL?: string } = {};
					try { data = record ? JSON.parse(record.value) : {}; } catch { /* 資料格式不對就當作不允許 */ }
					if (String(data.callbackURL ?? '').includes('/account/app-login-done')) return;
					const errorURL = new URL(data.errorURL || '/account/login', ctx.context.baseURL);
					errorURL.searchParams.set('error', 'state_mismatch');
					throw ctx.redirect(errorURL.toString());
				}
				// 註冊、重設、修改、設定密碼一律套用同一份密碼規則（見 policies.js）
				const field = ctx.path === '/sign-up/email' ? 'password' : ['/reset-password', '/change-password', '/set-password'].includes(ctx.path) ? 'newPassword' : null;
				if (!field) return;
				const message = passwordPolicyMessage(String(ctx.body?.[field] ?? ''));
				if (message) throw new APIError('BAD_REQUEST', { message });
			}),
		},
		emailAndPassword: {
			enabled: true,
			minPasswordLength: 8,
			requireEmailVerification: true,
			resetPasswordTokenExpiresIn: 60 * 60,
			revokeSessionsOnPasswordReset: true,
			onExistingUserSignUp: async () => undefined,
			sendResetPassword: async ({ user, url }) => {
				if (isSyntheticProviderEmail(user.email)) return;
				await sendAuthEmail({ to: user.email, ...passwordResetEmail(url) });
			},
		},
		emailVerification: {
			sendOnSignUp: true,
			sendOnSignIn: true,
			// 輸入驗證碼成功後直接登入，不用再輸入一次帳密
			autoSignInAfterVerification: true,
		},
		// 只開放「寄驗證碼」與「驗證 Email」；其他驗證碼功能目前用不到
		disabledPaths: [
			'/sign-in/email-otp',
			'/email-otp/check-verification-otp',
			'/email-otp/request-password-reset',
			'/forget-password/email-otp',
			'/email-otp/reset-password',
			'/email-otp/request-email-change',
			'/email-otp/change-email',
		],
		rateLimit: {
			enabled: true,
			storage: 'database',
			window: 60,
			max: 100,
			customRules: {
				'/sign-in/email': { window: 60, max: 5 },
				'/sign-up/email': { window: 60, max: 5 },
				'/request-password-reset': { window: 60, max: 1 },
				'/send-verification-email': { window: 60, max: 3 },
				'/email-otp/send-verification-otp': { window: 60, max: 2 },
				'/email-otp/verify-email': { window: 60, max: 10 },
				'/sign-in/social': { window: 60, max: 10 },
			},
		},
		advanced: {
			useSecureCookies: env.BETTER_AUTH_URL.startsWith('https://'),
			ipAddress: { ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for'] },
		},
		trustedOrigins: [
			env.BETTER_AUTH_URL,
			...(process.env.NODE_ENV === 'production'
				? []
				: ['http://localhost:4321', 'http://127.0.0.1:4321']),
		],
		databaseHooks: {
			account: {
				create: {
					// 先用 LINE 註冊（email 是佔位地址）、之後綁 Google 的會員：改用 Google 驗證過的 email，
					// 這樣後台管理員名單、操作紀錄、訂單通知信都會是真正的 email。
					after: async (created) => {
						if (created.providerId !== 'google' || !created.idToken) return;
						try {
							const payload = JSON.parse(Buffer.from(String(created.idToken).split('.')[1] ?? '', 'base64url').toString('utf8')) as { email?: string; email_verified?: boolean };
							const googleEmail = payload.email?.trim().toLowerCase();
							if (!googleEmail || !payload.email_verified) return;
							const [member] = await db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, created.userId)).limit(1);
							if (!member || !isSyntheticProviderEmail(member.email)) return;
							const [taken] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, googleEmail)).limit(1);
							if (taken) return; // 這個 Gmail 已是另一個會員，不合併
							await db.update(schema.user).set({ email: googleEmail, emailVerified: true, updatedAt: new Date() }).where(eq(schema.user.id, created.userId));
							await db.update(schema.customers).set({ contactEmail: googleEmail, updatedAt: new Date() }).where(and(eq(schema.customers.userId, created.userId), isNull(schema.customers.contactEmail)));
						} catch (error) {
							console.error('[auth] 綁定 Google 後更新 email 失敗', error);
						}
					},
				},
			},
			user: {
				create: {
				after: async (createdUser, context) => {
					await ensureCustomerForUser(createdUser.id, createdUser.name, createdUser.email);
					const isSocialSignUp = Boolean(context?.path?.includes('/callback/'));
					if (isSocialSignUp) {
						await db.update(schema.customers).set({
							contactEmail: isSyntheticProviderEmail(createdUser.email) ? null : createdUser.email,
							onboardingCompleted: false,
							updatedAt: new Date(),
						}).where(eq(schema.customers.userId, createdUser.id));
					}
				},
				},
			},
		},
	});
}

type AuthInstance = ReturnType<typeof createAuth>;

let auth: AuthInstance | null = null;

/**
 * Better Auth instance (server-only).
 */
export function getAuth(): AuthInstance {
	// 綁定了當次請求的資料庫連線，所以 Workers 上每次請求各建一個
	const scope = getRequestScope();
	if (scope) {
		scope.auth ??= createAuth();
		return scope.auth as AuthInstance;
	}
	if (!auth) {
		auth = createAuth();
	}
	return auth;
}

export type { AuthInstance };
