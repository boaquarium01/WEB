/*
 * 商品頁的搜尋標題與描述。
 * 後台有另外撰寫時以後台為準；只填了品名（匯入時的預設值）視為沒填，改用分類與商品內文自動產生。
 */
type SeoProduct = {
	name: string;
	categoryLabel?: string | null;
	excerpt?: string | null;
	body?: unknown;
	seoTitle?: string | null;
	seoDescription?: string | null;
};

const MAX_TITLE_NAME = 24;
const MAX_INTRO = 72;
const MIN_CUSTOM = 60;
const STORE_LINE = '中壢水族館「水博館水族」可線上選購、LINE 詢問或來店參觀。';

/** 去掉貼上時帶入的隱形字元，並把長得像漢字的部首字元換回正常漢字 */
function clean(value: unknown): string {
	return String(value ?? '')
		.replace(/[\uFFFC\u200B-\u200D\uFEFF]/g, '')
		.replace(/[\u2E80-\u2FDF]/g, (char) => char.normalize('NFKC'))
		.replace(/\s+/g, ' ')
		.trim();
}

const compare = (value: unknown) => clean(value).replace(/[\s。．.]/g, '').toLowerCase();

/** 後台欄位是否真的有另外撰寫（不是空白、也不是只有品名） */
function written(value: string | null | undefined, name: string): string {
	const text = clean(value);
	return text && compare(text) !== compare(name) ? text : '';
}

function bodyLines(body: unknown): string[] {
	if (!Array.isArray(body)) return [];
	return body.flatMap((block) => {
		const children = (block as { children?: Array<{ text?: unknown }> } | null)?.children;
		if (!Array.isArray(children)) return [];
		return children.map((child) => String(child?.text ?? '')).join('').split(/\n+/);
	}).map(clean).filter(Boolean);
}

/** 取內文的介紹句：略過小標題、編號、規格表（【】）、安裝步驟與運送提醒，並停在完整的句子 */
function introduction(lines: string[], name: string): string {
	const sentences = lines
		.map((line) => line.replace(/【[\s\S]*$/, '').replace(/^[\s•●◎★☆◆■▪✓✔※\-–—‧·]+/, '').replace(/^\d{1,2}[.、．]\s*(?!\d)/, '').trim())
		.filter((line) => /[。！？!?]/.test(line) || line.length >= 14)
		.flatMap((line) => line.match(/[^。！？!?]+[。！？!?]?/g) ?? [])
		.map((sentence) => sentence.trim())
		.filter((sentence) => sentence.length >= 6 && compare(sentence) !== compare(name) && !/易碎|自負|運費|宅配|退換/.test(sentence) && !/^(將|打開|請)/.test(sentence));
	let text = '';
	for (const sentence of sentences) {
		const next = /[。！？!?]$/.test(sentence) ? sentence : `${sentence}。`;
		if (text && text.length + next.length > MAX_INTRO) break;
		if (next.length > MAX_INTRO) {
			// 單一句太長：停在最後一個逗號
			const part = next.slice(0, MAX_INTRO);
			const stop = Math.max(part.lastIndexOf('，'), part.lastIndexOf('、'), part.lastIndexOf('；'));
			return `${(stop > 20 ? part.slice(0, stop) : part)}。`;
		}
		text += next;
	}
	return text;
}

/** 內文的【體型】【溫度】等欄位 */
function attribute(lines: string[], label: string): string {
	const match = lines.join(' ').match(new RegExp(`【${label}】\\s*([^【]{1,24})`));
	return match ? clean(match[1]).replace(/[。，]$/, '') : '';
}

export function productSeoTitle(product: SeoProduct): string {
	const custom = written(product.seoTitle, product.name);
	if (custom) return custom;
	const name = clean(product.name);
	const category = clean(product.categoryLabel);
	if (!category || name.length > MAX_TITLE_NAME) return name;
	// 品名已經有分類字詞（例如「…飼料」）就不重複
	if (category.split(/[・、／/]/).some((word) => word && name.includes(word))) return name;
	return `${name}｜${category}`;
}

export function productSeoDescription(product: SeoProduct): string {
	const name = clean(product.name);
	const custom = written(product.seoDescription, product.name);
	// 只是品名加一串關鍵字（沒有句子）視為沒填；寫得太短則補上品名與店名
	const keywordsOnly = custom.startsWith(name) && !/[，。！？]/.test(custom);
	if (custom && !keywordsOnly) {
		if (custom.length >= MIN_CUSTOM) return custom;
		return `${custom.includes(name) ? '' : `${name}：`}${custom.replace(/[。.]$/, '')}。${STORE_LINE}`;
	}
	const category = clean(product.categoryLabel);
	const lines = bodyLines(product.body);
	const excerpt = written(product.excerpt, product.name);
	const intro = introduction(lines, name) || (excerpt && !excerpt.startsWith(name) ? introduction([excerpt], name) : '');
	const size = attribute(lines, '體型');
	const temperature = attribute(lines, '溫度');
	const facts = [size && `體型 ${size}`, temperature && `適溫 ${temperature}`].filter(Boolean).join('、');
	const lead = intro.startsWith(name) ? '' : `${name}${category && !name.includes(category) ? `（${category}）` : ''}`;
	return `${lead}${lead && (intro || facts) ? '：' : ''}${intro}${facts ? `${facts}。` : ''}${lead && !intro && !facts ? '。' : ''}${STORE_LINE}`;
}
