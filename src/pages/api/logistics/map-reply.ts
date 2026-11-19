/**
 * POST /api/logistics/map-reply：綠界電子地圖選好門市後，由顧客瀏覽器送回這裡。
 * 存下門市後轉回結帳頁（跨站 POST 讀不到本站 cookie，所以回結帳的路徑由 GET 那一站讀）。
 */
import type { APIRoute } from 'astro';
import { CVS_RETURN_COOKIE, safeReturnPath, saveCvsStore } from '../../../lib/ecpay/cvs-store-cookie';
import { isCvsSubType } from '../../../lib/ecpay/logistics';

export const POST: APIRoute = async ({ request, url, cookies, redirect }) => {
	const form = await request.formData().catch(() => null);
	const subType = String(form?.get('LogisticsSubType') ?? '');
	const storeId = String(form?.get('CVSStoreID') ?? '').trim();
	const storeName = String(form?.get('CVSStoreName') ?? '').trim();
	if (isCvsSubType(subType) && storeId && storeName) {
		saveCvsStore(cookies, url, { subType, storeId, storeName, address: String(form?.get('CVSAddress') ?? '').trim() });
	}
	return redirect('/api/logistics/map-reply?done=1', 303);
};

/** 回到原本的結帳頁（這時是站內 GET，讀得到 cvs_return cookie） */
export const GET: APIRoute = ({ cookies, redirect }) => {
	const target = safeReturnPath(cookies.get(CVS_RETURN_COOKIE)?.value);
	cookies.delete(CVS_RETURN_COOKIE, { path: '/' });
	const joiner = target.includes('?') ? '&' : '?';
	return redirect(`${target}${joiner}store=picked#shipping`, 303);
};
