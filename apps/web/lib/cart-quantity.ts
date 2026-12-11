import type { ServerCartItem } from "@/lib/api/types";

export const MAX_CART_UPDATE_QUANTITY = 99;

export function getCartUpdateLimit(stock: number) {
  return Math.min(stock, MAX_CART_UPDATE_QUANTITY);
}

export function canUpdateCartQuantity(quantity: number) {
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_CART_UPDATE_QUANTITY;
}

export function cartLineKey(item: ServerCartItem) {
  return item.variantId ?? item.product.id;
}
