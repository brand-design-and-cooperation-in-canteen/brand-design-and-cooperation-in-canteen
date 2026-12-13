import catalog from "../../../../packages/brand-catalog/catalog.json"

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
  phone?: string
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
  priceVerified?: boolean
}

export const STORES: StoreInfo[] = catalog.stores as StoreInfo[]

export const ALL_DISHES: Dish[] = catalog.dishes as Dish[]

export function getDishesByStore(storeId: StoreId): Dish[] {
  return ALL_DISHES.filter((d) => d.storeId === storeId)
}
