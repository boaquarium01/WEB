import { defineMiddleware } from 'astro:middleware';
import { getAdminPathSlug } from './lib/admin/path';
import { getAdminRoleForUser } from './lib/services/admin-users';
import { getAuth } from './lib/auth';
import { getCustomerByUserId } from './lib/services/customer';
import { ALL_PERMISSIONS, getPartnerPermissions, permissionForPath, permissionLabel } from './lib/admin/permissions';
import { isReadOnlyRequest, readRequestFields, writeAuditLog } from './lib/admin/audit';
import { diffSnapshots, isUnchanged, takeSnapshot } from './lib/admin/audit-snapshot';

const PUBLIC_ACCOUNT_PATHS = new Set([
	'/account/login',
	'/account/register',
	'/account/forgot-password',
	'/account/reset-password',
	'/account/verify-email',
]);

function notFound() {
	return new Response(null, { status: 404, statusText: 'Not Found' });
}

/**
 * Attach session; protect account/cart/checkout.
 * Admin only under `/admin/{ADMIN_PATH_SLUG}/…` (+ optional `/admin` redirect in pages).
 */
/**
 * 跨站表單防護（取代 Astro 內建 checkOrigin，見 astro.config.mjs）：規則相同，
 * 只放行綠界回呼——門市回傳只存 cookie，物流狀態另外驗 CheckMacValue。
 */
const CROSS_SITE_FORM_ALLOWED = new Set(['/api/logistics/map-reply', '/api/logistics/status']);
function isForbiddenCrossSiteForm(request: Request, url: URL): boolean {
	if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return false;
	if (CROSS_SITE_FORM_ALLOWED.has(url.pathname)) return false;
	const contentType = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
	if (contentType && !['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'].includes(contentType)) return false;
	const fetchSite = request.headers.get('sec-fetch-site');
	if (fetchSite) return fetchSite !== 'same-origin' && fetchSite !== 'none';
	const origin = request.headers.get('origin');
	return Boolean(origin) && origin !== url.origin;
}

export const onRequest = defineMiddleware(async (context, next) => {
	if (!context.isPrerendered && isForbiddenCrossSiteForm(context.request, context.url)) {
		return new Response(`Cross-site ${context.request.method} form submissions are forbidden`, { status: 403 });
	}
	context.locals.user = null;
	context.locals.session = null;
	context.locals.isAdmin = false;
	context.locals.adminRole = null;
	context.locals.adminPermissions = new Set();

	try {
		const session = await getAuth().api.getSession({
			headers: context.request.headers,
		});

		if (session) {
			context.locals.user = session.user;
			context.locals.session = session.session;
			context.locals.adminRole = await getAdminRoleForUser(session.user);
			context.locals.isAdmin = context.locals.adminRole !== null;
			if (context.locals.adminRole === 'owner') context.locals.adminPermissions = new Set(ALL_PERMISSIONS);
			else if (context.locals.adminRole === 'staff') context.locals.adminPermissions = await getPartnerPermissions();
		}
	} catch {
		// Soft-fail when env/DB unavailable.
	}

	const path = context.url.pathname.replace(/\/+$/, '') || '/';
	const isAccountArea = path === '/account' || path.startsWith('/account/');
	const isPublicAccount = PUBLIC_ACCOUNT_PATHS.has(path);
	const isCartArea = path === '/cart' || path.startsWith('/cart/');
	const isCheckoutArea = path === '/checkout' || path.startsWith('/checkout/');

	const slug = getAdminPathSlug();
	const isDev = import.meta.env.DEV;
	const isBareAdmin = path === '/admin';
	const isAdminArea = path === '/admin' || path.startsWith('/admin/');

	if (isAdminArea) {
		// Production: hide bare /admin
		if (!isDev && isBareAdmin) {
			return notFound();
		}
		// Wrong / missing slug → 404 (except bare /admin in DEV, which redirects in page)
		if (!isBareAdmin) {
			if (!slug) return notFound();
			const parts = path.split('/').filter(Boolean);
			// ['admin', slug, ...]
			if (parts[1] !== slug) return notFound();
		}

		// 後台專用登入頁：未登入或沒有權限的帳號都導到這裡
		const loginPath = `/admin/${slug}/login`;
		if (path === loginPath) return next();
		if (!context.locals.user || !context.locals.isAdmin) {
			const nextUrl = encodeURIComponent(context.url.pathname + context.url.search);
			return context.redirect(`${loginPath}?next=${nextUrl}`);
		}
		// 夥伴沒有這個功能的權限：回到總覽並說明
		const needed = slug ? permissionForPath(path, slug) : null;
		if (needed && !context.locals.adminPermissions.has(needed)) {
			return context.redirect(`/admin/${slug}/shop?denied=${encodeURIComponent(permissionLabel(needed))}`);
		}
	}

	// Admin APIs (Sanity write/upload, product commerce) use the server's write token,
	// so they must require a signed-in admin just like the /admin pages.
	if (path === '/api/admin' || path.startsWith('/api/admin/')) {
		const deny = (status: number, message: string) =>
			new Response(JSON.stringify({ error: { message } }), {
				status,
				headers: { 'Content-Type': 'application/json; charset=utf-8' },
			});
		if (!context.locals.user) return deny(401, '未登入');
		if (!context.locals.isAdmin) return deny(403, '此帳號沒有後台權限');
		const needed = slug ? permissionForPath(path, slug) : null;
		if (needed && !context.locals.adminPermissions.has(needed)) return deny(403, `沒有「${permissionLabel(needed)}」的權限，請洽總管理員`);
	}

	if (
		((isAccountArea && !isPublicAccount) || isCartArea || isCheckoutArea) &&
		!context.locals.user
	) {
		const nextUrl = encodeURIComponent(path + context.url.search);
		return context.redirect(`/account/login?next=${nextUrl}`);
	}

	if (context.locals.user && (isAccountArea || isCartArea || isCheckoutArea) && path !== '/account/complete-profile') {
		try {
			const customer = await getCustomerByUserId(context.locals.user.id);
			if (customer && !customer.onboardingCompleted) {
				return context.redirect(`/account/complete-profile?next=${encodeURIComponent(path + context.url.search)}`);
			}
		} catch {
			// Keep auth middleware resilient when the profile store is temporarily unavailable.
		}
	}

	if (
		(path === '/account/login' || path === '/account/register') &&
		context.locals.user
	) {
		return context.redirect('/account');
	}

	// 後台真的改到資料的操作（新增、修改、刪除…）自動寫入異動紀錄
	const isAdminWrite = (isAdminArea || path === '/api/admin' || path.startsWith('/api/admin/')) && !['GET', 'HEAD', 'OPTIONS'].includes(context.request.method) && !path.endsWith('/login') && context.locals.isAdmin;
	if (!isAdminWrite) return next();
	const fields = await readRequestFields(context.request);
	if (isReadOnlyRequest(path, fields)) return next();
	// 修改前先拍一次快照，修改後再拍一次，比對出前後值（讀不到就只記動作）
	const before = await takeSnapshot(path, fields).catch(() => null);
	const response = await next();
	if (response.status >= 400) return response; // 失敗＝沒有改到資料
	const user = context.locals.user!;
	const log = (async () => {
		const after = await takeSnapshot(path, fields).catch(() => null);
		if (isUnchanged(before, after)) return; // 存檔但內容沒變
		const changes = diffSnapshots(before, after);
		// 有改到但不在顯示欄位裡（或讀不到前後值）：仍標明有修改，不漏記
		if (!changes.length && (before || after || /^\/api\/admin\/(sanity-dashboard|product-commerce)/.test(path))) changes.push({ f: '內容', b: '—', a: '已修改' });
		await writeAuditLog({
			actorEmail: user.email, actorName: user.name ?? null, role: context.locals.adminRole ?? 'staff', path, method: context.request.method, status: response.status, fields,
			changes, target: after?.target || before?.target,
		});
	})().catch((error) => console.error('[audit] 寫入失敗', error));
	const cfContext = (context.locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } }).cfContext;
	if (cfContext?.waitUntil) cfContext.waitUntil(log);
	else await log;
	return response;
});
