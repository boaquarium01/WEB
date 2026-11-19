/**
 * 購物須知用的運費摘要：宅配與超商取貨各一組（跟著後台「運費設定」走），讀不到時用預設值。
 */
import { isCvsSubType } from '../ecpay/logistics';
import { listShippingMethods } from './shipping';

export type ShippingSummary = {
	home: { fee: number; free: number | null };
	cvs: { fee: number; free: number | null; names: string[] } | null;
};

export async function getShippingSummary(): Promise<ShippingSummary> {
	const fallback: ShippingSummary = { home: { fee: 99, free: 1200 }, cvs: { fee: 60, free: 799, names: ['7-ELEVEN', '全家'] } };
	try {
		const methods = await listShippingMethods(true);
		const home = methods.find((m) => !isCvsSubType(m.logisticsSubType));
		const cvs = methods.filter((m) => isCvsSubType(m.logisticsSubType));
		return {
			home: home ? { fee: home.fee, free: home.freeShippingThreshold } : fallback.home,
			cvs: cvs.length
				? { fee: Math.min(...cvs.map((m) => m.fee)), free: cvs[0]!.freeShippingThreshold, names: cvs.map((m) => (m.logisticsSubType === 'UNIMARTC2C' ? '7-ELEVEN' : '全家')) }
				: null,
		};
	} catch (error) {
		console.error('[shipping-summary] unavailable', error);
		return fallback;
	}
}

export const money = (value: number | null) => (value === null ? null : value.toLocaleString('zh-TW'));
