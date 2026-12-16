import assert from 'node:assert/strict';
import test from 'node:test';
import { highlightSegments, searchProducts, type SearchDoc } from './product-search';

const docs: SearchDoc[] = [
	{ name: '⾎叉尾黃⾦燕⼦', category: '熱帶魚・小型魚', tags: ['未上架'] },
	{ name: '黑琉璃蝦', category: '觀賞蝦', supplier: '水博館水族', codes: ['SKU-45FZA-3ZV072', '4710001234567'] },
	{ name: '生化海綿過濾器 雙頭', category: '過濾器', specs: ['尺寸 大型', '顏色 黑'], tags: ['缺貨'] },
	{ name: '外置圓桶過濾器 2000L/h', category: '過濾器', supplier: '邰港科技股份有限公司（TAIKONG）' },
	{ name: '三間鼠', category: '底棲魚' },
	{ name: '花鼠', category: '底棲魚' },
	{ name: '加熱棒 100W', category: '加溫設備' },
	{ name: '大帆天使異形', category: '異形' },
];
const names = (query: string) => searchProducts(docs, query, (doc) => doc).hits.map((hit) => hit.item.name);

test('相容字、簡體、全形、標點都找得到', () => {
	assert.deepEqual(names('黃金燕子'), ['⾎叉尾黃⾦燕⼦']);
	assert.deepEqual(names('过滤器 双头'), ['生化海綿過濾器 雙頭']);
	assert.deepEqual(names('２０００ｌ／ｈ'), ['外置圓桶過濾器 2000L/h']);
});
test('多關鍵字不分順序、跨欄位，可排除', () => {
	assert.deepEqual(names('雙頭 海綿'), ['生化海綿過濾器 雙頭']);
	assert.deepEqual(names('taikong 過濾'), ['外置圓桶過濾器 2000L/h']);
	assert.deepEqual(names('過濾器 -海綿'), ['外置圓桶過濾器 2000L/h']);
});
test('貨號、條碼、狀態詞', () => {
	assert.deepEqual(names('45fza3zv'), ['黑琉璃蝦']);
	assert.deepEqual(names('4710001234567'), ['黑琉璃蝦']);
	assert.deepEqual(names('缺貨'), ['生化海綿過濾器 雙頭']);
	assert.deepEqual(names('上架'), []);
});
test('跳字、同義詞與相近名稱', () => {
	assert.deepEqual(names('大帆異形'), ['大帆天使異形']);
	assert.equal(names('加溫棒')[0], '加熱棒 100W');
	assert.deepEqual(names('鼠魚'), ['三間鼠', '花鼠']);
	const near = searchProducts(docs, '黑流璃蝦', (doc) => doc);
	assert.equal(near.approximate, true);
	assert.equal(near.hits[0]!.item.name, '黑琉璃蝦');
	assert.deepEqual(names('完全不存在'), []);
});
test('名稱符合排在其他欄位之前，並標示片段', () => {
	assert.equal(names('黑')[0], '黑琉璃蝦');
	assert.deepEqual(highlightSegments('⾎叉尾黃⾦燕⼦', '黃金').filter((part) => part.mark).map((part) => part.text), ['黃⾦']);
});
