import type { StoreId } from '../types/admin.ts';

export interface OfficialViColorSpec {
  id: string;
  name: string;
  enName: string;
  hex: string;
  usage: string;
  applyHex?: string;
  applyName?: string;
}

export interface OfficialProvenanceNote {
  id: string;
  dishName: string;
  priceLabel: string;
  sourceBadge: string;
  summary: string;
  spokenSample: string;
}

export const OFFICIAL_STORE_PHONES: Partial<Record<StoreId, string>> = {
  'zigong-yan': '0813-2208898',
  'wenjiang-yazhouwan': '028-65484646',
  'wenjiang-yuanzi': '028-82782033',
};

export const OFFICIAL_BRAND_SPEC = {
  brandZh: '何世榴',
  brandEn: 'He Shi Liu',
  cuisineTag: '新派自贡菜',
  primarySlogan: '何世榴 · 让川味在时光里生长',
  secondarySlogan: '三店风华，一味传承',
  editorialSloganZh: '品味',
  editorialSloganEn: 'Delicious food on the tip of the tongue',
  disclaimerZh: '图片仅供参考 以实物为准',
  disclaimerEn: 'The pictures are for reference only. The actual product shall prevail.',
  originStory:
    '她是一位厨娘，也是一位艺术家。从 30 平米的 3 张台，到三家品质门店，何世榴用十三年光阴，把自贡盐帮的烈性与川味的柔情，淬炼成令人惊艳的“新派自贡菜”。',
  hospitalityPoem:
    '温江庭院，自贡乡味，每一处空间都是味蕾的栖息地；无论是家宴的温情，商务的雅致，何世榴总能以一桌美味，期待您的光临。',
  honors: [
    '商务局“温江名店”',
    '自贡盐帮菜名店',
    '温江名菜',
    '温江品质餐饮美食蝶变代言人',
    'CCTV-2《回家吃饭》温江美食篇出镜烹饪“蒜香回锅肉”',
  ] as const,
  blackGoldPalette: [
    {
      id: 'cover-mahogany',
      name: '封面酱褐',
      enName: 'Cover Mahogany',
      hex: '#432B27',
      usage: 'P1 精装菜谱封面主底色（WCAG AAA）',
      applyHex: '#432B27',
      applyName: '封底酱褐',
    },
    {
      id: 'obsidian-black',
      name: '乌漆墨底',
      enName: 'Obsidian Ink',
      hex: '#010101',
      usage: 'P2–P27 黑金精装全册内页底色与印记墨色',
    },
    {
      id: 'seal-crimson',
      name: '印章朱红',
      enName: 'Seal Crimson',
      hex: '#EB1D25',
      usage: 'P2 八瓣海棠「榴」朱红印章（≤5% 视口点睛）',
      applyHex: '#B53226',
      applyName: '灶火朱砂',
    },
    {
      id: 'foil-gold',
      name: '鎏金书法金',
      enName: 'Foil Calligraphy Gold',
      hex: '#D1AB66',
      usage: '何世榴行草字标、品味题字与牡丹线描',
    },
    {
      id: 'bronze-badge',
      name: '匾额古铜金',
      enName: 'Bronze Plaque Gold',
      hex: '#8C7240',
      usage: '主厨推荐 / 精美凉菜金标与价目引线（亮底用 #7A5E2E）',
      applyHex: '#7A5E2E',
      applyName: '盐商古铜',
    },
    {
      id: 'body-gold',
      name: '正文淡金',
      enName: 'Antique Copy Gold',
      hex: '#847554',
      usage: '黑金内页品牌故事、订座电话与美食简介正文',
    },
  ] as readonly OfficialViColorSpec[],
  provenanceNotes: [
    {
      id: 'taiyuanjing-fish',
      dishName: '糖醋脆皮鱼',
      priceLabel: '¥188/份',
      sourceBadge: '太源井中华老字号晒醋',
      summary: '选用 1.2–1.5 斤活鲈鱼现炸酥脆，以国家地理标志太源井古法晒醋调汁。',
      spokenSample:
        '今晚太源井中华老字号晒醋刚开坛，糖醋脆皮鱼选用斤半活鲈鱼现炸，外酥里嫩，现做约等十二分钟',
    },
    {
      id: 'shenhaijing-pickles',
      dishName: '盐商泡菜',
      priceLabel: '¥58/份',
      sourceBadge: '千年燊海井井盐',
      summary: '以自贡千年燊海井井盐古法发酵，久泡不生花，佐本地嫩仔姜清爽开胃。',
      spokenSample:
        '自贡千年燊海井古法腌制的盐商泡菜配本地嫩仔姜已起坛，开席先来一盘清口解腻',
    },
    {
      id: 'sanchahu-fish',
      dishName: '仔姜跳水翘嘴鱼',
      priceLabel: '¥168/斤',
      sourceBadge: '三岔湖每日直采',
      summary: '三岔湖生态翘嘴鱼每日直采，以鲜嫩仔姜与青红椒跳水慢沁入味。',
      spokenSample:
        '今天三岔湖生态翘嘴鱼刚直采到店，仔姜跳水现烹极鲜，晚市包间宴席请提前落单',
    },
  ] as readonly OfficialProvenanceNote[],
} as const;
