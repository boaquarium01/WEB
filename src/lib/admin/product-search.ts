/**
 * 後台商品清單的關鍵字搜尋（純前端、不打 API）。
 * - 空白分隔多個關鍵字，全部符合才列出，順序不拘；關鍵字前加 - 表示排除
 * - 可搜名稱、分類、廠商、貨號、條碼、規格、短述，以及「缺貨」「未上架」等狀態詞
 * - 忽略全形／半形、大小寫、標點、相容字與常見簡體／異體字
 * - 名稱可跳字（黑蝦 → 黑琉璃蝦）；完全找不到時改列相近名稱
 */
export type SearchDoc = {
	name: string;
	category?: string;
	supplier?: string;
	excerpt?: string;
	/** 貨號、條碼、商品代碼 */
	codes?: string[];
	/** 規格名稱與選項 */
	specs?: string[];
	/** 狀態詞，需整個詞相同才算符合 */
	tags?: string[];
};
export type SearchHit<T> = { item: T; score: number; /** 靠畫面上看不到的欄位符合時，說明是哪一欄 */ reason: string };
export type SearchResult<T> = { hits: SearchHit<T>[]; approximate: boolean };

const VARIANTS = new Map(Array.from('台臺裡裏魚鱼燈灯蝦虾龍龙過过濾滤熱热溫温飼饲異异鬥斗螢荧藍蓝綠绿紅红黃黄銀银鑽钻黑黒貓猫鳥鸟龜龟觀观賞赏氣气馬马達达規规庫库廠厂條条號号種种獅狮頭头寶宝皇皇燕燕麗丽雙双錦锦鯉鲤沙砂').reduce<[string, string][]>((pairs, char, i, all) => {
	if (i % 2 === 1) pairs.push([char, all[i - 1]!]);
	return pairs;
}, []));
/** 同義詞：只換關鍵字，商品資料不變 */
const SYNONYMS = [
	['加熱', '加溫'],
	['過濾器', '濾水器'],
	['空氣幫浦', '打氣機', '打氣馬達', '空氣馬達'],
	['幫浦', '馬達'],
	['魚缸', '水族箱'],
	['飼料', '魚糧'],
	['沉木', '流木'],
	['鼠魚', '鼠'],
	['co2', '二氧化碳'],
].map((group) => group.map(normalizeText));

/** NFKC 會把「⾦」這類相容字轉回一般字；再統一大小寫、異體字並去掉標點 */
export function normalizeText(value: unknown): string {
	return Array.from(String(value ?? '').normalize('NFKC').toLowerCase())
		.map((char) => VARIANTS.get(char) ?? char)
		.join('')
		.replace(/[^\p{L}\p{N}]+/gu, '');
}

function alternatives(token: string): string[] {
	const out = new Set<string>([token]);
	for (const group of SYNONYMS) {
		// 由長到短，避免「打氣馬達」先被當成「馬達」
		const word = [...group].sort((a, b) => b.length - a.length).find((item) => token.includes(item));
		if (word) for (const other of group) out.add(token.replace(word, other));
	}
	if (token.length >= 3 && token.endsWith('魚')) out.add(token.slice(0, -1));
	return [...out];
}

const hasCjk = (text: string) => /\p{Script=Han}/u.test(text);

function isSubsequence(needle: string, text: string): boolean {
	let i = 0;
	for (const char of text) if (char === needle[i]) i += 1;
	return i === needle.length;
}

type Index = { name: string; tags: string[]; codes: string[]; fields: { label: string; text: string; raw: string; score: number }[]; rawCodes: string[] };

function buildIndex(doc: SearchDoc): Index {
	const rawCodes = (doc.codes ?? []).filter(Boolean);
	const field = (label: string, raw: string | undefined, score: number) => ({ label, raw: raw ?? '', text: normalizeText(raw), score });
	return {
		name: normalizeText(doc.name),
		tags: (doc.tags ?? []).map(normalizeText),
		rawCodes,
		codes: rawCodes.map(normalizeText),
		fields: [
			field('分類', doc.category, 40),
			field('廠商', doc.supplier, 38),
			...(doc.specs ?? []).map((spec) => field('規格', spec, 34)),
			field('短述', doc.excerpt, 15),
		],
	};
}

function matchToken(index: Index, token: string): { score: number; reason: string } | null {
	let best: { score: number; reason: string } | null = null;
	const consider = (score: number, reason = '') => { if (!best || score > best.score) best = { score, reason }; };
	alternatives(token).forEach((word, i) => {
		if (!word) return;
		const penalty = i ? 5 : 0;
		if (index.name === word) consider(100 - penalty);
		else if (index.name.startsWith(word)) consider(80 - penalty);
		else if (index.name.includes(word)) consider(60 - penalty);
		else if (word.length >= 2 && hasCjk(word) && isSubsequence(word, index.name)) consider(25 - penalty);
		if (index.tags.includes(word)) consider(45 - penalty);
		// 貨號太短會誤中一大片，至少 3 碼
		if (word.length >= 3) index.codes.forEach((code, c) => {
			if (code === word) consider(95 - penalty, `貨號／條碼：${index.rawCodes[c]}`);
			else if (code.includes(word)) consider(50 - penalty, `貨號／條碼：${index.rawCodes[c]}`);
		});
		for (const field of index.fields) if (field.text.includes(word)) consider(field.score - penalty, field.label === '分類' ? '' : field.label === '短述' ? '短述' : `${field.label}：${field.raw}`);
	});
	return best;
}

/** 相近程度 0–1：中文看有幾成的字出現在名稱，英數看相鄰兩字的重疊 */
function similarity(query: string, name: string): number {
	if (query.length < 2 || !name) return 0;
	if (hasCjk(query)) {
		const chars = [...new Set(query)];
		const shared = chars.filter((char) => name.includes(char)).length;
		return shared >= 2 ? shared / chars.length : 0;
	}
	const pairs = (text: string) => Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2));
	const a = pairs(query);
	const b = new Set(pairs(name));
	return a.filter((pair) => b.has(pair)).length / a.length;
}

export function parseQuery(query: string): { include: string[]; exclude: string[] } {
	const include: string[] = [];
	const exclude: string[] = [];
	for (const part of query.normalize('NFKC').split(/[\s,、，]+/)) {
		const negative = part.length > 1 && part.startsWith('-');
		const token = normalizeText(part);
		if (token) (negative ? exclude : include).push(token);
	}
	return { include, exclude };
}

/** 依相關度排序；同分維持傳入順序。沒有關鍵字時原樣回傳。 */
export function searchProducts<T>(items: T[], query: string, toDoc: (item: T) => SearchDoc): SearchResult<T> {
	const { include, exclude } = parseQuery(query);
	if (!include.length && !exclude.length) return { hits: items.map((item) => ({ item, score: 0, reason: '' })), approximate: false };
	const candidates = items
		.map((item) => ({ item, index: buildIndex(toDoc(item)) }))
		.filter(({ index }) => !exclude.some((token) => (matchToken(index, token)?.score ?? 0) >= 30));
	const hits: SearchHit<T>[] = [];
	for (const { item, index } of candidates) {
		const matches = include.map((token) => matchToken(index, token));
		if (matches.some((match) => !match)) continue;
		hits.push({ item, score: matches.reduce((sum, match) => sum + match!.score, 0), reason: [...new Set(matches.map((match) => match!.reason).filter(Boolean))].join('、') });
	}
	if (hits.length || !include.length) return { hits: hits.sort((a, b) => b.score - a.score), approximate: false };
	const joined = include.join('');
	const near = candidates
		.map(({ item, index }) => ({ item, score: similarity(joined, index.name), reason: '' }))
		.filter((hit) => hit.score >= 0.6)
		.sort((a, b) => b.score - a.score)
		.slice(0, 20);
	return { hits: near, approximate: near.length > 0 };
}

/** 把名稱中符合關鍵字的片段標出來（逐字比對，保留原文） */
export function highlightSegments(text: string, query: string): { text: string; mark: boolean }[] {
	const chars = Array.from(text);
	const marked = new Array<boolean>(chars.length).fill(false);
	let plain = '';
	const origin: number[] = [];
	chars.forEach((char, i) => { for (const unit of normalizeText(char).split('')) { plain += unit; origin.push(i); } });
	for (const token of parseQuery(query).include) {
		const word = alternatives(token).find((item) => item && plain.includes(item));
		if (word) {
			for (let at = plain.indexOf(word); at >= 0; at = plain.indexOf(word, at + word.length)) for (let i = at; i < at + word.length; i += 1) marked[origin[i]!] = true;
		} else if (token.length >= 2 && hasCjk(token) && isSubsequence(token, plain)) {
			let n = 0;
			for (let i = 0; i < plain.length && n < token.length; i += 1) if (plain[i] === token[n]) { marked[origin[i]!] = true; n += 1; }
		}
	}
	const out: { text: string; mark: boolean }[] = [];
	chars.forEach((char, i) => {
		const last = out[out.length - 1];
		if (last && last.mark === marked[i]) last.text += char;
		else out.push({ text: char, mark: marked[i]! });
	});
	return out;
}
