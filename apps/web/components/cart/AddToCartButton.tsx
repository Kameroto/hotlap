"use client";

import {
  LoaderCircle,
  ShoppingCart,
} from "lucide-react";
import { useRouter } from "next/navigation";

import {
  useRef,
  useState,
} from "react";

import {
  toast,
} from "sonner";

import {
  Button,
} from "@/components/ui/button";

import QuantityStepper from "@/components/ui/QuantityStepper";

import {
  useProductPurchaseState,
} from "@/hooks/use-product-purchase-state";

import {
  ApiClientError,
} from "@/lib/api/client";
import { cartLineKey, getCartUpdateLimit, MAX_CART_UPDATE_QUANTITY } from "@/lib/cart-quantity";

import {
  getProductPurchaseState,
} from "@/lib/product-purchase-state";

import {
  useCartStore,
} from "@/store/cart-store";

type AddToCartButtonProps = {
  productId: string;
  variantId?: string | null | undefined;
  productName: string;
  stockQuantity: number;
  className?: string;
  size?:
    | "default"
    | "sm"
    | "lg";
};

export default function AddToCartButton({
  productId,
  variantId,
  productName,
  stockQuantity,
  className,
  size = "default",
}: AddToCartButtonProps) {
  const key = variantId ?? productId;
  const router = useRouter();
  const actionIsInFlight =
    useRef(false);

  const [
    actionIsPending,
    setActionIsPending,
  ] = useState(false);

  const cart =
    useCartStore(
      (state) =>
        state.cart,
    );

  const hasHydrated =
    useCartStore(
      (state) =>
        state.hasHydrated,
    );

  const isLoading =
    useCartStore(
      (state) =>
        state.isLoading,
    );

  const isReconciling =
    useCartStore(
      (state) =>
        state.isReconciling,
    );

  const pendingProductIds = useCartStore((state) => state.pendingProductIds);
  const productIsPending = pendingProductIds.includes(key);

  const loadStatus =
    useCartStore(
      (state) =>
        state.loadStatus,
    );

  const addItem =
    useCartStore(
      (state) =>
        state.addItem,
    );

  const cartItem =
    cart?.items.find(
      (item) =>
        cartLineKey(item) === key,
    );

  const purchaseState =
    useProductPurchaseState({
      productId: key,
      stockQuantity,
    });

  const cartIsBusy =
    !hasHydrated || isLoading || isReconciling || loadStatus !== "loaded" ||
    actionIsPending || pendingProductIds.length > 0;
  const updateLimit = getCartUpdateLimit(Math.min(stockQuantity, cartItem?.product.stockQuantity ?? stockQuantity));

  async function recoverCardMutation(error: unknown, fallback: string) {
    toast.error(error instanceof ApiClientError ? error.message : fallback);
    try {
      await useCartStore.getState().refreshCart();
    } catch {
      // The shared cart exposes its existing load-error and retry state.
    }
  }

  async function changeCardQuantity(direction: -1 | 1) {
    const state = useCartStore.getState();
    const item = state.cart?.items.find((entry) => cartLineKey(entry) === key);
    if (actionIsInFlight.current || !state.hasHydrated || state.loadStatus !== "loaded" ||
        state.isLoading || state.isReconciling || state.pendingProductIds.length > 0 || !item) return;

    const limit = item.isPurchasable ? getCartUpdateLimit(Math.min(stockQuantity, item.product.stockQuantity)) : 0;
    if (direction === 1 && item.quantity >= limit) return;
    if (direction === -1 && item.quantity > 1 &&
        Math.min(item.quantity - 1, MAX_CART_UPDATE_QUANTITY) > limit) return;

    actionIsInFlight.current = true;
    setActionIsPending(true);
    try {
      if (direction === -1) await state.decreaseQuantity(key, item.quantity);
      else await state.increaseQuantity(key, item.quantity);
    } catch (error) {
      await recoverCardMutation(error, "Unable to update this cart quantity.");
    } finally {
      actionIsInFlight.current = false;
      setActionIsPending(false);
    }
  }

  async function handleAddToCart() {
    if (
      actionIsInFlight.current
    ) {
      return;
    }

    const currentCartState =
      useCartStore.getState();

    if (
      !currentCartState.hasHydrated ||
      currentCartState.isLoading ||
      currentCartState.isReconciling ||
      currentCartState.loadStatus !==
        "loaded" ||
      currentCartState.pendingProductIds.length > 0
    ) {
      return;
    }

    const currentCartItem =
      currentCartState.cart?.items.find(
        (item) =>
          cartLineKey(item) === key,
      );

    const currentPurchaseState =
      getProductPurchaseState({
        stockQuantity,
        cartQuantity:
          currentCartItem?.quantity ??
          0,
      });

    if (
      currentPurchaseState.isOutOfStock
    ) {
      toast.error(
        `${productName} is currently unavailable.`,
      );

      return;
    }

    if (
      currentPurchaseState.hasReachedStockLimit
    ) {
      toast.warning(
        `Only ${stockQuantity} units of ${productName} are available.`,
      );

      return;
    }

    actionIsInFlight.current =
      true;
    setActionIsPending(true);

    try {
      const itemWasAdded =
        await addItem(
          productId,
          1,
          variantId ?? undefined,
        );

      if (!itemWasAdded) {
        return;
      }

      toast.success(
        `${productName} added to your cart.`,
        {
          action: {
            label:
              "View Cart",

            onClick: () => router.push("/cart"),
          },
        },
      );
    } catch (error) {
      await recoverCardMutation(error, "Unable to add this product to your cart.");
    } finally {
      actionIsInFlight.current =
        false;
      setActionIsPending(false);
    }
  }

  if (cartItem) {
    const limit = cartItem.isPurchasable ? updateLimit : 0;
    return (
      <QuantityStepper
        label={`Cart quantity controls for ${productName}`}
        itemName={productName}
        quantity={cartItem.quantity}
        canDecrease={cartItem.quantity === 1 ||
          Math.min(cartItem.quantity - 1, MAX_CART_UPDATE_QUANTITY) <= limit}
        canIncrease={cartItem.quantity < limit}
        busy={cartIsBusy}
        className={className}
        onChange={(direction) => void changeCardQuantity(direction)}
      />
    );
  }

  return (
    <Button
      type="button"
      size={size}
      disabled={
        cartIsBusy ||
        !purchaseState.canAddToCart
      }
      onClick={() => {
        void handleAddToCart();
      }}
      aria-label={`Add ${productName} to cart`}
      aria-busy={
        actionIsPending ||
        productIsPending
      }
      className={
        className
      }
    >
      {actionIsPending || productIsPending ? (
        <LoaderCircle className="h-4 w-4 animate-spin motion-reduce:animate-none" />
      ) : (
        <ShoppingCart className="h-4 w-4" />
      )}

      {purchaseState.isOutOfStock
        ? "Unavailable"
        : purchaseState.hasReachedStockLimit
          ? "Stock Limit Reached"
          : actionIsPending || productIsPending
            ? "Updating..."
            : "Add to Cart"}
    </Button>
  );
}
