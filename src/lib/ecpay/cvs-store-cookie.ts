/**
 * 顧客在綠界電子地圖選好的門市，暫存在 cookie（結帳下單時讀取）。
 */
import { CVS_SUB_TYPES, isCvsSubType, type CvsStore, type CvsSubType } from './logistics';

export const CVS_STORE_COOKIE = 'cvs_store';
export const CVS_RETURN_COOKIE = 'cvs_return';

type CookieJar = {
	get(name: string): { value: string } | undefined;
	set(name: string, value: string, options: Record<string, unknown>): void;
};

const cookieOptions = (url: URL, maxAge: number) => ({ path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge });

/** 每種超商各記一間門市（cvs_store_UNIMARTC2C、cvs_store_FAMIC2C）；cvs_store 是最後選的那間 */
const perTypeCookie = (subType: CvsSubType) => `${CVS_STORE_COOKIE}_${subType}`;
const STORE_MAX_AGE = 60 * 60 * 24 * 180;

export function saveCvsStore(cookies: CookieJar, url: URL, store: CvsStore): void {
	const value = encodeURIComponent(JSON.stringify(store));
	cookies.set(CVS_STORE_COOKIE, value, cookieOptions(url, STORE_MAX_AGE));
	cookies.set(perTypeCookie(store.subType), value, cookieOptions(url, STORE_MAX_AGE));
}

function parseStore(raw: string | undefined): CvsStore | null {
	if (!raw) return null;
	try {
		const data = JSON.parse(decodeURIComponent(raw)) as Partial<CvsStore>;
		if (!isCvsSubType(data.subType) || !data.storeId || !data.storeName) return null;
		return { subType: data.subType, storeId: String(data.storeId), storeName: String(data.storeName), address: String(data.address ?? '') };
	} catch {
		return null;
	}
}

/** 最後選的門市（剛從地圖回來時用來自動選回該超商） */
export function readCvsStore(cookies: CookieJar): CvsStore | null {
	return parseStore(cookies.get(CVS_STORE_COOKIE)?.value);
}

export type CvsStoreMap = Partial<Record<CvsSubType, CvsStore>>;

/** 各超商記住的門市；舊版只存一間的 cookie 也會帶入 */
export function readCvsStores(cookies: CookieJar): CvsStoreMap {
	const stores: CvsStoreMap = {};
	for (const subType of CVS_SUB_TYPES) {
		const store = parseStore(cookies.get(perTypeCookie(subType))?.value);
		if (store?.subType === subType) stores[subType] = store;
	}
	const last = readCvsStore(cookies);
	if (last && !stores[last.subType]) stores[last.subType] = last;
	return stores;
}

/** 記住顧客上次選的配送方式（結帳頁預設選它） */
export const SHIP_METHOD_COOKIE = 'ship_method';

/** 只接受站內路徑，避免被拿來轉址到外站 */
export function safeReturnPath(value: string | null | undefined): string {
	const path = String(value ?? '');
	return path.startsWith('/') && !path.startsWith('//') ? path : '/checkout';
}

export function saveReturnPath(cookies: CookieJar, url: URL, path: string): void {
	cookies.set(CVS_RETURN_COOKIE, safeReturnPath(path), cookieOptions(url, 60 * 30));
}
