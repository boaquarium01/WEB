import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOYALTY, applyTierShipping, computeEarn, maxRedeemable, nextTier, normalizeLoyalty, tierForSpend } from './loyalty-rules.ts';

const s = normalizeLoyalty(DEFAULT_LOYALTY);
const normalDay = new Date('2026-12-15T04:00:00Z');
const memberDay = new Date('2026-12-08T04:00:00Z');

test('基礎回饋：每 100 元 1 點，小數捨去，不含運費', () => {
	const r = computeEarn(s, { tier: 'NORMAL', at: normalDay, lines: [{ productId: 'a', category: 'food', lineSubtotal: 1299 }], goodsDiscount: 0, pointsDiscount: 0 });
	assert.equal(r.points, 12);
});

test('範例：白金＋店慶 3 倍＋飼料 2% → 1000 元得 120 點', () => {
	const custom = normalizeLoyalty({ ...DEFAULT_LOYALTY, categoryRules: { food: { mode: 'custom', rate: 2 } }, memberDay: { ...DEFAULT_LOYALTY.memberDay, enabled: false }, campaigns: [{ id: 'x', name: '店慶', startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z', multiplier: 3, categories: [], enabled: true }] });
	const r = computeEarn(custom, { tier: 'PLATINUM', at: normalDay, lines: [{ productId: 'a', category: 'food', lineSubtotal: 1000 }], goodsDiscount: 0, pointsDiscount: 0 });
	assert.equal(r.points, 100); // 120 超過單筆上限 10%（100 點）
	const loose = normalizeLoyalty({ ...custom, maxEarnPercent: 20 });
	assert.equal(computeEarn(loose, { tier: 'PLATINUM', at: normalDay, lines: [{ productId: 'a', category: 'food', lineSubtotal: 1000 }], goodsDiscount: 0, pointsDiscount: 0 }).points, 120);
});

test('優先順序：商品 > 分類 > 基礎；不回饋為 0', () => {
	const custom = normalizeLoyalty({ ...DEFAULT_LOYALTY, categoryRules: { live: { mode: 'none', rate: 0 } }, productRules: { p1: { mode: 'custom', rate: 5 } } });
	const lines = [{ productId: 'p1', category: 'live', lineSubtotal: 1000 }, { productId: 'p2', category: 'live', lineSubtotal: 1000 }];
	assert.equal(computeEarn(custom, { tier: 'NORMAL', at: normalDay, lines, goodsDiscount: 0, pointsDiscount: 0 }).points, 50);
});

test('每月 8 號會員日 2 倍、店慶 % 加碼；折扣與點數折抵後的實付才算', () => {
	const r = computeEarn(s, { tier: 'SILVER', at: memberDay, lines: [{ productId: 'a', category: null, lineSubtotal: 1100 }], goodsDiscount: 50, pointsDiscount: 50 });
	assert.equal(r.points, 24); // 1000 × 1% × 1.2 × 2
	assert.equal(r.boosts[0]?.name, '會員日');
	const pct = normalizeLoyalty({ ...DEFAULT_LOYALTY, memberDay: { ...DEFAULT_LOYALTY.memberDay, enabled: false }, campaigns: [{ id: 'p', name: '加碼', unit: '%', startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z', multiplier: 3, categories: [], enabled: true }] });
	assert.equal(computeEarn(pct, { tier: 'GOLD', at: normalDay, lines: [{ productId: 'a', category: null, lineSubtotal: 1000 }], goodsDiscount: 0, pointsDiscount: 0 }).points, 45); // 1.5% + 3%
});

test('等級、折抵上限、免運', () => {
	assert.equal(tierForSpend(s, 4999).key, 'NORMAL');
	assert.equal(tierForSpend(s, 16000).key, 'GOLD');
	assert.equal(nextTier(s, 'SILVER', 10000).remaining, 6000);
	assert.equal(maxRedeemable(s, 237, 500), 230);
	assert.equal(maxRedeemable(s, 900, 455), 450);
	assert.equal(applyTierShipping(s, 'PLATINUM', { fee: 150, freeShippingThreshold: 3000 }).fee, 0);
	assert.equal(applyTierShipping(s, 'GOLD', { fee: 150, freeShippingThreshold: 3000 }).freeShippingThreshold, 1000);
	assert.equal(applyTierShipping(normalizeLoyalty({ ...DEFAULT_LOYALTY, enabled: false }), 'PLATINUM', { fee: 150, freeShippingThreshold: null }).fee, 150);
});
