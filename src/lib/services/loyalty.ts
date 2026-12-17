/**
 * 會員點數回饋與等級（資料庫部分）。規則與計算見 loyalty-rules.ts。
 *
 * - 設定存在 store_settings 的 loyalty；enabled 為總開關，關閉時前台不顯示、結帳不折抵也不累積。
 * - 點數明細在 points_ledger：入帳列的 remaining 是剩餘可用點數，折抵時從最早到期的開始扣（FIFO）。
 * - 訂單成立時先算好「預計回饋」存在 orders.points_to_earn，訂單完成滿 awardDelayDays 天後由每日排程入帳。
 * - 取消訂單：折抵的點數原路退回，預計回饋作廢。
 */
import { and, asc, desc, eq, gt, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import { customers, orders, pointsLedger, storeSettings, user } from '../db/schema';
import {
	addMonths,
	getTier,
	isTierKey,
	nextTier,
	normalizeLoyalty,
	taipeiDateParts,
	tierForSpend,
	tierRank,
	type LoyaltySettings,
	type Tier,
} from './loyalty-rules';

const KEY = 'loyalty';
type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Executor = Db | Tx;

let cache: { at: number; value: LoyaltySettings } | null = null;

export async function getLoyaltySettings(fresh = false): Promise<LoyaltySettings> {
	if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.value;
	try {
		const [row] = await getDb().select({ value: storeSettings.value }).from(storeSettings).where(eq(storeSettings.key, KEY)).limit(1);
		const value = normalizeLoyalty(row?.value);
		cache = { at: Date.now(), value };
		return value;
	} catch (error) {
		console.error('[loyalty] settings unavailable', error);
		// 讀不到設定時當作關閉，避免結帳算錯
		return { ...normalizeLoyalty(null), enabled: false };
	}
}

export async function saveLoyaltySettings(input: unknown, updatedBy: string): Promise<LoyaltySettings> {
	const value = normalizeLoyalty(input);
	for (let i = 1; i < value.tiers.length; i += 1) {
		if (value.tiers[i]!.threshold <= value.tiers[i - 1]!.threshold) throw new Error(`「${value.tiers[i]!.name}」的門檻要高於「${value.tiers[i - 1]!.name}」`);
	}
	for (const c of value.campaigns) if (Date.parse(c.endsAt) <= Date.parse(c.startsAt)) throw new Error(`店慶「${c.name}」的結束時間要晚於開始時間`);
	await getDb().insert(storeSettings).values({ key: KEY, value, updatedBy, updatedAt: new Date() })
		.onConflictDoUpdate({ target: storeSettings.key, set: { value, updatedBy, updatedAt: new Date() } });
	cache = { at: Date.now(), value };
	return value;
}

// ── 餘額與消費 ──

const usableCredit = (userId: string, now: Date) => and(
	eq(pointsLedger.userId, userId),
	gt(pointsLedger.remaining, 0),
	or(isNull(pointsLedger.expiresAt), gt(pointsLedger.expiresAt, now)),
);

export async function getPointsBalance(userId: string, executor: Executor = getDb(), now = new Date()): Promise<number> {
	const [row] = await executor.select({ total: sql<number>`coalesce(sum(${pointsLedger.remaining}), 0)::int` }).from(pointsLedger).where(usableCredit(userId, now));
	return row?.total ?? 0;
}

/** 近 12 個月「已完成」訂單的實付金額（不含運費） */
export async function getRecentSpend(userId: string, executor: Executor = getDb(), now = new Date()): Promise<number> {
	const since = addMonths(now, -12);
	const [row] = await executor.select({ total: sql<number>`coalesce(sum(${orders.total} - ${orders.shippingFee}), 0)::int` })
		.from(orders)
		.where(and(eq(orders.userId, userId), eq(orders.status, 'COMPLETED'), sql`coalesce(${orders.completedAt}, ${orders.updatedAt}) >= ${since.toISOString()}::timestamptz`));
	return Math.max(0, row?.total ?? 0);
}

export async function getMemberTierKey(userId: string, executor: Executor = getDb()): Promise<string> {
	const [row] = await executor.select({ tier: customers.memberTier }).from(customers).where(eq(customers.userId, userId)).limit(1);
	return row?.tier ?? 'NORMAL';
}

// ── 入帳與扣點 ──

export async function creditPoints(executor: Executor, input: { userId: string; points: number; kind: string; note?: string | null; orderId?: string | null; createdBy?: string | null; settings: LoyaltySettings; now?: Date }) {
	if (input.points <= 0) return;
	const now = input.now ?? new Date();
	await executor.insert(pointsLedger).values({
		userId: input.userId,
		delta: input.points,
		kind: input.kind,
		remaining: input.points,
		expiresAt: addMonths(now, input.settings.expiryMonths),
		orderId: input.orderId ?? null,
		note: input.note ?? null,
		createdBy: input.createdBy ?? null,
		createdAt: now,
	});
}

/** 從最早到期的點數開始扣；回傳實際扣了哪些（取消時原路退回） */
async function consumePoints(tx: Tx, userId: string, points: number, now: Date): Promise<Array<{ id: string; amount: number }>> {
	const credits = await tx.select({ id: pointsLedger.id, remaining: pointsLedger.remaining })
		.from(pointsLedger)
		.where(usableCredit(userId, now))
		.orderBy(sql`${pointsLedger.expiresAt} asc nulls last`, asc(pointsLedger.createdAt))
		.for('update');
	const available = credits.reduce((sum, c) => sum + c.remaining, 0);
	if (available < points) throw new Error(`點數不足（目前可用 ${available} 點）`);
	const used: Array<{ id: string; amount: number }> = [];
	let left = points;
	for (const credit of credits) {
		if (left <= 0) break;
		const take = Math.min(credit.remaining, left);
		await tx.update(pointsLedger).set({ remaining: credit.remaining - take }).where(eq(pointsLedger.id, credit.id));
		used.push({ id: credit.id, amount: take });
		left -= take;
	}
	return used;
}

/** 結帳折抵（在下單交易內呼叫） */
export async function redeemForOrder(tx: Tx, input: { userId: string; orderId: string; orderNumber: string; points: number }) {
	if (input.points <= 0) return;
	const used = await consumePoints(tx, input.userId, input.points, new Date());
	await tx.insert(pointsLedger).values({ userId: input.userId, delta: -input.points, kind: 'REDEEM', orderId: input.orderId, note: `訂單 ${input.orderNumber} 折抵`, meta: { used } });
}

/** 取消訂單：退回折抵的點數、作廢預計回饋（在取消交易內呼叫；重複呼叫不會重複退） */
export async function refundOrderPoints(tx: Tx, order: { id: string; userId: string; orderNumber: string; pointsRedeemed: number; pointsStatus: string }) {
	if (order.pointsStatus === 'PENDING') await tx.update(orders).set({ pointsStatus: 'VOID' }).where(eq(orders.id, order.id));
	if (order.pointsRedeemed <= 0) return;
	const rows = await tx.select({ kind: pointsLedger.kind, meta: pointsLedger.meta }).from(pointsLedger).where(eq(pointsLedger.orderId, order.id));
	if (rows.some((row) => row.kind === 'REFUND')) return;
	const redeem = rows.find((row) => row.kind === 'REDEEM');
	const used = ((redeem?.meta as { used?: Array<{ id: string; amount: number }> } | null)?.used ?? []);
	for (const part of used) {
		await tx.update(pointsLedger).set({ remaining: sql`${pointsLedger.remaining} + ${part.amount}` }).where(eq(pointsLedger.id, part.id));
	}
	await tx.insert(pointsLedger).values({ userId: order.userId, delta: order.pointsRedeemed, kind: 'REFUND', remaining: 0, orderId: order.id, note: `訂單 ${order.orderNumber} 取消，退回折抵點數` });
}

/** 管理員發送或扣除點數 */
export async function adminAdjustPoints(input: { userId: string; delta: number; note: string; adminEmail: string }) {
	const delta = Math.trunc(input.delta);
	if (!delta) throw new Error('請輸入要增加或扣除的點數');
	if (Math.abs(delta) > 1_000_000) throw new Error('點數太大');
	const note = input.note.trim().slice(0, 80) || (delta > 0 ? '管理員發送' : '管理員扣除');
	const settings = await getLoyaltySettings(true);
	await getDb().transaction(async (tx) => {
		if (delta > 0) {
			await creditPoints(tx, { userId: input.userId, points: delta, kind: 'ADMIN', note, createdBy: input.adminEmail, settings });
		} else {
			const used = await consumePoints(tx, input.userId, -delta, new Date());
			await tx.insert(pointsLedger).values({ userId: input.userId, delta, kind: 'ADMIN', note, createdBy: input.adminEmail, meta: { used } });
		}
	});
}

export async function adminSetTier(userId: string, tier: string) {
	if (!isTierKey(tier)) throw new Error('等級不正確');
	await getDb().update(customers).set({ memberTier: tier, tierReviewAt: tier === 'NORMAL' ? null : addMonths(new Date(), 12), updatedAt: new Date() }).where(eq(customers.userId, userId));
}

// ── 等級 ──

/** 訂單完成後呼叫：近 12 個月消費達到更高等級就立刻升級（只升不降） */
export async function upgradeTierIfEligible(userId: string, now = new Date()): Promise<Tier | null> {
	const settings = await getLoyaltySettings();
	if (!settings.enabled) return null;
	const db = getDb();
	const [current, spend] = await Promise.all([getMemberTierKey(userId, db), getRecentSpend(userId, db, now)]);
	const target = tierForSpend(settings, spend);
	if (tierRank(target.key) <= tierRank(current)) return null;
	await db.update(customers).set({ memberTier: target.key, tierReviewAt: addMonths(now, 12), updatedAt: now }).where(eq(customers.userId, userId));
	return target;
}

// ── 每日排程 ──

export async function runLoyaltyDaily(now = new Date()): Promise<Record<string, number>> {
	const settings = await getLoyaltySettings(true);
	const result = { awarded: 0, expired: 0, birthday: 0, downgraded: 0 };
	if (!settings.enabled) return result;
	const db = getDb();

	// 1) 訂單完成滿 N 天：預計回饋入帳
	const due = new Date(now.getTime() - settings.awardDelayDays * 86_400_000);
	const pending = await db.select({ id: orders.id, userId: orders.userId, orderNumber: orders.orderNumber, points: orders.pointsToEarn })
		.from(orders)
		.where(and(eq(orders.status, 'COMPLETED'), eq(orders.pointsStatus, 'PENDING'), lte(orders.completedAt, due)))
		.limit(200);
	for (const order of pending) {
		await db.transaction(async (tx) => {
			const [locked] = await tx.select({ status: orders.pointsStatus }).from(orders).where(eq(orders.id, order.id)).for('update');
			if (locked?.status !== 'PENDING') return;
			await creditPoints(tx, { userId: order.userId, points: order.points, kind: 'EARN', orderId: order.id, note: `訂單 ${order.orderNumber} 回饋`, settings, now });
			await tx.update(orders).set({ pointsStatus: 'AWARDED' }).where(eq(orders.id, order.id));
		});
		result.awarded += 1;
	}

	// 2) 到期點數歸零
	const expiring = await db.select({ id: pointsLedger.id, userId: pointsLedger.userId, remaining: pointsLedger.remaining })
		.from(pointsLedger)
		.where(and(gt(pointsLedger.remaining, 0), lte(pointsLedger.expiresAt, now)))
		.limit(500);
	for (const credit of expiring) {
		await db.transaction(async (tx) => {
			const [row] = await tx.update(pointsLedger).set({ remaining: 0 }).where(and(eq(pointsLedger.id, credit.id), gt(pointsLedger.remaining, 0))).returning({ id: pointsLedger.id });
			if (row) await tx.insert(pointsLedger).values({ userId: credit.userId, delta: -credit.remaining, kind: 'EXPIRE', note: '點數到期', createdAt: now });
		});
		result.expired += 1;
	}

	// 3) 生日當月 1 號起發生日點數（每年一次）
	const { year, month } = taipeiDateParts(now);
	const birthdayNote = `${year} 年生日禮`;
	const members = await db.select({ userId: customers.userId, tier: customers.memberTier })
		.from(customers)
		.where(and(sql`${customers.birthday} is not null`, sql`extract(month from ${customers.birthday}) = ${month}`, sql`${customers.memberTier} <> 'NORMAL'`));
	if (members.length) {
		const given = await db.select({ userId: pointsLedger.userId }).from(pointsLedger)
			.where(and(eq(pointsLedger.kind, 'BIRTHDAY'), eq(pointsLedger.note, birthdayNote), inArray(pointsLedger.userId, members.map((m) => m.userId))));
		const done = new Set(given.map((g) => g.userId));
		for (const member of members) {
			const points = getTier(settings, member.tier).birthdayPoints;
			if (points <= 0 || done.has(member.userId)) continue;
			await creditPoints(db, { userId: member.userId, points, kind: 'BIRTHDAY', note: birthdayNote, settings, now });
			result.birthday += 1;
		}
	}

	// 4) 每年檢查：沒達門檻降一級
	const reviews = await db.select({ userId: customers.userId, tier: customers.memberTier })
		.from(customers)
		.where(and(sql`${customers.memberTier} <> 'NORMAL'`, lte(customers.tierReviewAt, now)))
		.limit(500);
	for (const member of reviews) {
		const spend = await getRecentSpend(member.userId, db, now);
		const current = getTier(settings, member.tier);
		const keep = spend >= current.threshold;
		const tier = keep ? current.key : settings.tiers[Math.max(0, tierRank(current.key) - 1)]!.key;
		await db.update(customers).set({ memberTier: tier, tierReviewAt: tier === 'NORMAL' ? null : addMonths(now, 12), updatedAt: now }).where(eq(customers.userId, member.userId));
		if (!keep) result.downgraded += 1;
	}
	return result;
}

// ── 會員頁 ──

export type LedgerEntry = { id: string; delta: number; kind: string; note: string | null; createdAt: Date; expiresAt: Date | null };

export const LEDGER_LABEL: Record<string, string> = {
	EARN: '消費回饋',
	REDEEM: '折抵',
	REFUND: '退回',
	BIRTHDAY: '生日禮',
	ADMIN: '店家調整',
	EXPIRE: '到期',
};

export async function getMemberPoints(userId: string, now = new Date()) {
	const settings = await getLoyaltySettings();
	const db = getDb();
	const soon = new Date(now.getTime() + 30 * 86_400_000);
	const [tierKey, spend, balance, expiringRow, pendingRow, ledger, reviewRow] = await Promise.all([
		getMemberTierKey(userId, db),
		getRecentSpend(userId, db, now),
		getPointsBalance(userId, db, now),
		db.select({ total: sql<number>`coalesce(sum(${pointsLedger.remaining}), 0)::int`, first: sql<Date | null>`min(${pointsLedger.expiresAt})` })
			.from(pointsLedger).where(and(usableCredit(userId, now), lte(pointsLedger.expiresAt, soon))),
		db.select({ total: sql<number>`coalesce(sum(${orders.pointsToEarn}), 0)::int` }).from(orders).where(and(eq(orders.userId, userId), eq(orders.pointsStatus, 'PENDING'))),
		db.select({ id: pointsLedger.id, delta: pointsLedger.delta, kind: pointsLedger.kind, note: pointsLedger.note, createdAt: pointsLedger.createdAt, expiresAt: pointsLedger.expiresAt })
			.from(pointsLedger).where(eq(pointsLedger.userId, userId)).orderBy(desc(pointsLedger.createdAt)).limit(100),
		db.select({ reviewAt: customers.tierReviewAt }).from(customers).where(eq(customers.userId, userId)).limit(1),
	]);
	const tier = getTier(settings, tierKey);
	const expiringFirst = expiringRow[0]?.first;
	return {
		settings,
		tier,
		spend,
		balance,
		pending: pendingRow[0]?.total ?? 0,
		expiringSoon: expiringRow[0]?.total ?? 0,
		expiringAt: expiringFirst ? new Date(expiringFirst) : null,
		reviewAt: reviewRow[0]?.reviewAt ?? null,
		...nextTier(settings, tierKey, spend),
		ledger: ledger as LedgerEntry[],
	};
}

// ── 後台會員點數列表 ──

export type AdminMemberPoints = {
	userId: string;
	name: string;
	email: string;
	phone: string | null;
	tier: string;
	balance: number;
	pending: number;
	spend: number;
};

export async function listMemberPoints(query = '', limit = 200): Promise<AdminMemberPoints[]> {
	const db = getDb();
	const now = new Date();
	const since = addMonths(now, -12);
	const q = query.trim();
	const balance = sql<number>`coalesce((select sum(l.remaining) from points_ledger l where l.user_id = ${customers.userId} and l.remaining > 0 and (l.expires_at is null or l.expires_at > ${now.toISOString()}::timestamptz)), 0)::int`;
	const pending = sql<number>`coalesce((select sum(o.points_to_earn) from orders o where o.user_id = ${customers.userId} and o.points_status = 'PENDING'), 0)::int`;
	const spend = sql<number>`coalesce((select sum(o.total - o.shipping_fee) from orders o where o.user_id = ${customers.userId} and o.status = 'COMPLETED' and coalesce(o.completed_at, o.updated_at) >= ${since.toISOString()}::timestamptz), 0)::int`;
	const rows = await db.select({
		userId: customers.userId,
		name: sql<string>`coalesce(nullif(${customers.displayName}, ''), ${user.name}, '')`,
		email: user.email,
		phone: customers.phone,
		tier: customers.memberTier,
		balance,
		pending,
		spend,
	})
		.from(customers)
		.innerJoin(user, eq(user.id, customers.userId))
		.where(q ? or(ilike(customers.displayName, `%${q}%`), ilike(user.name, `%${q}%`), ilike(user.email, `%${q}%`), ilike(customers.phone, `%${q}%`)) : undefined)
		.orderBy(desc(balance), desc(customers.createdAt))
		.limit(limit);
	return rows;
}

export async function getMemberLedgerForAdmin(userId: string): Promise<LedgerEntry[]> {
	return getDb().select({ id: pointsLedger.id, delta: pointsLedger.delta, kind: pointsLedger.kind, note: pointsLedger.note, createdAt: pointsLedger.createdAt, expiresAt: pointsLedger.expiresAt })
		.from(pointsLedger).where(eq(pointsLedger.userId, userId)).orderBy(desc(pointsLedger.createdAt)).limit(30);
}
