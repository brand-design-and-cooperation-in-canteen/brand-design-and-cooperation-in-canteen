export type StoreId =
  | "zigong-yan"
  | "wenjiang-yazhouwan"
  | "wenjiang-yuanzi"
  | "wenjiang-shiliujing"
  | "zigong-shiliujing"

export type DishCategory = "all" | "signature" | "wok" | "braise" | "cold_dessert"

export interface StoreInfo {
  id: StoreId
  name: string
  shortName: string
  brandLine: string
  seal: string
  tableLabel: string
  city: string
  welcome: string
  tagline: string
}

export interface Dish {
  id: string
  storeId: StoreId
  category: Exclude<DishCategory, "all">
  name: string
  photo: string
  inkImg: string
  price: number
  tag: string
  desc: string
}

export const STORES: StoreInfo[] = [
  {
    id: "zigong-yan",
    name: "何世榴 · 自贡宴",
    shortName: "自贡宴",
    brandLine: "He Shi Liu · 自贡旗舰店",
    seal: "自贡宴",
    tableLabel: "自贡宴 · 雅席 02",
    city: "自贡",
    welcome: "开席礼遇：鸡汤泡米粥 · 餐前时令水果",
    tagline: "盐帮官府宴席 · 融古创新的雅致川南味",
  },
  {
    id: "wenjiang-yazhouwan",
    name: "何世榴 · 温江亚洲湾店",
    shortName: "亚洲湾店",
    brandLine: "He Shi Liu · 温江亚洲湾",
    seal: "亚洲湾",
    tableLabel: "亚洲湾 · 荷风包厢",
    city: "成都温江",
    welcome: "老火靓汤每日文火现炖 · 寿宴家宴专席",
    tagline: "精致新派盐帮宴 · 品牌经典全系呈现",
  },
  {
    id: "wenjiang-yuanzi",
    name: "何世榴 · 院子",
    shortName: "院子店",
    brandLine: "He Shi Liu · 温江院子",
    seal: "何家院",
    tableLabel: "院子 · 临竹雅座",
    city: "成都温江",
    welcome: "川西院落私宴 · 双椒美蛙与怪味鲈鱼现烹",
    tagline: "园林庭院盐帮菜 · 鲜活江湖与雅致共赏",
  },
  {
    id: "wenjiang-shiliujing",
    name: "温江 · 拾六井",
    shortName: "温江拾六井",
    brandLine: "Shi Liu Jing · 温江店",
    seal: "拾六井",
    tableLabel: "拾六井 · 08桌",
    city: "成都温江",
    welcome: "招牌豌豆洗手渣 ¥38 · 鲜锅兔 90 秒急炒",
    tagline: "地道自贡小炒馆 · 仔姜鲜椒锅气十足",
  },
  {
    id: "zigong-shiliujing",
    name: "自贡 · 拾六井",
    shortName: "自贡拾六井",
    brandLine: "Shi Liu Jing · 自贡本源店",
    seal: "盐都井",
    tableLabel: "自贡井 · 05桌",
    city: "自贡",
    welcome: "千年盐都老灶手艺 · 火爆脆鳝与仔姜田鸡",
    tagline: "自贡本源盐帮味 · 猛火急炒现划现烹",
  },
]

export const ALL_DISHES: Dish[] = [
  {
    "id": "zigong-yan-01",
    "storeId": "zigong-yan",
    "category": "cold_dessert",
    "name": "开水白菜",
    "photo": "/assets/dishes/hsl-01.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 68,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "zigong-yan-02",
    "storeId": "zigong-yan",
    "category": "signature",
    "name": "脆皮乳鸽",
    "photo": "/assets/dishes/hsl-02.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 78,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "zigong-yan-03",
    "storeId": "zigong-yan",
    "category": "cold_dessert",
    "name": "烟熏鳝鱼",
    "photo": "/assets/dishes/hsl-03.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "zigong-yan-04",
    "storeId": "zigong-yan",
    "category": "cold_dessert",
    "name": "啫喱蛙冻",
    "photo": "/assets/dishes/hsl-04.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "zigong-yan-05",
    "storeId": "zigong-yan",
    "category": "braise",
    "name": "坛子肉",
    "photo": "/assets/dishes/hsl-05.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 98,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-yan-06",
    "storeId": "zigong-yan",
    "category": "braise",
    "name": "双味脆皮鱼",
    "photo": "/assets/dishes/hsl-06.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 128,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-yan-07",
    "storeId": "zigong-yan",
    "category": "braise",
    "name": "传统回锅肉",
    "photo": "/assets/dishes/hsl-07.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-yan-08",
    "storeId": "zigong-yan",
    "category": "signature",
    "name": "脆皮兔卷",
    "photo": "/assets/dishes/hsl-08.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 58,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "zigong-yan-73",
    "storeId": "zigong-yan",
    "category": "braise",
    "name": "话梅红烧肉",
    "photo": "/assets/dishes/hsl-73.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-yan-74",
    "storeId": "zigong-yan",
    "category": "signature",
    "name": "龙凤呈祥",
    "photo": "/assets/dishes/hsl-74.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 168,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "zigong-yan-75",
    "storeId": "zigong-yan",
    "category": "braise",
    "name": "干烧鹅掌",
    "photo": "/assets/dishes/hsl-75.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 98,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-yan-76",
    "storeId": "zigong-yan",
    "category": "signature",
    "name": "惠灵顿兔肉",
    "photo": "/assets/dishes/hsl-76.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 128,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "zigong-yan-77",
    "storeId": "zigong-yan",
    "category": "braise",
    "name": "本帮红烧肉",
    "photo": "/assets/dishes/hsl-77.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-yan-78",
    "storeId": "zigong-yan",
    "category": "braise",
    "name": "豆豉蒸鱼",
    "photo": "/assets/dishes/hsl-78.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-yan-79",
    "storeId": "zigong-yan",
    "category": "cold_dessert",
    "name": "山珍捞饭",
    "photo": "/assets/dishes/hsl-79.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "zigong-yan-80",
    "storeId": "zigong-yan",
    "category": "signature",
    "name": "宫保鹅肝",
    "photo": "/assets/dishes/hsl-80.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 138,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "zigong-yan-81",
    "storeId": "zigong-yan",
    "category": "signature",
    "name": "菌香安格斯牛肉",
    "photo": "/assets/dishes/hsl-81.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 158,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "zigong-yan-82",
    "storeId": "zigong-yan",
    "category": "signature",
    "name": "妙龄乳鸽",
    "photo": "/assets/dishes/hsl-82.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 78,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "zigong-yan-40",
    "storeId": "zigong-yan",
    "category": "cold_dessert",
    "name": "古法黑芝麻莲子千层糕",
    "photo": "/assets/dishes/hsl-40.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 36,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-44",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "糖醋脆皮鱼",
    "photo": "/assets/dishes/hsl-44.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 118,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-45",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "传统红烧肉",
    "photo": "/assets/dishes/hsl-45.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-46",
    "storeId": "wenjiang-yazhouwan",
    "category": "signature",
    "name": "惠灵顿假鱼海椒兔卷",
    "photo": "/assets/dishes/hsl-46.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 118,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "wenjiang-yazhouwan-47",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "三文鱼姿造刺身",
    "photo": "/assets/dishes/hsl-47.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 168,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-48",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "山珍捞饭",
    "photo": "/assets/dishes/hsl-48.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-49",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "甲鱼烩面筋",
    "photo": "/assets/dishes/hsl-49.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 168,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-50",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "老火靓汤",
    "photo": "/assets/dishes/hsl-50.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 76,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-51",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "生态回锅肉",
    "photo": "/assets/dishes/hsl-51.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-52",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "黎麦鱼",
    "photo": "/assets/dishes/hsl-52.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-53",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "葫芦八宝鸭",
    "photo": "/assets/dishes/hsl-53.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 148,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-16",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "传统回锅肉",
    "photo": "/assets/dishes/hsl-16.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-17",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "蛋炒饭",
    "photo": "/assets/dishes/hsl-17.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 26,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-18",
    "storeId": "wenjiang-yazhouwan",
    "category": "signature",
    "name": "秋葵芥末虾",
    "photo": "/assets/dishes/hsl-18.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 78,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "wenjiang-yazhouwan-19",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "网红款拍黄瓜",
    "photo": "/assets/dishes/hsl-19.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 22,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-20",
    "storeId": "wenjiang-yazhouwan",
    "category": "signature",
    "name": "家常味鲫鱼",
    "photo": "/assets/dishes/hsl-20.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 78,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "wenjiang-yazhouwan-21",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "大安烧牛肉",
    "photo": "/assets/dishes/hsl-21.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 88,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-22",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "桃胶银耳汤",
    "photo": "/assets/dishes/hsl-22.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 28,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-23",
    "storeId": "wenjiang-yazhouwan",
    "category": "wok",
    "name": "家常干锅香辣蟹",
    "photo": "/assets/dishes/hsl-23.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 78,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-yazhouwan-24",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "大蒜烧鳝鱼",
    "photo": "/assets/dishes/hsl-24.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 78,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-25",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "松茸墨鱼鸡汤",
    "photo": "/assets/dishes/hsl-25.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-26",
    "storeId": "wenjiang-yazhouwan",
    "category": "braise",
    "name": "传统糖醋脆皮鱼",
    "photo": "/assets/dishes/hsl-26.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 118,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yazhouwan-27",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "冷吃系列",
    "photo": "/assets/dishes/hsl-27.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-28",
    "storeId": "wenjiang-yazhouwan",
    "category": "wok",
    "name": "自贡小煎系列",
    "photo": "/assets/dishes/hsl-28.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 78,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-yazhouwan-32",
    "storeId": "wenjiang-yazhouwan",
    "category": "cold_dessert",
    "name": "钟水饺",
    "photo": "/assets/dishes/hsl-32.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 24,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yazhouwan-33",
    "storeId": "wenjiang-yazhouwan",
    "category": "signature",
    "name": "桂霸腰果配芥末虾球",
    "photo": "/assets/dishes/hsl-33.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 78,
    "tag": "门店招牌 · 宴席主推",
    "desc": "何世榴匠心演绎，甄选川南时令鲜材与自流井盐提味"
  },
  {
    "id": "wenjiang-yuanzi-54",
    "storeId": "wenjiang-yuanzi",
    "category": "wok",
    "name": "双椒美蛙",
    "photo": "/assets/dishes/hsl-54.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 88,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-yuanzi-55",
    "storeId": "wenjiang-yuanzi",
    "category": "braise",
    "name": "怪味鲈鱼",
    "photo": "/assets/dishes/hsl-55.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 92,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yuanzi-56",
    "storeId": "wenjiang-yuanzi",
    "category": "cold_dessert",
    "name": "樱花鲍芹",
    "photo": "/assets/dishes/hsl-56.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yuanzi-57",
    "storeId": "wenjiang-yuanzi",
    "category": "cold_dessert",
    "name": "红油鸡片",
    "photo": "/assets/dishes/hsl-57.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yuanzi-58",
    "storeId": "wenjiang-yuanzi",
    "category": "wok",
    "name": "京葱爆黄玉参",
    "photo": "/assets/dishes/hsl-58.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 188,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-yuanzi-59",
    "storeId": "wenjiang-yuanzi",
    "category": "braise",
    "name": "石锅酸豆角鱼",
    "photo": "/assets/dishes/hsl-59.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 96,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-yuanzi-60",
    "storeId": "wenjiang-yuanzi",
    "category": "cold_dessert",
    "name": "红油蒜泥大箭鱿",
    "photo": "/assets/dishes/hsl-60.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 78,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-yuanzi-61",
    "storeId": "wenjiang-yuanzi",
    "category": "wok",
    "name": "火爆鲍片",
    "photo": "/assets/dishes/hsl-61.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 128,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-yuanzi-62",
    "storeId": "wenjiang-yuanzi",
    "category": "braise",
    "name": "辣卤甲鱼",
    "photo": "/assets/dishes/hsl-62.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 198,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "wenjiang-shiliujing-63",
    "storeId": "wenjiang-shiliujing",
    "category": "wok",
    "name": "鲜锅兔",
    "photo": "/assets/dishes/hsl-63.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 88,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-shiliujing-64",
    "storeId": "wenjiang-shiliujing",
    "category": "wok",
    "name": "火爆腰花",
    "photo": "/assets/dishes/hsl-64.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 62,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-shiliujing-65",
    "storeId": "wenjiang-shiliujing",
    "category": "wok",
    "name": "葱葱鲫鱼",
    "photo": "/assets/dishes/hsl-65.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 58,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-shiliujing-66",
    "storeId": "wenjiang-shiliujing",
    "category": "wok",
    "name": "火爆兔肚",
    "photo": "/assets/dishes/hsl-66.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 58,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-shiliujing-67",
    "storeId": "wenjiang-shiliujing",
    "category": "cold_dessert",
    "name": "蜂窝土豆",
    "photo": "/assets/dishes/hsl-67.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 28,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-shiliujing-68",
    "storeId": "wenjiang-shiliujing",
    "category": "cold_dessert",
    "name": "豌豆洗手渣",
    "photo": "/assets/dishes/hsl-68.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 38,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-shiliujing-69",
    "storeId": "wenjiang-shiliujing",
    "category": "cold_dessert",
    "name": "冷吃兔面",
    "photo": "/assets/dishes/hsl-69.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 32,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "wenjiang-shiliujing-70",
    "storeId": "wenjiang-shiliujing",
    "category": "wok",
    "name": "仔姜牛肉丝",
    "photo": "/assets/dishes/hsl-70.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 58,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-shiliujing-71",
    "storeId": "wenjiang-shiliujing",
    "category": "wok",
    "name": "仔姜田鸡",
    "photo": "/assets/dishes/hsl-71.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 86,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "wenjiang-shiliujing-72",
    "storeId": "wenjiang-shiliujing",
    "category": "wok",
    "name": "小煎鸭",
    "photo": "/assets/dishes/hsl-72.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 58,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "zigong-shiliujing-83",
    "storeId": "zigong-shiliujing",
    "category": "braise",
    "name": "糖醋排骨",
    "photo": "/assets/dishes/hsl-83.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 58,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-shiliujing-84",
    "storeId": "zigong-shiliujing",
    "category": "wok",
    "name": "仔姜田鸡",
    "photo": "/assets/dishes/hsl-84.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 86,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "zigong-shiliujing-85",
    "storeId": "zigong-shiliujing",
    "category": "wok",
    "name": "火爆脆鳝",
    "photo": "/assets/dishes/hsl-85.jpg",
    "inkImg": "/assets/ink-enso.png",
    "price": 98,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "zigong-shiliujing-86",
    "storeId": "zigong-shiliujing",
    "category": "braise",
    "name": "樱桃红烧肉",
    "photo": "/assets/dishes/hsl-86.jpg",
    "inkImg": "/assets/ink-lotus.png",
    "price": 58,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-shiliujing-87",
    "storeId": "zigong-shiliujing",
    "category": "braise",
    "name": "豆瓣个子鲤鱼",
    "photo": "/assets/dishes/hsl-87.jpg",
    "inkImg": "/assets/ink-lantern.png",
    "price": 58,
    "tag": "古法慢烧 · 味厚醇香",
    "desc": "承袭传统盐帮慢煨与烧制工艺，汁浓味厚回味悠长"
  },
  {
    "id": "zigong-shiliujing-88",
    "storeId": "zigong-shiliujing",
    "category": "wok",
    "name": "火爆腰花",
    "photo": "/assets/dishes/hsl-88.jpg",
    "inkImg": "/assets/ink-mountain.png",
    "price": 62,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "zigong-shiliujing-89",
    "storeId": "zigong-shiliujing",
    "category": "wok",
    "name": "双椒牛肉丝",
    "photo": "/assets/dishes/hsl-89.jpg",
    "inkImg": "/assets/ink-bamboo.png",
    "price": 58,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "zigong-shiliujing-90",
    "storeId": "zigong-shiliujing",
    "category": "wok",
    "name": "火爆兔肚",
    "photo": "/assets/dishes/hsl-90.jpg",
    "inkImg": "/assets/ink-dragon.png",
    "price": 58,
    "tag": "280°C猛火 · 鲜辣急炒",
    "desc": "荣县嫩仔姜配鲜小米辣急火断生，锅气十足鲜嫩弹牙"
  },
  {
    "id": "zigong-shiliujing-91",
    "storeId": "zigong-shiliujing",
    "category": "cold_dessert",
    "name": "卤猪蹄",
    "photo": "/assets/dishes/hsl-91.jpg",
    "inkImg": "/assets/ink-bold.png",
    "price": 58,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  },
  {
    "id": "zigong-shiliujing-92",
    "storeId": "zigong-shiliujing",
    "category": "cold_dessert",
    "name": "小煎面筋肉",
    "photo": "/assets/dishes/hsl-92.jpg",
    "inkImg": "/assets/ink-splash.png",
    "price": 58,
    "tag": "凉碟汤点 · 清鲜解辣",
    "desc": "清鲜爽口或软糯回甘，平衡盐帮宴席的热辣层次"
  }
]
