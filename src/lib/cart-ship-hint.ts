/**
 * 購物車免運提示（伺服器與瀏覽器共用）：一條進度條，超商門檻是中途的刻度，宅配門檻是終點。
 * 有僅限宅配商品（活體、水草、大型商品）時只看宅配。
 */
export type ShipThresholds = { cvs: number | null; home: number | null };

const money = (value: number) => `$${new Intl.NumberFormat('zh-TW').format(value)}`;

export function shipHintState(subtotal: number, t: ShipThresholds, homeOnly: boolean) {
	const cvs = homeOnly ? null : t.cvs;
	const goal = Math.max(t.home ?? 0, cvs ?? 0);
	const progress = goal ? Math.min(100, Math.round((subtotal / goal) * 100)) : 0;
	const marker = cvs && goal && cvs < goal ? Math.round((cvs / goal) * 100) : null;
	let text: string;
	if (t.home !== null && subtotal >= t.home && (cvs === null || subtotal >= cvs)) {
		text = homeOnly ? '已達宅配免運' : '超商、宅配都免運';
	} else if (cvs !== null && subtotal >= cvs) {
		text = `超商已免運・宅配再買 ${money((t.home ?? 0) - subtotal)} 免運`;
	} else if (cvs !== null) {
		text = `再買 ${money(cvs - subtotal)} 超商免運・${money((t.home ?? cvs) - subtotal)} 宅配免運`;
	} else if (t.home !== null) {
		text = `再買 ${money(t.home - subtotal)} 宅配免運${homeOnly && t.cvs !== null ? '（含僅限宅配商品）' : ''}`;
	} else {
		text = '';
	}
	return { text, progress, marker, free: Boolean(goal) && subtotal >= goal };
}
