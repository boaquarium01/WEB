import { defineArrayMember, defineField, defineType } from 'sanity';
import { HeroSpotlightToggle } from '../components/HeroSpotlightToggle';

const SLUG_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** 與官網後台一致：5 碼，共 36^5＝60,466,176 種 */
const SLUG_LEN = 5;

/** Studio 新建文件時初始 slug：小寫英文 + 數字，共 36^SLUG_LEN 種（Sanity 會再檢查是否重複） */
function randomProductSlug(): string {
  return Array.from({ length: SLUG_LEN }, () => SLUG_ALPHABET[Math.floor(Math.random() * SLUG_ALPHABET.length)]).join(
    ''
  );
}

/**
 * 排序預設值固定用 36^4 - 1（1,679,615），與 slug 碼數無關，
 * 比一般手填 1、2、3… 都大，新建商品預設排在該分類最後（仍可比此值更大以微調）。
 */
const SORT_ORDER_DEFAULT_LAST = 36 ** 4 - 1;

function defaultCategorySortOrderStudio(): number {
  return SORT_ORDER_DEFAULT_LAST;
}

export const productType = defineType({
  name: 'product',
  title: '商品／展示項目',
  type: 'document',
  orderings: [
    {
      title: '分類內排序（小→大）',
      name: 'sortOrderAsc',
      by: [
        { field: 'sortOrder', direction: 'asc' },
        { field: 'name', direction: 'asc' }
      ]
    },
    {
      title: '名稱',
      name: 'nameAsc',
      by: [{ field: 'name', direction: 'asc' }]
    }
  ],
  groups: [
    { name: 'basic', title: '基本資訊' },
    { name: 'display', title: '顯示/排序' },
    { name: 'images', title: '圖片' },
    { name: 'variants', title: '商品規格' },
    { name: 'seo', title: 'SEO' }
  ],
  // 陣列順序＝Studio「全部欄位」由上而下；與 groups 順序一致：基本 → 顯示/排序 → 圖片 → SEO
  fields: [
    // —— 基本資訊 ——
    defineField({
      name: 'name',
      title: '名稱',
      type: 'string',
      group: 'basic',
      validation: (Rule) => Rule.required()
    }),
    defineField({
      name: 'slug',
      title: '網址 slug（系統自動生成，4 碼）',
      type: 'slug',
      hidden: true,
      readOnly: true,
      group: 'basic',
      initialValue: () => ({ current: randomProductSlug() }),
      validation: (Rule) => Rule.required()
    }),
    defineField({
      name: 'category',
      title: '分類',
      type: 'reference',
      to: [{ type: 'category' }],
      group: 'basic',
      validation: (Rule) => Rule.required()
    }),
    defineField({
      name: 'supplier',
      title: '供應廠商',
      type: 'string',
      group: 'basic'
    }),
    defineField({
      name: 'excerpt',
      title: '短述',
      type: 'text',
      rows: 2,
      group: 'basic'
    }),
    defineField({
      name: 'body',
      title: '內文',
      description: '商品介紹頁主要內容；未填「短述」時會從此處摘錄列表預覽。',
      type: 'array',
      of: [{ type: 'block' }],
      group: 'basic'
    }),
    // —— 顯示/排序 ——
    defineField({
      name: 'sortOrder',
      title: '分類內排序（數字越小越前面）',
      description:
        `建議用左側「調整分類內順序」對照列表調整排序`,
      type: 'number',
      group: 'display',
      initialValue: defaultCategorySortOrderStudio
    }),
    defineField({
      name: 'enabled',
      title: '上架/下架',
      type: 'boolean',
      group: 'display',
      initialValue: true
    }),
    defineField({
      name: 'homeDeliveryOnly',
      title: '僅限宅配（不提供超商取貨）',
      description: '大型或易碎商品請開啟；購物車有這項商品時只能選宅配',
      type: 'boolean',
      group: 'display',
      initialValue: false
    }),
    defineField({
      name: 'heroSpotlight',
      title: '主打商品',
      description:
        '首頁只顯示最近 3 筆。若已開滿 3筆，請關閉較舊的再開新主打',
      type: 'boolean',
      initialValue: false,
      group: 'display',
      components: {
        input: HeroSpotlightToggle
      }
    }),
    defineField({
      name: 'heroSpotlightActivatedAt',
      title: '主打啟用時間（自動）',
      description: '開啟主打時自動寫入；用於首頁排序（最近開啟者優先）。',
      type: 'datetime',
      group: 'display',
      readOnly: true,
      hidden: true
    }),
    defineField({
      name: 'featured',
      title: '首頁熱銷',
      type: 'boolean',
      initialValue: false,
      group: 'display'
    }),
    defineField({
      name: 'featuredSortOrder',
      title: '首頁熱銷排序（數字越小越前面）',
      type: 'number',
      group: 'display'
    }),
    // —— 圖片 ——
    defineField({
      name: 'image',
      title: '圖片（列表主圖／輪播第一張）',
      group: 'images',
      type: 'image',
      options: { hotspot: true },
      fields: [
        defineField({
          name: 'alt',
          type: 'string',
          title: '替代文字（無障礙）',
          hidden: true
        }),
        defineField({
          name: 'caption',
          type: 'string',
          title: '圖片說明（可選）',
          hidden: true
        })
      ]
    }),
    defineField({
      name: 'gallery',
      title: '更多圖片（詳情頁輪播）',
      description: '選填。',
      group: 'images',
      type: 'array',
      of: [
        defineArrayMember({
          type: 'image',
          options: { hotspot: true },
          fields: [
            defineField({
              name: 'alt',
              type: 'string',
              title: '替代文字（無障礙）',
              hidden: true
            }),
            defineField({
              name: 'caption',
              type: 'string',
              title: '圖片說明（可選）',
              hidden: true
            })
          ]
        })
      ],
      options: { layout: 'grid' }
    }),
    defineField({
      name: 'specificationsEnabled',
      title: '啟用商品規格',
      type: 'boolean',
      initialValue: false,
      group: 'variants',
    }),
    defineField({
      name: 'specifications',
      title: '商品規格',
      description: '最多兩組規格，每組最多十個選項；僅第一組規格可設定選項圖片。',
      type: 'array',
      group: 'variants',
      validation: (Rule) => Rule.max(2).custom((groups) => {
        const specifications = groups as Array<{ options?: Array<{ image?: unknown }> }> | undefined;
        return specifications?.slice(1).some((group) => group.options?.some((option) => option.image))
          ? '僅規格 1 可設定圖片，請移除規格 2 的圖片' : true;
      }),
      of: [defineArrayMember({
        type: 'object',
        fields: [
          defineField({ name: 'name', title: '規格名稱', type: 'string', validation: (Rule) => Rule.required().max(30) }),
          defineField({ name: 'order', title: '排序', type: 'number', hidden: true }),
          defineField({ name: 'options', title: '規格選項', type: 'array', validation: (Rule) => Rule.min(1).max(10), of: [defineArrayMember({
            type: 'object',
            fields: [
              defineField({ name: 'name', title: '選項文字', type: 'string', validation: (Rule) => Rule.required().max(60) }),
              defineField({ name: 'order', title: '排序', type: 'number', hidden: true }),
              defineField({ name: 'image', title: '選項圖片（選填）', type: 'image', options: { hotspot: true },
                hidden: ({ document, parent, value }) => {
                  // Keep legacy images visible for removal in Studio; block new images on tier 2.
                  if (value) return false;
                  const groups = document?.specifications as Array<{ options?: Array<{ _key?: string }> }> | undefined;
                  return (groups?.findIndex((group) => group.options?.some((option) => option._key === parent?._key)) ?? 0) > 0;
                },
              }),
            ],
          })] }),
        ],
      })],
    }),
    defineField({
      name: 'option1Name',
      title: '規格 1 名稱',
      description: '例如：色溫。填寫後，請在下方每個規格組合填入對應選項。',
      type: 'string',
      group: 'variants',
      hidden: true,
      validation: (Rule) => Rule.max(30)
    }),
    defineField({
      name: 'option2Name',
      title: '規格 2 名稱（選填）',
      description: '例如：長度；不需要第二種規格時留白。',
      type: 'string',
      group: 'variants',
      hidden: true,
      validation: (Rule) => Rule.max(30)
    }),
    defineField({
      name: 'variants',
      title: '規格組合',
      description: '每列是一個可購買的 SKU；在後台電商區設定各列的價格和庫存。規格列請使用不重複的組合。',
      type: 'array',
      group: 'variants',
      of: [defineArrayMember({
        type: 'object',
        fields: [
          defineField({ name: 'optionIds', title: '對應選項 ID', type: 'array', of: [{ type: 'string' }], validation: (Rule) => Rule.required().min(1).max(2) }),
          defineField({ name: 'option1Value', title: '舊規格名稱（相容資料）', type: 'string', hidden: true }),
          defineField({ name: 'option2Value', title: '舊規格名稱（相容資料）', type: 'string', hidden: true }),
        ],
        preview: {
          select: { title: '_key' },
          prepare: ({ title }: { title?: string }) => ({ title: title || '規格組合' })
        }
      })]
    }),
    // —— SEO ——
    defineField({
      name: 'seoTitle',
      title: 'SEO 標題',
      type: 'string',
      group: 'seo',
      hidden: true
    }),
    defineField({
      name: 'seoKeywords',
      title: 'SEO 關鍵字（逗號、頓號分隔或多筆）',
      type: 'array',
      group: 'seo',
      of: [{ type: 'string' }],
      options: { layout: 'tags' }
    }),
    defineField({
      name: 'seoDescription',
      title: 'SEO 描述',
      type: 'text',
      rows: 3,
      group: 'seo',
      hidden: true
    })
  ],
  preview: {
    select: {
      title: 'name',
      media: 'image',
      cat: 'category.name',
      enabled: 'enabled',
      sortOrder: 'sortOrder',
      featured: 'featured',
      heroSpotlight: 'heroSpotlight'
    },
    prepare({
      title,
      media,
      cat,
      enabled,
      sortOrder,
      featured,
      heroSpotlight
    }: {
      title?: string;
      media?: any;
      cat?: string;
      enabled?: boolean;
      sortOrder?: number;
      featured?: boolean;
      heroSpotlight?: boolean;
    }) {
      const badges = [featured ? '熱銷' : '', heroSpotlight ? '主打' : ''].filter(Boolean).join(' · ');
      return {
        title,
        subtitle: `${cat ?? ''} · ${enabled ? '上架' : '下架'} · 排序:${sortOrder ?? SORT_ORDER_DEFAULT_LAST}${badges ? ` · ${badges}` : ''}`,
        media: media as any
      };
    }
  }
});
