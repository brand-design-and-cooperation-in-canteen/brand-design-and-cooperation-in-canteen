import type { DishCategory, StoreId } from '../types/admin.ts';

export interface RawStoreInfo {
  id: StoreId;
  name: string;
  shortName: string;
  brandLine: string;
  seal: string;
  tableLabel: string;
  city: string;
  welcome: string;
  tagline: string;
}

export interface RawDish {
  id: string;
  storeId: StoreId;
  category: DishCategory;
  name: string;
  photo: string;
  price: number;
  tag: string;
  desc: string;
}

export const STORES: RawStoreInfo[] = [
  {
    id: 'zigong-yan',
    name: '何世榴 · 自贡宴',
    shortName: '自贡宴',
    brandLine: 'He Shi Liu · 自贡旗舰店',
    seal: '自贡宴',
    tableLabel: '自贡宴 · 雅席 02',
    city: '自贡',
    welcome: '开席礼遇：鸡汤泡米粥 · 餐前时令水果',
    tagline: '盐帮官府宴席 · 融古创新的雅致川南味',
  },
  {
    id: 'wenjiang-yazhouwan',
    name: '何世榴 · 温江亚洲湾店',
    shortName: '亚洲湾店',
    brandLine: 'He Shi Liu · 温江亚洲湾',
    seal: '亚洲湾',
    tableLabel: '亚洲湾 · 荷风包厢',
    city: '成都温江',
    welcome: '老火靓汤每日文火现炖 · 寿宴家宴专席',
    tagline: '精致新派盐帮宴 · 品牌经典全系呈现',
  },
  {
    id: 'wenjiang-yuanzi',
    name: '何世榴 · 院子',
    shortName: '院子店',
    brandLine: 'He Shi Liu · 温江院子',
    seal: '何家院',
    tableLabel: '院子 · 临竹雅座',
    city: '成都温江',
    welcome: '川西院落私宴 · 双椒美蛙与怪味鲈鱼现烹',
    tagline: '园林庭院盐帮菜 · 鲜活江湖与雅致共赏',
  },
  {
    id: 'wenjiang-shiliujing',
    name: '温江 · 拾六井',
    shortName: '温江拾六井',
    brandLine: 'Shi Liu Jing · 温江店',
    seal: '拾六井',
    tableLabel: '拾六井 · 08桌',
    city: '成都温江',
    welcome: '招牌豌豆洗手渣 ¥38 · 鲜锅兔 90 秒急炒',
    tagline: '地道自贡小炒馆 · 仔姜鲜椒锅气十足',
  },
  {
    id: 'zigong-shiliujing',
    name: '自贡 · 拾六井',
    shortName: '自贡拾六井',
    brandLine: 'Shi Liu Jing · 自贡本源店',
    seal: '盐都井',
    tableLabel: '自贡井 · 05桌',
    city: '自贡',
    welcome: '千年盐都老灶手艺 · 火爆脆鳝与仔姜田鸡',
    tagline: '自贡本源盐帮味 · 猛火急炒现划现烹',
  },
];

const CATEGORY_COPY: Record<DishCategory, { tag: string; desc: string }> = {
  signature: {
    tag: '门店招牌 · 宴席主推',
    desc: '何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味',
  },
  wok: {
    tag: '猛火鲜炒 · 盐帮锅气',
    desc: '现划现炒 90 秒猛火出锅，嫩仔姜与双椒鲜辣爽口',
  },
  braise: {
    tag: '古法慢烧 · 味厚醇香',
    desc: '承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长',
  },
  cold_dessert: {
    tag: '凉碟汤点 · 清鲜解辣',
    desc: '清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次',
  },
};

type DishTuple = [string, StoreId, DishCategory, string, string, number];

const RAW_DISH_TUPLES: DishTuple[] = [
  ['zigong-yan-01', 'zigong-yan', 'cold_dessert', '开水白菜', '/assets/dishes/hsl-01.jpg', 68],
  ['zigong-yan-02', 'zigong-yan', 'signature', '脆皮乳鸽', '/assets/dishes/hsl-02.jpg', 78],
  ['zigong-yan-03', 'zigong-yan', 'cold_dessert', '烟熏鳝鱼', '/assets/dishes/hsl-03.jpg', 78],
  ['zigong-yan-04', 'zigong-yan', 'cold_dessert', '啫喱蛙冻', '/assets/dishes/hsl-04.jpg', 78],
  ['zigong-yan-05', 'zigong-yan', 'braise', '坛子肉', '/assets/dishes/hsl-05.jpg', 98],
  ['zigong-yan-06', 'zigong-yan', 'braise', '双味脆皮鱼', '/assets/dishes/hsl-06.jpg', 128],
  ['zigong-yan-07', 'zigong-yan', 'braise', '传统回锅肉', '/assets/dishes/hsl-07.jpg', 78],
  ['zigong-yan-08', 'zigong-yan', 'signature', '脆皮兔卷', '/assets/dishes/hsl-08.jpg', 58],
  ['zigong-yan-73', 'zigong-yan', 'braise', '话梅红烧肉', '/assets/dishes/hsl-73.jpg', 78],
  ['zigong-yan-74', 'zigong-yan', 'signature', '龙凤呈祥', '/assets/dishes/hsl-74.jpg', 168],
  ['zigong-yan-75', 'zigong-yan', 'braise', '干烧鹅掌', '/assets/dishes/hsl-75.jpg', 98],
  ['zigong-yan-76', 'zigong-yan', 'signature', '惠灵顿兔肉', '/assets/dishes/hsl-76.jpg', 128],
  ['zigong-yan-77', 'zigong-yan', 'braise', '本帮红烧肉', '/assets/dishes/hsl-77.jpg', 78],
  ['zigong-yan-78', 'zigong-yan', 'braise', '豆豉蒸鱼', '/assets/dishes/hsl-78.jpg', 78],
  ['zigong-yan-79', 'zigong-yan', 'cold_dessert', '山珍捞饭', '/assets/dishes/hsl-79.jpg', 78],
  ['zigong-yan-80', 'zigong-yan', 'signature', '宫保鹅肝', '/assets/dishes/hsl-80.jpg', 138],
  ['zigong-yan-81', 'zigong-yan', 'signature', '菌香安格斯牛肉', '/assets/dishes/hsl-81.jpg', 158],
  ['zigong-yan-82', 'zigong-yan', 'signature', '妙龄乳鸽', '/assets/dishes/hsl-82.jpg', 78],
  ['zigong-yan-40', 'zigong-yan', 'cold_dessert', '古法黑芝麻莲子千层糕', '/assets/dishes/hsl-40.jpg', 36],

  ['wenjiang-yazhouwan-44', 'wenjiang-yazhouwan', 'braise', '糖醋脆皮鱼', '/assets/dishes/hsl-44.jpg', 118],
  ['wenjiang-yazhouwan-45', 'wenjiang-yazhouwan', 'braise', '传统红烧肉', '/assets/dishes/hsl-45.jpg', 78],
  ['wenjiang-yazhouwan-46', 'wenjiang-yazhouwan', 'signature', '惠灵顿假鱼海椒兔卷', '/assets/dishes/hsl-46.jpg', 118],
  ['wenjiang-yazhouwan-47', 'wenjiang-yazhouwan', 'cold_dessert', '三文鱼姿造刺身', '/assets/dishes/hsl-47.jpg', 168],
  ['wenjiang-yazhouwan-48', 'wenjiang-yazhouwan', 'cold_dessert', '山珍捞饭', '/assets/dishes/hsl-48.jpg', 78],
  ['wenjiang-yazhouwan-49', 'wenjiang-yazhouwan', 'cold_dessert', '甲鱼烩面筋', '/assets/dishes/hsl-49.jpg', 168],
  ['wenjiang-yazhouwan-50', 'wenjiang-yazhouwan', 'cold_dessert', '老火靓汤', '/assets/dishes/hsl-50.jpg', 76],
  ['wenjiang-yazhouwan-51', 'wenjiang-yazhouwan', 'braise', '生态回锅肉', '/assets/dishes/hsl-51.jpg', 78],
  ['wenjiang-yazhouwan-52', 'wenjiang-yazhouwan', 'braise', '黎麦鱼', '/assets/dishes/hsl-52.jpg', 78],
  ['wenjiang-yazhouwan-53', 'wenjiang-yazhouwan', 'braise', '葫芦八宝鸭', '/assets/dishes/hsl-53.jpg', 148],
  ['wenjiang-yazhouwan-16', 'wenjiang-yazhouwan', 'braise', '传统回锅肉', '/assets/dishes/hsl-16.jpg', 78],
  ['wenjiang-yazhouwan-17', 'wenjiang-yazhouwan', 'cold_dessert', '蛋炒饭', '/assets/dishes/hsl-17.jpg', 26],
  ['wenjiang-yazhouwan-18', 'wenjiang-yazhouwan', 'signature', '秋葵芥末虾', '/assets/dishes/hsl-18.jpg', 78],
  ['wenjiang-yazhouwan-19', 'wenjiang-yazhouwan', 'cold_dessert', '网红款拍黄瓜', '/assets/dishes/hsl-19.jpg', 22],
  ['wenjiang-yazhouwan-20', 'wenjiang-yazhouwan', 'signature', '家常味鲫鱼', '/assets/dishes/hsl-20.jpg', 78],
  ['wenjiang-yazhouwan-21', 'wenjiang-yazhouwan', 'braise', '大安烧牛肉', '/assets/dishes/hsl-21.jpg', 88],
  ['wenjiang-yazhouwan-22', 'wenjiang-yazhouwan', 'cold_dessert', '桃胶银耳汤', '/assets/dishes/hsl-22.jpg', 28],
  ['wenjiang-yazhouwan-23', 'wenjiang-yazhouwan', 'wok', '家常干锅香辣蟹', '/assets/dishes/hsl-23.jpg', 78],
  ['wenjiang-yazhouwan-24', 'wenjiang-yazhouwan', 'braise', '大蒜烧鳝鱼', '/assets/dishes/hsl-24.jpg', 78],
  ['wenjiang-yazhouwan-25', 'wenjiang-yazhouwan', 'cold_dessert', '松茸墨鱼鸡汤', '/assets/dishes/hsl-25.jpg', 78],
  ['wenjiang-yazhouwan-26', 'wenjiang-yazhouwan', 'braise', '传统糖醋脆皮鱼', '/assets/dishes/hsl-26.jpg', 118],
  ['wenjiang-yazhouwan-27', 'wenjiang-yazhouwan', 'cold_dessert', '冷吃系列', '/assets/dishes/hsl-27.jpg', 78],
  ['wenjiang-yazhouwan-28', 'wenjiang-yazhouwan', 'wok', '自贡小煎系列', '/assets/dishes/hsl-28.jpg', 78],
  ['wenjiang-yazhouwan-32', 'wenjiang-yazhouwan', 'cold_dessert', '钟水饺', '/assets/dishes/hsl-32.jpg', 24],
  ['wenjiang-yazhouwan-33', 'wenjiang-yazhouwan', 'signature', '桂霸腰果配芥末虾球', '/assets/dishes/hsl-33.jpg', 78],

  ['wenjiang-yuanzi-54', 'wenjiang-yuanzi', 'wok', '双椒美蛙', '/assets/dishes/hsl-54.jpg', 88],
  ['wenjiang-yuanzi-55', 'wenjiang-yuanzi', 'braise', '怪味鲈鱼', '/assets/dishes/hsl-55.jpg', 92],
  ['wenjiang-yuanzi-56', 'wenjiang-yuanzi', 'cold_dessert', '樱花鲍芹', '/assets/dishes/hsl-56.jpg', 78],
  ['wenjiang-yuanzi-57', 'wenjiang-yuanzi', 'cold_dessert', '红油鸡片', '/assets/dishes/hsl-57.jpg', 78],
  ['wenjiang-yuanzi-58', 'wenjiang-yuanzi', 'wok', '京葱爆黄玉参', '/assets/dishes/hsl-58.jpg', 188],
  ['wenjiang-yuanzi-59', 'wenjiang-yuanzi', 'braise', '石锅酸豆角鱼', '/assets/dishes/hsl-59.jpg', 96],
  ['wenjiang-yuanzi-60', 'wenjiang-yuanzi', 'cold_dessert', '红油蒜泥大箭鱿', '/assets/dishes/hsl-60.jpg', 78],
  ['wenjiang-yuanzi-61', 'wenjiang-yuanzi', 'wok', '火爆鲍片', '/assets/dishes/hsl-61.jpg', 128],
  ['wenjiang-yuanzi-62', 'wenjiang-yuanzi', 'braise', '辣卤甲鱼', '/assets/dishes/hsl-62.jpg', 198],

  ['wenjiang-shiliujing-63', 'wenjiang-shiliujing', 'wok', '鲜锅兔', '/assets/dishes/hsl-63.jpg', 88],
  ['wenjiang-shiliujing-64', 'wenjiang-shiliujing', 'wok', '火爆腰花', '/assets/dishes/hsl-64.jpg', 62],
  ['wenjiang-shiliujing-65', 'wenjiang-shiliujing', 'wok', '葱葱鲫鱼', '/assets/dishes/hsl-65.jpg', 58],
  ['wenjiang-shiliujing-66', 'wenjiang-shiliujing', 'wok', '火爆兔肚', '/assets/dishes/hsl-66.jpg', 58],
  ['wenjiang-shiliujing-67', 'wenjiang-shiliujing', 'cold_dessert', '蜂窝土豆', '/assets/dishes/hsl-67.jpg', 28],
  ['wenjiang-shiliujing-68', 'wenjiang-shiliujing', 'cold_dessert', '豌豆洗手渣', '/assets/dishes/hsl-68.jpg', 38],
  ['wenjiang-shiliujing-69', 'wenjiang-shiliujing', 'cold_dessert', '冷吃兔面', '/assets/dishes/hsl-69.jpg', 32],
  ['wenjiang-shiliujing-70', 'wenjiang-shiliujing', 'wok', '仔姜牛肉丝', '/assets/dishes/hsl-70.jpg', 58],
  ['wenjiang-shiliujing-71', 'wenjiang-shiliujing', 'wok', '仔姜田鸡', '/assets/dishes/hsl-71.jpg', 86],
  ['wenjiang-shiliujing-72', 'wenjiang-shiliujing', 'wok', '小煎鸭', '/assets/dishes/hsl-72.jpg', 58],

  ['zigong-shiliujing-83', 'zigong-shiliujing', 'braise', '糖醋排骨', '/assets/dishes/hsl-83.jpg', 58],
  ['zigong-shiliujing-84', 'zigong-shiliujing', 'wok', '仔姜田鸡', '/assets/dishes/hsl-84.jpg', 86],
  ['zigong-shiliujing-85', 'zigong-shiliujing', 'wok', '火爆脆鳝', '/assets/dishes/hsl-85.jpg', 98],
  ['zigong-shiliujing-86', 'zigong-shiliujing', 'braise', '樱桃红烧肉', '/assets/dishes/hsl-86.jpg', 58],
  ['zigong-shiliujing-87', 'zigong-shiliujing', 'braise', '豆瓣个子鲤鱼', '/assets/dishes/hsl-87.jpg', 58],
  ['zigong-shiliujing-88', 'zigong-shiliujing', 'wok', '火爆腰花', '/assets/dishes/hsl-88.jpg', 62],
  ['zigong-shiliujing-89', 'zigong-shiliujing', 'wok', '双椒牛肉丝', '/assets/dishes/hsl-89.jpg', 58],
  ['zigong-shiliujing-90', 'zigong-shiliujing', 'wok', '火爆兔肚', '/assets/dishes/hsl-90.jpg', 58],
  ['zigong-shiliujing-91', 'zigong-shiliujing', 'cold_dessert', '卤猪蹄', '/assets/dishes/hsl-91.jpg', 58],
  ['zigong-shiliujing-92', 'zigong-shiliujing', 'cold_dessert', '小煎面筋肉', '/assets/dishes/hsl-92.jpg', 58],
];

export const ALL_DISHES: RawDish[] = RAW_DISH_TUPLES.map(
  ([id, storeId, category, name, photo, price]) => ({
    id,
    storeId,
    category,
    name,
    photo,
    price,
    tag: CATEGORY_COPY[category].tag,
    desc: CATEGORY_COPY[category].desc,
  }),
);
