/**
 * 綠界物流（超商店到店 C2C：7-ELEVEN 交貨便、全家店到店）。
 *
 * 環境變數（未設定 MERCHANT_ID 時自動使用綠界公開測試帳號＋測試主機，不會產生真的物流單）：
 * - ECPAY_LOGISTICS_MERCHANT_ID / ECPAY_LOGISTICS_HASH_KEY / ECPAY_LOGISTICS_HASH_IV
 * - ECPAY_LOGISTICS_ENV      'production' 才連正式主機；其他一律測試主機
 * - ECPAY_SENDER_NAME        寄件人姓名（中文 2–5 字）
 * - ECPAY_SENDER_PHONE       寄件人手機（09 開頭 10 碼）
 */
import { createHash } from 'node:crypto';

export type CvsSubType = 'UNIMARTC2C' | 'FAMIC2C';
export const CVS_SUB_TYPES: CvsSubType[] = ['UNIMARTC2C', 'FAMIC2C'];
export const CVS_LABEL: Record<CvsSubType, string> = { UNIMARTC2C: '7-ELEVEN', FAMIC2C: '全家' };

export type CvsStore = { subType: CvsSubType; storeId: string; storeName: string; address: string };

/** 存在 orders.logistics 的物流資料 */
export type OrderLogistics = {
	subType: CvsSubType;
	merchantTradeNo: string;
	logisticsId: string;
	/** 寄件代碼（到超商機台 ibon／FamiPort 輸入列印） */
	paymentNo: string;
	validationNo?: string;
	statusCode?: string;
	statusMessage?: string;
	statusAt?: string;
	createdAt: string;
};

const TEST = { merchantId: '2000933', hashKey: 'XBERn1YOvpM9nfZc', hashIV: 'h1ONHk4P4yqbl5LK' };

function readEnv(name: string): string {
	const fromProcess = typeof process !== 'undefined' ? process.env?.[name] : undefined;
	const fromMeta = (import.meta.env as Record<string, string | undefined> | undefined)?.[name];
	return String(fromProcess ?? fromMeta ?? '').trim();
}

export function logisticsConfig() {
	const merchantId = readEnv('ECPAY_LOGISTICS_MERCHANT_ID');
	const useTestAccount = !merchantId;
	const production = !useTestAccount && readEnv('ECPAY_LOGISTICS_ENV') === 'production';
	return {
		merchantId: merchantId || TEST.merchantId,
		hashKey: useTestAccount ? TEST.hashKey : readEnv('ECPAY_LOGISTICS_HASH_KEY'),
		hashIV: useTestAccount ? TEST.hashIV : readEnv('ECPAY_LOGISTICS_HASH_IV'),
		host: production ? 'https://logistics.ecpay.com.tw' : 'https://logistics-stage.ecpay.com.tw',
		isTest: !production,
		senderName: readEnv('ECPAY_SENDER_NAME') || '水博館',
		senderPhone: readEnv('ECPAY_SENDER_PHONE') || '0912345678',
	};
}

export const isCvsSubType = (value: unknown): value is CvsSubType => CVS_SUB_TYPES.includes(value as CvsSubType);

/** 綠界 CheckMacValue（物流用 MD5）：參數排序 → 前後加 HashKey/HashIV → .NET 風格 URL encode → 小寫 → MD5 大寫 */
export function checkMacValue(params: Record<string, string>, cfg = logisticsConfig()): string {
	const body = Object.keys(params)
		.filter((key) => key !== 'CheckMacValue')
		.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
		.map((key) => `${key}=${params[key]}`)
		.join('&');
	const encoded = encodeURIComponent(`HashKey=${cfg.hashKey}&${body}&HashIV=${cfg.hashIV}`)
		.replace(/%20/g, '+')
		.replace(/~/g, '%7e')
		.replace(/'/g, '%27')
		.toLowerCase();
	return createHash('md5').update(encoded).digest('hex').toUpperCase();
}

export function verifyCheckMac(params: Record<string, string>): boolean {
	const given = String(params.CheckMacValue ?? '').toUpperCase();
	return Boolean(given) && given === checkMacValue(params);
}

/** 電子地圖：回傳要自動送出到綠界的表單欄位 */
export function mapForm(subType: CvsSubType, replyUrl: string, extra = '') {
	const cfg = logisticsConfig();
	const fields: Record<string, string> = {
		MerchantID: cfg.merchantId,
		LogisticsType: 'CVS',
		LogisticsSubType: subType,
		IsCollection: 'N',
		ServerReplyURL: replyUrl,
		ExtraData: extra,
		Device: '0',
	};
	return { action: `${cfg.host}/Express/map`, fields };
}

const taipeiNow = () => {
	const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
	return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}:${p.second}`;
};

/** 綠界限制：收件人姓名中文 2–5 字或英文 4–10 字，不可含符號 */
export function validReceiverName(name: string): boolean {
	const n = name.trim();
	return /^[一-鿿]{2,5}$/.test(n) || /^[A-Za-z]{4,10}$/.test(n);
}
export const validCellPhone = (phone: string) => /^09\d{8}$/.test(phone.replace(/\D/g, ''));

/** 建立 C2C 物流訂單，回傳寄件代碼 */
export async function createCvsShipment(input: {
	orderNumber: string;
	subType: CvsSubType;
	storeId: string;
	receiverName: string;
	receiverPhone: string;
	goodsAmount: number;
	goodsName: string;
	replyUrl: string;
}): Promise<OrderLogistics> {
	const cfg = logisticsConfig();
	if (!cfg.hashKey || !cfg.hashIV) throw new Error('綠界物流金鑰尚未設定');
	if (!validReceiverName(input.receiverName)) throw new Error('收件人姓名需為中文 2–5 字（或英文 4–10 字），請先修改訂單收件資料');
	if (!validCellPhone(input.receiverPhone)) throw new Error('收件人手機需為 09 開頭 10 碼');
	// 綠界交易編號只能英數、最多 20 碼，且每次建立都要不同
	const merchantTradeNo = `${input.orderNumber.replace(/[^A-Za-z0-9]/g, '')}${Date.now().toString(36).slice(-6).toUpperCase()}`.slice(0, 20);
	const params: Record<string, string> = {
		MerchantID: cfg.merchantId,
		MerchantTradeNo: merchantTradeNo,
		MerchantTradeDate: taipeiNow(),
		LogisticsType: 'CVS',
		LogisticsSubType: input.subType,
		GoodsAmount: String(Math.min(20000, Math.max(1, Math.round(input.goodsAmount)))),
		IsCollection: 'N',
		GoodsName: input.goodsName.replace(/[^一-鿿A-Za-z0-9 ]/g, '').slice(0, 25) || '水族用品',
		SenderName: cfg.senderName,
		SenderCellPhone: cfg.senderPhone.replace(/\D/g, ''),
		ReceiverName: input.receiverName.trim(),
		ReceiverCellPhone: input.receiverPhone.replace(/\D/g, ''),
		ReceiverStoreID: input.storeId,
		ServerReplyURL: input.replyUrl,
	};
	params.CheckMacValue = checkMacValue(params, cfg);
	const response = await fetch(`${cfg.host}/Express/Create`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(params).toString(),
		signal: AbortSignal.timeout(15000),
	});
	const text = (await response.text()).trim();
	// 成功格式：1|MerchantID=...&AllPayLogisticsID=...&CVSPaymentNo=...
	const bar = text.indexOf('|');
	if (!response.ok || bar < 0 || text.slice(0, bar) !== '1') {
		throw new Error(`綠界建立物流單失敗：${bar >= 0 ? text.slice(bar + 1) : text || response.status}`);
	}
	const data = Object.fromEntries(new URLSearchParams(text.slice(bar + 1)));
	return {
		subType: input.subType,
		merchantTradeNo,
		logisticsId: data.AllPayLogisticsID ?? '',
		paymentNo: data.CVSPaymentNo ?? '',
		validationNo: data.CVSValidationNo || undefined,
		statusCode: data.RtnCode,
		statusMessage: data.RtnMsg,
		statusAt: new Date().toISOString(),
		createdAt: new Date().toISOString(),
	};
}

/** 物流狀態碼：到店、已取貨、退回（只列需要通知顧客的） */
export const ARRIVED_CODES = new Set(['2073', '3018']);
export const PICKED_UP_CODES = new Set(['2067', '3022']);
export const RETURNED_CODES = new Set(['2074', '3020', '3025']);

