/**
 * Raw Sanity `product` document shape used by V2 queries.
 * Based on electrical-earth/sanity/schemaTypes/product.ts — do not invent fields
 * (no price; no structured water-care fields in current schema).
 */
export type SanityImageAsset = {
	_type?: string;
	_key?: string;
	asset?: { _ref?: string; _type?: string };
	alt?: string;
	caption?: string;
	hotspot?: unknown;
	crop?: unknown;
};

export type SanityCategoryRef = {
	_id: string;
	name: string;
	slug: string | null;
	/** 後台分類「活體分類」開關；舊分類沒設定為 null */
	isLive?: boolean | null;
};

export type SanityProductVariant = {
	_key?: string;
	optionIds?: string[];
	/** Legacy Sanity documents are adapted until their next specification save. */
	option1Value?: string;
	option2Value?: string;
	image?: SanityImageAsset | null;
};

export type SanitySpecification = {
	_key?: string;
	name?: string;
	options?: Array<{ _key?: string; name?: string; image?: SanityImageAsset | null }>;
};

export type SanityProductDocument = {
	_id: string;
	_createdAt?: string;
	_type: 'product';
	name: string;
	slug: string | null;
	category: SanityCategoryRef | null;
	/** 供應廠商名稱（後台「供應廠商」清單） */
	supplier?: string | null;
	excerpt: string | null;
	body: unknown[] | null;
	enabled: boolean | null;
	/** 僅限宅配（大型、易碎商品不提供超商取貨） */
	homeDeliveryOnly?: boolean | null;
	sortOrder: number | null;
	featured: boolean | null;
	featuredSortOrder: number | null;
	heroSpotlight: boolean | null;
	heroSpotlightActivatedAt: string | null;
	image: SanityImageAsset | null;
	gallery: SanityImageAsset[] | null;
	specificationsEnabled?: boolean | null;
	option1Name?: string | null;
	option2Name?: string | null;
	specifications?: SanitySpecification[] | null;
	variants?: SanityProductVariant[] | null;
	seoTitle: string | null;
	seoKeywords: string[] | null;
	seoDescription: string | null;
};

/**
 * Content DTO for storefront / admin display.
 * Transaction fields (price, stock) live in PostgreSQL, not here.
 */
export type ProductContent = {
	createdAt?: string;
	sanityProductId: string;
	name: string;
	slug: string;
	categoryId: string | null;
	categorySlug: string | null;
	categoryLabel: string | null;
	/** 分類的活體開關；沒設定過為 null（改用名稱判斷） */
	categoryIsLive: boolean | null;
	/** Mapped into products.product_type (category slug or fallback). */
	productType: string;
	supplier: string | null;
	excerpt: string | null;
	body: unknown[] | null;
	isEnabled: boolean;
	homeDeliveryOnly: boolean;
	sortOrder: number;
	featured: boolean;
	heroSpotlight: boolean;
	imageUrl: string | null;
	galleryUrls: string[];
	specificationsEnabled: boolean;
	specifications: Array<{ id: string; name: string; order: number; options: Array<{ id: string; name: string; order: number; imageUrl: string | null }> }>;
	variants: Array<{ sku: string; variantKey: string; optionIds: string[]; optionNames: string[] }>;
	seoTitle: string | null;
	seoKeywords: string[];
	seoDescription: string | null;
};
