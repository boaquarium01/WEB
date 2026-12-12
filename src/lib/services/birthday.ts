/**
 * 會員生日：YYYY-MM-DD。會員自己只能填一次（填完鎖定），之後由店家在後台修改。
 */
export function normalizeBirthday(value: string | null | undefined): string | null {
	const raw = String(value ?? '').trim();
	if (!raw) return null;
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
	if (!m) throw new Error('生日格式不正確，請選擇年月日');
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const date = new Date(Date.UTC(y, mo - 1, d));
	if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) throw new Error('生日日期不存在，請重新選擇');
	const today = new Date();
	if (date > today) throw new Error('生日不能是未來的日期');
	if (y < 1900) throw new Error('生日年份不正確');
	return raw;
}

/** 顯示用：1990/05/12（35 歲） */
export function formatBirthday(value: string | null | undefined): string {
	if (!value) return '';
	const [y = 0, m = 1, d = 1] = value.split('-').map(Number);
	const now = new Date();
	let age = now.getFullYear() - y;
	if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age -= 1;
	return `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}（${age} 歲）`;
}

/** 今天往前 N 年（生日選單的上下限） */
export const birthdayMax = () => new Date().toISOString().slice(0, 10);
