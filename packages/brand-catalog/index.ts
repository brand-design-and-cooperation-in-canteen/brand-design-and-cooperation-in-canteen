import catalog from './catalog.json' with { type: 'json' };

export type StoreId =
  | 'zigong-yan'
  | 'wenjiang-yazhouwan'
  | 'wenjiang-yuanzi'
  | 'wenjiang-shiliujing'
  | 'zigong-shiliujing';

export type DishCategory = 'signature' | 'wok' | 'braise' | 'cold_dessert';

export interface StoreInfo {
  id: StoreId;
  name: string;
  shortName: string;
  brandLine: string;
  seal: string;
  tableLabel: string;
  city: string;
  welcome: string;
  tagline: string;
  phone?: string;
}

export interface Dish {
  id: string;
  storeId: StoreId;
  category: DishCategory;
  name: string;
  photo: string;
  inkImg: string;
  price: number;
  tag: string;
  desc: string;
  priceVerified: boolean;
}

export const CATALOG_VERSION = catalog.version;
export const OFFICIAL_BRAND_SPEC = catalog.brand;
export const OFFICIAL_STORE_PHONES = catalog.storePhones as Partial<Record<StoreId, string>>;
export const STORES = catalog.stores as StoreInfo[];
export const ALL_DISHES = catalog.dishes as Dish[];
export const VI_TOKENS = catalog.viTokens;

export function getDishesByStore(storeId: StoreId): Dish[] {
  return ALL_DISHES.filter((d) => d.storeId === storeId);
}

export default catalog;
