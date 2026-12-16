/**
 * 自製後台：Sanity 讀寫（GROQ + transaction），取代 Strapi REST。
 * 需伺服器環境變數 SANITY_API_TOKEN（具 Editor 權限），或由請求 x-admin-token 傳入。
 */
import { createClient, type SanityClient } from '@sanity/client';
import { createImageUrlBuilder } from '@sanity/image-url';

type ImageUrlBuilder = ReturnType<typeof createImageUrlBuilder>;
import { plainTextToPortableBlocks } from '../portableText';
import { strapiBlocksToPlainText } from '../strapi/blocks';
import { dedupePromotionDocuments } from '../sanity/dedupePromotions';
import { readSanityProjectDataset } from '../sanity/env';
import { mergeSpecificationGallery } from '../sanity/specification-media';
import type { SanityImageAsset, SanitySpecification } from '../sanity/types';
import { generateSpecificationCombinations, normalizeSpecifications } from '../sanity/specifications';

const API_VERSION = '2025-03-18';

export function readEnv(): { projectId: string; dataset: string } {
	return readSanityProjectDataset();
}

/** 與 `sanityWriteClient` 一致：伺服器 env 優先，其次 import.meta（本機／特殊整合） */
export function readSanityWriteToken(): string {
	const fromProcess = () => {
		if (typeof process === 'undefined' || !process.env) return '';
		const keys = [
			'SANITY_API_TOKEN',
			'PUBLIC_SANITY_API_TOKEN',
			'SANITY_STUDIO_TOKEN',
			'SANITY_AUTH_TOKEN',
			'SANITY_WRITE_TOKEN'
		] as const;
		for (const k of keys) {
			const v = process.env[k]?.trim();
			if (v) return v;
		}
		return '';
	};
	let meta = '';
	try {
		meta =
			String(import.meta.env?.SANITY_API_TOKEN ?? '').trim() ||
			String(import.meta.env?.SANITY_STUDIO_TOKEN ?? '').trim() ||
			String(import.meta.env?.SANITY_AUTH_TOKEN ?? '').trim() ||
			String(import.meta.env?.SANITY_WRITE_TOKEN ?? '').trim();
	} catch {
		meta = '';
	}
	return (fromProcess() || meta || '').trim();
}

function getWriteClient(token: string): SanityClient | null {
	const { projectId, dataset } = readEnv();
	if (!projectId || !token) return null;
	return createClient({
		projectId,
		dataset,
		apiVersion: API_VERSION,
		useCdn: false,
		token,
	});
}

/** 列表 GET：公開 dataset 可不帶 token；寫入仍須 token */
function getClientForDashboard(token: string, method: string): SanityClient | null {
	const { projectId, dataset } = readEnv();
	if (!projectId) return null;
	const m = method.toUpperCase();
	const t = token.trim();
	if (t) {
		return createClient({ projectId, dataset, apiVersion: API_VERSION, useCdn: false, token: t });
	}
	if (m === 'GET') {
		/** 與前台一致 useCdn:false，避免 CDN 延遲導致自製後台列表與 Studio／官網短暫不一致 */
		return createClient({ projectId, dataset, apiVersion: API_VERSION, useCdn: false });
	}
	return null;
}

function thumbFromSanityImage(img: unknown, b: ImageUrlBuilder): { id: string; url: string } | null {
	if (!img || typeof img !== 'object') return null;
	const o = img as { asset?: { _ref?: string } };
	const ref = o.asset?._ref ?? '';
	const url = ref ? b.image(img as Parameters<ImageUrlBuilder['image']>[0]).width(720).url() : '';
	if (!url) return null;
	return { id: ref || url, url };
}

function mapProductRow(doc: Record<string, unknown>, b: ImageUrlBuilder) {
	const cat = doc.category as Record<string, unknown> | null | undefined;
	const catId = cat && typeof cat === 'object' ? String((cat as { _id?: string })._id ?? '') : '';
	const img = thumbFromSanityImage(doc.image, b);
	const gallery = Array.isArray(doc.gallery)
		? (doc.gallery as unknown[]).map((g) => thumbFromSanityImage(g, b)).filter(Boolean)
		: [];
	let specifications: Record<string, unknown>[] = Array.isArray(doc.specifications)
		? (doc.specifications as Record<string, unknown>[]).map((specification) => ({
			...specification,
			options: Array.isArray(specification.options) ? (specification.options as Record<string, unknown>[]).map((option) => ({ ...option, image: thumbFromSanityImage(option.image, b) })) : [],
		}))
		: [];
	const variants = Array.isArray(doc.variants)
		? (doc.variants as Record<string, unknown>[]).map((variant) => ({
			...variant,
		}))
		: [];
	if (!specifications.length && typeof doc.option1Name === 'string' && doc.option1Name.trim()) {
		const option1Values = [...new Set(variants.map((variant) => String(variant.option1Value ?? '').trim()).filter(Boolean))];
		const option2Values = [...new Set(variants.map((variant) => String(variant.option2Value ?? '').trim()).filter(Boolean))];
		specifications = [{ _key: 'legacy_spec_1', name: doc.option1Name, order: 0, options: option1Values.map((name, i) => ({ _key: `legacy_1_${i}`, name, order: i, image: null })) }];
		if (typeof doc.option2Name === 'string' && doc.option2Name.trim() && option2Values.length) specifications.push({ _key: 'legacy_spec_2', name: doc.option2Name, order: 1, options: option2Values.map((name, i) => ({ _key: `legacy_2_${i}`, name, order: i, image: null })) });
	}
	const mergedForList = [];
	if (img) mergedForList.push(img);
	for (const x of gallery) {
		if (x) mergedForList.push(x);
	}
	return {
		...doc,
		id: doc._id,
		documentId: doc._id,
		slug: (doc.slug as { current?: string })?.current ?? doc.slug,
		name: doc.name,
		supplier: doc.supplier ?? '',
		excerpt: doc.excerpt,
		body: Array.isArray(doc.body)
			? (doc.body as Record<string, unknown>[]).map((block) => {
				if (block?._type !== 'image') return block;
				try { return { ...block, url: b.image(block as Parameters<ImageUrlBuilder['image']>[0]).width(1000).url() }; } catch { return block; }
			})
			: doc.body,
		enabled: doc.enabled,
		homeDeliveryOnly: doc.homeDeliveryOnly === true,
		sortOrder: doc.sortOrder,
		featured: doc.featured,
		featuredSortOrder: doc.featuredSortOrder,
		heroSpotlight: doc.heroSpotlight,
		heroSpotlightActivatedAt: doc.heroSpotlightActivatedAt,
		seoTitle: doc.seoTitle,
		seoKeywords: doc.seoKeywords,
		seoDescription: doc.seoDescription,
		image: img,
		gallery: gallery.length ? gallery : undefined,
		variants,
		specifications,
		specificationsEnabled: doc.specificationsEnabled ?? Boolean(doc.option1Name),
		_listThumbs: mergedForList,
		category: catId
			? {
					id: catId,
					documentId: catId,
					name: (cat as { name?: string }).name,
					data: {
						id: catId,
						attributes: { name: (cat as { name?: string }).name }
					}
				}
			: null
	};
}

const PRODUCT_FETCH = `*[_type == "product" && defined(slug.current)] | order(name asc) {
  _id,
  name,
  slug,
  supplier,
  excerpt,
  body,
  enabled,
  homeDeliveryOnly,
  sortOrder,
  featured,
  featuredSortOrder,
  heroSpotlight,
  heroSpotlightActivatedAt,
  seoTitle,
  seoKeywords,
  seoDescription,
  image,
  gallery,
  specificationsEnabled,
  specifications[]{ _key, name, order, options[]{ _key, name, order, image } },
  option1Name,
  option2Name,
  variants[]{ _key, optionIds, option1Value, option2Value, image },
  "category": category->{ _id, name, "slug": slug.current }
}`;

/** 網址代號是否已被同類型的其他文件使用（含草稿） */
async function slugTaken(client: SanityClient, type: 'product' | 'category', slug: string, exceptId = ''): Promise<boolean> {
	const base = exceptId.replace(/^drafts\./, '');
	return (await client.fetch<number>(`count(*[_type == $type && slug.current == $slug && !(_id in [$id, "drafts." + $id])])`, { type, slug, id: base })) > 0;
}
const slugConflict = (slug: string) => ({ status: 409, body: { error: { message: `網址代號「${slug}」已被使用，請換一個再儲存` } } });

const PROMOTION_FETCH = `*[_type == "promotion" && defined(slug.current)] | order(_updatedAt desc) {
  _id, title, slug, content, promoImages
}`;

const CATEGORY_FETCH = `*[_type == "category"] | order(orderRank asc, name asc) {
  _id, name, slug, orderRank, sortOrder, isLive
}`;

function mapPromotionRow(doc: Record<string, unknown>, b: ImageUrlBuilder) {
	const imgs: unknown[] = Array.isArray(doc.promoImages) ? doc.promoImages : [];
	const mapped = imgs
		.map((im) => thumbFromSanityImage(im, b))
		.filter((x): x is { id: string; url: string } => Boolean(x));
	return {
		...doc,
		id: doc._id,
		documentId: doc._id,
		title: doc.title,
		slug: (doc.slug as { current?: string })?.current ?? doc.slug,
		content: doc.content,
		promoImages: mapped.map((m) => ({
			id: m.id,
			url: m.url,
			attributes: { url: m.url.replace(/^https?:\/\/[^/]+/, '') }
		}))
	};
}

function mapCategoryRow(doc: Record<string, unknown>) {
	const slug = (doc.slug as { current?: string })?.current ?? '';
	return {
		...doc,
		id: doc._id,
		documentId: doc._id,
		name: doc.name,
		slug,
		orderRank: doc.orderRank != null ? String(doc.orderRank) : '',
		isLive: doc.isLive === true
	};
}

function bodyToPortable(input: unknown): unknown[] {
	if (Array.isArray(input) && input.length) {
		const first = input[0] as { _type?: string; type?: string };
		if (first && (first._type === 'block' || first._type === 'image')) {
			// 內文圖片：只存 asset 參照（編輯器顯示用的 url 不寫入）
			return (input as Record<string, unknown>[]).flatMap((block) => {
				if (block?._type === 'block') return [block];
				const ref = (block?.asset as { _ref?: string } | undefined)?._ref;
				return block?._type === 'image' && ref ? [{ _type: 'image', _key: String(block._key ?? ref), asset: { _type: 'reference', _ref: ref } }] : [];
			});
		}
		if (first && first.type === 'paragraph') {
			const t = strapiBlocksToPlainText(input as unknown[]);
			return plainTextToPortableBlocks(t);
		}
	}
	if (typeof input === 'string') return plainTextToPortableBlocks(input);
	return plainTextToPortableBlocks('');
}

/** Sanity `seoKeywords` 為 string[]；不可寫入 null（Studio 會報 Invalid property value） */
function normalizeSeoKeywords(input: unknown): string[] {
	if (Array.isArray(input)) {
		return input.map((x) => String(x ?? '').trim()).filter(Boolean);
	}
	if (typeof input === 'string') {
		return input
			.split(/[,\uFF0C\u3001\u3002.]+/g)
			.map((x) => x.trim())
			.filter(Boolean);
	}
	return [];
}

function refImageFromId(id: string | number | null | undefined) {
	if (id == null || id === '') return undefined;
	const s = typeof id === 'number' ? String(id) : String(id).trim();
	if (!s.startsWith('image-')) return undefined;
	return { _type: 'image' as const, asset: { _type: 'reference' as const, _ref: s } };
}

type ImageRefBlock = {
	_type: 'image';
	_key: string;
	asset: { _type: 'reference'; _ref: string };
};

/** collect()：純 id[]（數字或 image-*）或 Strapi 的 `{ id }[]`；陣列項必含 `_key` 才能在 Studio 編輯／拖曳 */
function mixedImageRefs(input: unknown): ImageRefBlock[] {
	if (!Array.isArray(input)) return [];
	const out: ImageRefBlock[] = [];
	for (let i = 0; i < input.length; i++) {
		const x = input[i];
		const raw =
			typeof x === 'object' && x != null && 'id' in x
				? String((x as { id?: string | number }).id ?? '')
				: String(x ?? '');
		const ref = refImageFromId(raw);
		if (ref) {
			const aid = ref.asset._ref;
			const suffix = aid.replace(/^image-/, '').slice(0, 32) || String(i);
			out.push({ ...ref, _key: `img_${i}_${suffix}` });
		}
	}
	return out;
}

function promotionContentToText(data: Record<string, unknown>): string | undefined {
	const c = data.content;
	if (c == null) return undefined;
	if (typeof c === 'string') return c;
	if (Array.isArray(c)) return strapiBlocksToPlainText(c as unknown[]);
	return String(c);
}

export async function runSanityDashboardRequest(opts: {
	path: string;
	method: string;
	rawBody: string | null;
	token: string;
}): Promise<{ status: number; body: unknown }> {
	const client = getClientForDashboard(opts.token, opts.method);
	if (!client) {
		return {
			status: 500,
			body: {
				error: {
					message:
						opts.method.toUpperCase() === 'GET'
							? 'Sanity 未設定：缺少 PUBLIC_SANITY_PROJECT_ID（或無法讀取 import.meta.env）'
							: 'Sanity 未設定：寫入需要 SANITY_STUDIO_TOKEN／SANITY_API_TOKEN 等，或於後台帶入 x-admin-token'
				}
			}
		};
	}

	const { projectId, dataset } = readEnv();
	const b = createImageUrlBuilder({ projectId, dataset });

	const url = new URL(opts.path, 'http://x');
	const pathname = url.pathname;
	const method = opts.method.toUpperCase();

	const parseJson = () => {
		try {
			return opts.rawBody ? JSON.parse(opts.rawBody) : {};
		} catch {
			return {};
		}
	};

	try {
	// —— 列表（對應 GET /api/xxx?populate=*）——
	if (method === 'GET') {
		if (pathname.startsWith('/api/promotions')) {
			const docsRaw = await client.fetch(PROMOTION_FETCH);
			const docs = dedupePromotionDocuments((docsRaw ?? []) as Record<string, unknown>[]);
			const rows = docs.map((d) => mapPromotionRow(d, b));
			return { status: 200, body: { data: rows } };
		}
		if (pathname.startsWith('/api/products')) {
			const detailId = pathname.match(/^\/api\/products\/([^/]+)$/)?.[1];
			if (detailId) {
				const query = PRODUCT_FETCH.replace('*[_type == "product" && defined(slug.current)] | order(name asc)', '*[_type == "product" && _id == $id][0]');
				const doc = await client.fetch<Record<string, unknown> | null>(query, { id: decodeURIComponent(detailId) });
				return doc ? { status: 200, body: { data: mapProductRow(doc, b) } } : { status: 404, body: { error: { message: '找不到商品' } } };
			}
			const listOnly = url.searchParams.get('view') === 'list-index';
			const query = listOnly ? `*[_type == "product" && defined(slug.current)] | order(name asc) {
				_id, _updatedAt, name, slug, supplier, excerpt, "searchSpecs": specifications[].options[].name, enabled, sortOrder, featured, heroSpotlight, image,
				specificationsEnabled, option1Name, variants[]{ _key },
				"category": category->{ _id, name, "slug": slug.current }
			}` : PRODUCT_FETCH;
			const docs = await client.fetch(query);
			const rows = (docs as Record<string, unknown>[]).map((d) => ({ ...mapProductRow(d, b), updatedAt: d._updatedAt ?? null, ...(listOnly ? { __listOnly: true } : {}) }));
			return { status: 200, body: { data: rows } };
		}
		if (pathname.startsWith('/api/categories')) {
			const docs = await client.fetch(CATEGORY_FETCH);
			const rows = (docs as Record<string, unknown>[]).map(mapCategoryRow);
			return { status: 200, body: { data: rows } };
		}
	}

	/** 分類內商品排序：單次 transaction 寫入多筆 sortOrder（須早於 /api/products/:id 路由，否則會被誤判為 id） */
	if (pathname === '/api/products/batch-sort-order' && method === 'POST') {
		const payload = parseJson();
		const data = (payload as { data?: { items?: unknown } }).data ?? {};
		const rawList = Array.isArray(data.items) ? data.items : [];
		const patches: { id: string; sortOrder: number }[] = [];
		for (const raw of rawList) {
			if (!raw || typeof raw !== 'object') continue;
			const o = raw as { id?: unknown; sortOrder?: unknown };
			const id = String(o.id ?? '').trim();
			const sortOrder = Number(o.sortOrder);
			if (!id || !Number.isFinite(sortOrder)) continue;
			patches.push({ id, sortOrder });
		}
		if (!patches.length) {
			return { status: 400, body: { error: { message: '缺少 items（需含 id 與 sortOrder）' } } };
		}
		let tx = client.transaction();
		for (const p of patches) {
			tx = tx.patch(p.id, (patch) => patch.set({ sortOrder: p.sortOrder }));
		}
		await tx.commit();
		return { status: 200, body: { data: { ok: true, updated: patches.length } } };
	}

	const idMatch = pathname.match(/^\/api\/(promotions|products|categories)\/([^/?]+)$/);
	if (idMatch && method === 'DELETE') {
		const id = decodeURIComponent(idMatch[2]!);
		await client.delete(id);
		return { status: 200, body: { data: { id } } };
	}

	if (idMatch && method === 'PUT') {
		const model = idMatch[1];
		const id = decodeURIComponent(idMatch[2]!);
		const payload = parseJson();
		const data = (payload as { data?: Record<string, unknown> }).data ?? {};

		if (model === 'promotions') {
			const patch: Record<string, unknown> = {};
			if (data.title != null) patch.title = data.title;
			if (typeof data.enabled === 'boolean') patch.enabled = data.enabled;
			if (data.content != null) patch.content = promotionContentToText(data);
			if (Array.isArray(data.promoImages)) {
				patch.promoImages = mixedImageRefs(data.promoImages);
			}
			await client.patch(id).set(patch).commit();
			const doc = await client.fetch(`*[_id == $id][0]{ _id, title, slug, content, promoImages}`, { id });
			return { status: 200, body: { data: mapPromotionRow(doc as Record<string, unknown>, b) } };
		}

		if (model === 'categories') {
			const patch: Record<string, unknown> = {};
			if (data.name != null) patch.name = data.name;

			if (data.slug != null) {
				if (await slugTaken(client, 'category', String(data.slug), id)) return slugConflict(String(data.slug));
				patch.slug = { _type: 'slug', current: String(data.slug) };
			}
			if (data.orderRank != null) patch.orderRank = data.orderRank;
			if (typeof data.isLive === 'boolean') patch.isLive = data.isLive;
			await client.patch(id).set(patch).commit();
			const doc = await client.fetch(`*[_id == $id][0]{ _id, name, slug, orderRank, sortOrder, isLive}`, { id });
			return { status: 200, body: { data: mapCategoryRow(doc as Record<string, unknown>) } };
		}

		if (model === 'products') {
			const patch: Record<string, unknown> = {};
			if (data.name != null) patch.name = data.name;
			if (data.excerpt != null) patch.excerpt = data.excerpt;
			if (data.supplier != null) patch.supplier = String(data.supplier).trim();
			if (data.body != null) patch.body = bodyToPortable(data.body);
			if (data.enabled != null) patch.enabled = data.enabled;
			if (typeof data.homeDeliveryOnly === 'boolean') patch.homeDeliveryOnly = data.homeDeliveryOnly;
			if (data.sortOrder != null) patch.sortOrder = Number(data.sortOrder);
			if (data.featured != null) patch.featured = data.featured;
			if (data.featuredSortOrder != null) patch.featuredSortOrder = Number(data.featuredSortOrder);
			if (data.heroSpotlight != null) {
				patch.heroSpotlight = data.heroSpotlight;
				if (data.heroSpotlight === true) {
					patch.heroSpotlightActivatedAt = new Date().toISOString();
				}
			}
			if (data.seoTitle != null) patch.seoTitle = data.seoTitle;
			if (Object.prototype.hasOwnProperty.call(data, 'seoKeywords')) {
				patch.seoKeywords = normalizeSeoKeywords(data.seoKeywords);
			}
			if (data.seoDescription != null) patch.seoDescription = data.seoDescription;
			let previousMedia: { image?: SanityImageAsset; gallery?: SanityImageAsset[]; specifications?: SanitySpecification[] } | null = null;
			if (data.specificationsEnabled != null) patch.specificationsEnabled = Boolean(data.specificationsEnabled);
			if (data.specificationsEnabled === false) {
				patch.specifications = [];
				patch.variants = [];
				patch.option1Name = '';
				patch.option2Name = '';
			} else if (Object.prototype.hasOwnProperty.call(data, 'specifications')) {
				try {
					const specifications = normalizeSpecifications(data.specifications);
					if (data.specificationsEnabled === true && specifications.length === 0) throw new Error('啟用商品規格時，至少新增一組規格');
					const combinations = generateSpecificationCombinations(specifications);
					const previous = await client.fetch<Record<string, unknown> | null>(
						`*[_id == $id][0]{ image, gallery, specifications[]{ _key, options[]{ _key, name, image } }, variants[]{ _key, optionIds, option1Value, option2Value } }`, { id },
					);
					previousMedia = previous as { image?: SanityImageAsset; gallery?: SanityImageAsset[]; specifications?: SanitySpecification[] } | null;
					const oldSpecs = Array.isArray(previous?.specifications) ? previous.specifications as Array<Record<string, unknown>> : [];
					const oldVariants = Array.isArray(previous?.variants) ? previous.variants as Array<Record<string, unknown>> : [];
					const legacySpecs = oldSpecs.length ? oldSpecs : specifications;
					const oldKeyByIds = new Map<string, string>();
					for (const oldVariant of oldVariants) {
						let ids = Array.isArray(oldVariant.optionIds) ? oldVariant.optionIds.map(String) : [];
						if (!ids.length) {
							const legacyValues = [String(oldVariant.option1Value ?? '').trim(), String(oldVariant.option2Value ?? '').trim()].filter(Boolean);
						ids = legacyValues.map((value, index) => {
							const oldOptions = Array.isArray(legacySpecs[index]?.options) ? legacySpecs[index]!.options as Array<Record<string, unknown>> : [];
							if (oldSpecs.length) return String(oldOptions.find((option) => String(option.name ?? '').trim() === value)?._key ?? '');
							const oldValues = [...new Set(oldVariants.map((variant) => String((index === 0 ? variant.option1Value : variant.option2Value) ?? '').trim()).filter(Boolean))];
							const currentOptions = specifications[index]?.options ?? [];
							return currentOptions[oldValues.indexOf(value)]?._key ?? '';
						}).filter(Boolean);
					}
					if (ids.length) oldKeyByIds.set([...ids].sort().join('|'), String(oldVariant._key ?? ''));
				}
				const stableCombinations = combinations.map((combo) => ({ ...combo, _key: oldKeyByIds.get([...combo.optionIds].sort().join('|')) || combo._key }));
					patch.specifications = specifications;
					patch.variants = stableCombinations.map((combo) => {
						const oldVariant = oldVariants.find((variant) => String(variant._key ?? '') === combo._key);
						return {
							_type: 'object', _key: combo._key, optionIds: combo.optionIds,
							...(oldVariant?.option1Value ? { option1Value: oldVariant.option1Value } : {}),
							...(oldVariant?.option2Value ? { option2Value: oldVariant.option2Value } : {}),
						};
					});
				} catch (error) {
					return { status: 400, body: { error: { message: error instanceof Error ? error.message : '規格資料錯誤' } } };
				}
			}
			const catRef = data.category as string | number | null | undefined;
			if (catRef != null && String(catRef).trim()) {
				patch.category = { _type: 'reference', _ref: String(catRef).trim() };
			}
			/** Sanity `image` 欄位不可為 JSON null（Studio 會報 Invalid property value）；清除時須 unset */
			const unsetPaths: string[] = [];
			if (Object.prototype.hasOwnProperty.call(data, 'image')) {
				const imgId = data.image as string | number | null | undefined;
				const main = imgId != null && String(imgId).trim() ? refImageFromId(imgId) : undefined;
				if (main) patch.image = main;
				else unsetPaths.push('image');
			}
			if (Object.prototype.hasOwnProperty.call(data, 'gallery')) {
				const galRaw = Array.isArray(data.gallery) ? data.gallery : [];
				patch.gallery = mixedImageRefs(galRaw);
			}
			if (Array.isArray(patch.specifications) || Object.prototype.hasOwnProperty.call(data, "gallery")) {
				const media = previousMedia ?? await client.fetch<{ image?: SanityImageAsset; gallery?: SanityImageAsset[]; specifications?: SanitySpecification[] }>(`*[_id == $id][0]{ image, gallery, specifications[]{ options[]{ image } } }`, { id });
				const main = (patch.image ?? (unsetPaths.includes('image') ? null : media?.image)) as SanityImageAsset | null | undefined;
				patch.gallery = mergeSpecificationGallery((patch.gallery ?? media?.gallery ?? []) as SanityImageAsset[], (patch.specifications ?? media?.specifications ?? []) as SanitySpecification[], main?.asset?._ref);
			}
			if (data.slug != null) {
				if (await slugTaken(client, 'product', String(data.slug), id)) return slugConflict(String(data.slug));
				patch.slug = { _type: 'slug', current: String(data.slug) };
			}

			if (Object.keys(patch).length || unsetPaths.length) {
				let mut = client.patch(id);
				if (Object.keys(patch).length) mut = mut.set(patch);
				if (unsetPaths.length) mut = mut.unset(unsetPaths);
				await mut.commit();
			}
			const doc = await client.fetch(
`*[_id == $id][0]{ _id, name, slug, supplier, excerpt, body, enabled, homeDeliveryOnly, sortOrder, featured, featuredSortOrder, heroSpotlight, heroSpotlightActivatedAt, seoTitle, seoKeywords, seoDescription, image, gallery, specificationsEnabled, specifications[]{ _key, name, order, options[]{ _key, name, order, image } }, variants[]{ _key, optionIds }, "category": category->{ _id, name, "slug": slug.current } }`,
				{ id }
			);
			return { status: 200, body: { data: mapProductRow(doc as Record<string, unknown>, b) } };
		}
	}

	if (pathname === '/api/products' && method === 'POST') {
		const payload = parseJson();
		const data = (payload as { data?: Record<string, unknown> }).data ?? {};
		const slug = String(data.slug ?? '').trim() || `p${Date.now().toString(36)}`;
		const catRef = data.category != null ? String(data.category).trim() : '';
		if (!catRef) return { status: 400, body: { error: { message: '缺少分類' } } };
		if (await slugTaken(client, 'product', slug)) return slugConflict(slug);

		const doc: Record<string, unknown> = {
			_type: 'product',
			name: data.name ?? '未命名',
			slug: { _type: 'slug', current: slug },
			category: { _type: 'reference', _ref: catRef },
			supplier: String(data.supplier ?? '').trim(),
			excerpt: data.excerpt ?? '',
			body: bodyToPortable(data.body),
			enabled: data.enabled !== false,
			homeDeliveryOnly: data.homeDeliveryOnly === true,
			sortOrder: Number(data.sortOrder) || 1679615,
			featured: Boolean(data.featured),
			featuredSortOrder: data.featuredSortOrder != null ? Number(data.featuredSortOrder) : undefined,
			heroSpotlight: Boolean(data.heroSpotlight),
			seoTitle: data.seoTitle != null ? String(data.seoTitle) : '',
			seoKeywords: normalizeSeoKeywords(data.seoKeywords),
			seoDescription: data.seoDescription != null ? String(data.seoDescription) : '',
			gallery: mixedImageRefs(Array.isArray(data.gallery) ? data.gallery : []),
			specificationsEnabled: Boolean(data.specificationsEnabled)
		};
		const imgId = data.image as string | number | undefined;
		if (imgId != null && String(imgId).trim()) doc.image = refImageFromId(imgId);

		const created = await client.create(doc as { _type: string; [key: string]: unknown });
		const row = await client.fetch(
			`*[_id == $id][0]{ _id, name, slug, supplier, excerpt, body, enabled, homeDeliveryOnly, sortOrder, featured, featuredSortOrder, heroSpotlight, heroSpotlightActivatedAt, seoTitle, seoKeywords, seoDescription, image, gallery, specificationsEnabled, specifications[]{ _key, name, order, options[]{ _key, name, order, image } }, variants[]{ _key, optionIds }, "category": category->{ _id, name, "slug": slug.current } }`,
			{ id: created._id }
		);
		return { status: 201, body: { data: mapProductRow(row as Record<string, unknown>, b) } };
	}

	if (pathname === '/api/categories' && method === 'POST') {
		const payload = parseJson();
		const data = (payload as { data?: Record<string, unknown> }).data ?? {};
		const name = String(data.name ?? '').trim();
		const slug = String(data.slug ?? '').trim();
		if (!name) return { status: 400, body: { error: { message: '缺少名稱' } } };
		const orderRank = data.orderRank != null ? String(data.orderRank) : String(Date.now());
		const finalSlug = slug || name.toLowerCase().replace(/\s+/g, '-');
		if (await slugTaken(client, 'category', finalSlug)) return slugConflict(finalSlug);
		const doc = await client.create({
			_type: 'category',
			name,
			slug: { _type: 'slug', current: finalSlug },
			orderRank,
			isLive: data.isLive === true
		});
		const row = await client.fetch(`*[_id == $id][0]{ _id, name, slug, orderRank, sortOrder, isLive}`, { id: doc._id });
		return { status: 201, body: { data: mapCategoryRow(row as Record<string, unknown>) } };
	}

	return { status: 404, body: { error: { message: `不支援：${method} ${pathname}` } } };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		console.error('[sanity-dashboard]', msg);
		return { status: 500, body: { error: { message: msg } } };
	}
}
