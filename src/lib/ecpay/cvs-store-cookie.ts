/**
 * 顧客在綠界電子地圖選好的門市，暫存在 cookie（結帳下單時讀取）。
 */
import { isCvsSubType, type CvsStore } from './logistics';

export const CVS_STORE_COOKIE = 'cvs_store';
export const CVS_RETURN_COOKIE = 'cvs_return';

type CookieJar = {
	get(name: string): { value: string } | undefined;
	set(name: string, value: string, options: Record<string, unknown>): void;
};

const cookieOptions = (url: URL, maxAge: number) => ({ path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge });

export function saveCvsStore(cookies: CookieJar, url: URL, store: CvsStore): void {
	cookies.set(CVS_STORE_COOKIE, encodeURIComponent(JSON.stringify(store)), cookieOptions(url, 60 * 60 * 24 * 30));
}

export function readCvsStore(cookies: CookieJar): CvsStore | null {
	const raw = cookies.get(CVS_STORE_COOKIE)?.value;
	if (!raw) return null;
	try {
		const data = JSON.parse(decodeURIComponent(raw)) as Partial<CvsStore>;
		if (!isCvsSubType(data.subType) || !data.storeId || !data.storeName) return null;
		return { subType: data.subType, storeId: String(data.storeId), storeName: String(data.storeName), address: String(data.address ?? '') };
	} catch {
		return null;
	}
}

/** 只接受站內路徑，避免被拿來轉址到外站 */
export function safeReturnPath(value: string | null | undefined): string {
	const path = String(value ?? '');
	return path.startsWith('/') && !path.startsWith('//') ? path : '/checkout';
}

export function saveReturnPath(cookies: CookieJar, url: URL, path: string): void {
	cookies.set(CVS_RETURN_COOKIE, safeReturnPath(path), cookieOptions(url, 60 * 30));
}
