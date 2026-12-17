/**
 * 會員點數回饋：設定格式與純計算（不碰資料庫，方便測試）。
 *
 * 點數＝實付商品金額 × 回饋率 × 等級倍數 × 店慶倍數，小數捨去；單筆最多實付金額的 maxEarnPercent%。
 * 回饋率優先順序：商品 > 分類 > 基礎。運費不算回饋，也不能用點數折運費。
 */

export type TierKey = 'NORMAL' | 'SILVER' | 'GOLD' | 'PLATINUM';
export const TIER_ORDER: TierKey[] = ['NORMAL', 'SILVER', 'GOLD', 'PLATINUM'];

export type Tier = {
	key: TierKey;
	name: string;
	/** 近 12 個月官網累計消費門檻 */
	threshold: number;
	multiplier: number;
	birthdayPoints: number;
	/** none 不免運、threshold 滿額免運、always 一律免運 */
	freeShipping: 'none' | 'threshold' | 'always';
	freeShippingThreshold: number;
};

export type RewardRule = { mode: 'default' | 'custom' | 'none'; rate: number; name?: string };

export type Campaign = {
	id: string;
	name: string;
	/** ISO 時間 */
	startsAt: string;
	endsAt: string;
	/** x＝點數乘以倍數；%＝依實付金額額外加碼 N%（不再乘等級） */
	unit: 'x' | '%';
	/** unit 為 x 時是倍數，為 % 時是加碼百分比 */
	multiplier: number;
	/** 空陣列＝全館；否則只適用這些分類 */
	categories: string[];
	enabled: boolean;
};

export type LoyaltySettings = {
	enabled: boolean;
	/** 基礎回饋率（%）：每 100 元送 1 點＝1 */
	baseRate: number;
	/** 1 點折幾元 */
	pointValue: number;
	/** 折抵單位（點） */
	redeemUnit: number;
	/** 單筆最多可折商品金額的幾 %（100＝不限） */
	maxRedeemPercent: number;
	expiryMonths: number;
	/** 單筆回饋上限：實付商品金額的幾 % */
	maxEarnPercent: number;
	/** 訂單完成後幾天才入帳（退貨期） */
	awardDelayDays: number;
	tiers: Tier[];
	categoryRules: Record<string, RewardRule>;
	productRules: Record<string, RewardRule>;
	campaigns: Campaign[];
	memberDay: { enabled: boolean; day: number; multiplier: number; name: string };
};

export const DEFAULT_LOYALTY: LoyaltySettings = {
	enabled: true,
	baseRate: 1,
	pointValue: 1,
	redeemUnit: 10,
	maxRedeemPercent: 100,
	expiryMonths: 12,
	maxEarnPercent: 10,
	awardDelayDays: 7,
	tiers: [
		{ key: 'NORMAL', name: '一般會員', threshold: 0, multiplier: 1, birthdayPoints: 0, freeShipping: 'none', freeShippingThreshold: 0 },
		{ key: 'SILVER', name: '銀鑽會員', threshold: 5000, multiplier: 1.2, birthdayPoints: 100, freeShipping: 'none', freeShippingThreshold: 0 },
		{ key: 'GOLD', name: '金鑽會員', threshold: 16000, multiplier: 1.5, birthdayPoints: 100, freeShipping: 'threshold', freeShippingThreshold: 1000 },
		{ key: 'PLATINUM', name: '白金會員', threshold: 36000, multiplier: 2, birthdayPoints: 100, freeShipping: 'always', freeShippingThreshold: 0 },
	],
	categoryRules: {},
	productRules: {},
	campaigns: [],
	memberDay: { enabled: true, day: 8, multiplier: 2, name: '會員日' },
};

const num = (value: unknown, fallback: number, min: number, max: number) => {
	const n = Number(value);
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const int = (value: unknown, fallback: number, min: number, max: number) => Math.round(num(value, fallback, min, max));

function normalizeRule(raw: unknown): RewardRule | null {
	if (!raw || typeof raw !== 'object') return null;
	const r = raw as Partial<RewardRule>;
	const mode = r.mode === 'custom' || r.mode === 'none' ? r.mode : 'default';
	if (mode === 'default') return null;
	return { mode, rate: num(r.rate, 1, 0, 100), ...(r.name ? { name: String(r.name).slice(0, 80) } : {}) };
}

function normalizeRules(raw: unknown): Record<string, RewardRule> {
	const out: Record<string, RewardRule> = {};
	if (!raw || typeof raw !== 'object') return out;
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		const rule = normalizeRule(value);
		if (key && rule) out[key.slice(0, 80)] = rule;
	}
	return out;
}

/** 從資料庫讀到的值（可能缺欄位或舊格式）整理成完整設定 */
export function normalizeLoyalty(raw: unknown): LoyaltySettings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<LoyaltySettings>;
	const d = DEFAULT_LOYALTY;
	const tiers = TIER_ORDER.map((key, index) => {
		const base = d.tiers[index]!;
		const t = (Array.isArray(r.tiers) ? r.tiers.find((tier) => tier?.key === key) : null) ?? base;
		return {
			key,
			name: String(t.name ?? base.name).trim().slice(0, 20) || base.name,
			threshold: key === 'NORMAL' ? 0 : int(t.threshold, base.threshold, 1, 10_000_000),
			multiplier: num(t.multiplier, base.multiplier, 0, 10),
			birthdayPoints: int(t.birthdayPoints, base.birthdayPoints, 0, 100_000),
			freeShipping: (['none', 'threshold', 'always'] as const).find((v) => v === t.freeShipping) ?? base.freeShipping,
			freeShippingThreshold: int(t.freeShippingThreshold, base.freeShippingThreshold, 0, 10_000_000),
		};
	});
	const campaigns = (Array.isArray(r.campaigns) ? r.campaigns : [])
		.filter((c) => c && typeof c === 'object' && !Number.isNaN(Date.parse(String(c.startsAt))) && !Number.isNaN(Date.parse(String(c.endsAt))))
		.map((c) => ({
			id: String(c.id || crypto.randomUUID()).slice(0, 40),
			name: String(c.name ?? '').trim().slice(0, 40) || '店慶回饋',
			startsAt: new Date(c.startsAt).toISOString(),
			endsAt: new Date(c.endsAt).toISOString(),
			unit: c.unit === '%' ? ('%' as const) : ('x' as const),
			multiplier: c.unit === '%' ? num(c.multiplier, 1, 0, 100) : num(c.multiplier, 2, 1, 20),
			categories: Array.isArray(c.categories) ? c.categories.map(String).filter(Boolean).slice(0, 100) : [],
			enabled: c.enabled !== false,
		}))
		.slice(0, 50);
	const md = (r.memberDay ?? {}) as Partial<LoyaltySettings['memberDay']>;
	return {
		enabled: r.enabled === undefined ? d.enabled : r.enabled === true,
		baseRate: num(r.baseRate, d.baseRate, 0, 100),
		pointValue: num(r.pointValue, d.pointValue, 0.01, 100),
		redeemUnit: int(r.redeemUnit, d.redeemUnit, 1, 10_000),
		maxRedeemPercent: int(r.maxRedeemPercent, d.maxRedeemPercent, 1, 100),
		expiryMonths: int(r.expiryMonths, d.expiryMonths, 1, 120),
		maxEarnPercent: num(r.maxEarnPercent, d.maxEarnPercent, 0, 100),
		awardDelayDays: int(r.awardDelayDays, d.awardDelayDays, 0, 90),
		tiers,
		categoryRules: normalizeRules(r.categoryRules),
		productRules: normalizeRules(r.productRules),
		campaigns,
		memberDay: {
			enabled: md.enabled === undefined ? d.memberDay.enabled : md.enabled === true,
			day: int(md.day, d.memberDay.day, 1, 28),
			multiplier: num(md.multiplier, d.memberDay.multiplier, 1, 20),
			name: String(md.name ?? d.memberDay.name).trim().slice(0, 20) || d.memberDay.name,
		},
	};
}

export const isTierKey = (value: unknown): value is TierKey => TIER_ORDER.includes(value as TierKey);
export const tierRank = (key: string) => Math.max(0, TIER_ORDER.indexOf(key as TierKey));
export const getTier = (settings: LoyaltySettings, key: string): Tier => settings.tiers[tierRank(key)] ?? settings.tiers[0]!;

/** 依近 12 個月消費算出應有的等級 */
export function tierForSpend(settings: LoyaltySettings, spend: number): Tier {
	let best = settings.tiers[0]!;
	for (const tier of settings.tiers) if (spend >= tier.threshold && tierRank(tier.key) >= tierRank(best.key)) best = tier;
	return best;
}

/** 下一個等級與還差多少（已是最高級時 next 為 null） */
export function nextTier(settings: LoyaltySettings, currentKey: string, spend: number): { next: Tier | null; remaining: number; progress: number } {
	const next = settings.tiers[tierRank(currentKey) + 1] ?? null;
	if (!next) return { next: null, remaining: 0, progress: 1 };
	const current = getTier(settings, currentKey);
	const span = Math.max(1, next.threshold - current.threshold);
	return { next, remaining: Math.max(0, next.threshold - spend), progress: Math.min(1, Math.max(0, (spend - current.threshold) / span)) };
}

/** 台灣時間的日期（月份 1–12） */
export function taipeiDateParts(at: Date): { year: number; month: number; day: number } {
	const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(at);
	const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
	return { year: get('year'), month: get('month'), day: get('day') };
}

export type ActiveBoost = { name: string; unit: 'x' | '%'; multiplier: number; categories: string[] };

export const boostLabel = (b: Pick<ActiveBoost, 'unit' | 'multiplier'>) => (b.unit === '%' ? `加碼 ${b.multiplier}%` : `${b.multiplier} 倍`);

/** 等級的回饋率（%）＝基礎回饋率 × 等級倍數；後台與前台都以 % 顯示 */
export const tierRatePercent = (settings: LoyaltySettings, tier: Tier) => Math.round(settings.baseRate * tier.multiplier * 100) / 100;

/** 現在進行中的加倍活動（會員日＋店慶） */
export function activeBoosts(settings: LoyaltySettings, at: Date): ActiveBoost[] {
	const boosts: ActiveBoost[] = [];
	if (settings.memberDay.enabled && taipeiDateParts(at).day === settings.memberDay.day) {
		boosts.push({ name: settings.memberDay.name, unit: 'x', multiplier: settings.memberDay.multiplier, categories: [] });
	}
	const t = at.getTime();
	for (const c of settings.campaigns) {
		if (c.enabled && Date.parse(c.startsAt) <= t && t < Date.parse(c.endsAt)) boosts.push({ name: c.name, unit: c.unit, multiplier: c.multiplier, categories: c.categories });
	}
	return boosts;
}

/** 某分類在這個時間點的店慶倍數：多個活動同時進行時取最高，不相乘 */
export function boostFor(boosts: ActiveBoost[], category: string | null, unit: 'x' | '%' = 'x'): ActiveBoost | null {
	let best: ActiveBoost | null = null;
	for (const b of boosts) {
		if (b.unit !== unit) continue;
		if (b.categories.length && !(category && b.categories.includes(category))) continue;
		if (!best || b.multiplier > best.multiplier) best = b;
	}
	return best;
}

/** 商品 > 分類 > 基礎 */
export function rateFor(settings: LoyaltySettings, productId: string, category: string | null): number {
	const rule = settings.productRules[productId] ?? (category ? settings.categoryRules[category] : undefined);
	if (!rule) return settings.baseRate;
	return rule.mode === 'none' ? 0 : rule.rate;
}

export type EarnLine = { productId: string; category: string | null; lineSubtotal: number };

/**
 * 預計回饋點數。
 * goodsDiscount：折扣碼折掉的商品金額（免運碼不算）；pointsDiscount：點數折掉的金額。
 * 實付商品金額依各商品金額比例分攤，再各自套回饋率與店慶倍數。
 */
export function computeEarn(
	settings: LoyaltySettings,
	input: { tier: string; at: Date; lines: EarnLine[]; goodsDiscount: number; pointsDiscount: number },
): { points: number; paidGoods: number; boosts: ActiveBoost[]; capped: boolean } {
	const gross = input.lines.reduce((sum, line) => sum + line.lineSubtotal, 0);
	const paidGoods = Math.max(0, gross - input.goodsDiscount - input.pointsDiscount);
	if (!settings.enabled || gross <= 0 || paidGoods <= 0) return { points: 0, paidGoods, boosts: [], capped: false };
	const ratio = paidGoods / gross;
	const tierMultiplier = getTier(settings, input.tier).multiplier;
	const boosts = activeBoosts(settings, input.at);
	let raw = 0;
	const used = new Set<ActiveBoost>();
	for (const line of input.lines) {
		const paid = line.lineSubtotal * ratio;
		const times = boostFor(boosts, line.category, 'x');
		const bonus = boostFor(boosts, line.category, '%');
		if (times) used.add(times);
		if (bonus) used.add(bonus);
		// 倍數：乘在等級回饋上；% 加碼：依實付金額另外加
		raw += ((paid * rateFor(settings, line.productId, line.category)) / 100) * tierMultiplier * (times?.multiplier ?? 1);
		if (bonus) raw += (paid * bonus.multiplier) / 100;
	}
	// 浮點誤差：1000×2%×2×3 要剛好是 120
	const uncapped = Math.floor(raw + 1e-9);
	const cap = Math.floor((paidGoods * settings.maxEarnPercent) / 100 + 1e-9);
	return { points: Math.min(uncapped, cap), paidGoods, boosts: [...used], capped: uncapped > cap };
}

/** 這筆訂單最多可折抵幾點（以折抵單位為單位，不超過餘額與商品金額） */
export function maxRedeemable(settings: LoyaltySettings, balance: number, goodsAfterDiscount: number): number {
	if (!settings.enabled || balance <= 0 || goodsAfterDiscount <= 0) return 0;
	const byAmount = Math.floor(((goodsAfterDiscount * settings.maxRedeemPercent) / 100) / settings.pointValue + 1e-9);
	const points = Math.min(balance, byAmount);
	return Math.floor(points / settings.redeemUnit) * settings.redeemUnit;
}

export const pointsToDollars = (settings: LoyaltySettings, points: number) => Math.floor(points * settings.pointValue + 1e-9);

/** 等級免運：白金一律免運、金鑽滿額免運（取較低的門檻） */
export function applyTierShipping<T extends { fee: number; freeShippingThreshold: number | null }>(settings: LoyaltySettings, tierKey: string, method: T): T {
	if (!settings.enabled) return method;
	const tier = getTier(settings, tierKey);
	if (tier.freeShipping === 'always') return { ...method, fee: 0 };
	if (tier.freeShipping === 'threshold') {
		const threshold = method.freeShippingThreshold === null ? tier.freeShippingThreshold : Math.min(method.freeShippingThreshold, tier.freeShippingThreshold);
		return { ...method, freeShippingThreshold: threshold };
	}
	return method;
}

/** 給顧客看的權益說明 */
export function tierPerks(tier: Tier, baseRate?: number): string[] {
	const perks: string[] = [];
	if (baseRate !== undefined) perks.push(`點數回饋 ${Math.round(baseRate * tier.multiplier * 100) / 100}%`);
	if (tier.birthdayPoints > 0) perks.push(`生日禮 ${tier.birthdayPoints} 點`);
	if (tier.freeShipping === 'always') perks.push('全站免運');
	else if (tier.freeShipping === 'threshold') perks.push(`滿 $${tier.freeShippingThreshold.toLocaleString('zh-TW')} 免運`);
	return perks;
}

export function addMonths(date: Date, months: number): Date {
	const next = new Date(date);
	next.setMonth(next.getMonth() + months);
	return next;
}
