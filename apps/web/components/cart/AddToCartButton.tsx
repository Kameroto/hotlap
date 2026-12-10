"use client";

import {
  Check,
  LoaderCircle,
  Minus,
  Plus,
  ShoppingCart,
} from "lucide-react";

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

import {
  useProductPurchaseState,
} from "@/hooks/use-product-purchase-state";

import {
  ApiClientError,
} from "@/lib/api/client";
import { getCartUpdateLimit, MAX_CART_UPDATE_QUANTITY } from "@/lib/cart-quantity";

import {
  getProductPurchaseState,
  getMaximumProductAddition,
} from "@/lib/product-purchase-state";

import {
  useCartStore,
} from "@/store/cart-store";

type AddToCartButtonProps = {
  productId: string;
  productName: string;
  stockQuantity: number;
  className?: string;
  quantity?: number | null;
  showQuantityControls?: boolean;
  size?:
    | "default"
    | "sm"
    | "lg";
};

export default function AddToCartButton({
  productId,
  productName,
  stockQuantity,
  quantity = 1,
  showQuantityControls = false,
  className,
  size = "default",
}: AddToCartButtonProps) {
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
  const productIsPending = pendingProductIds.includes(productId);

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
        item.product.id ===
        productId,
    );

  const purchaseState =
    useProductPurchaseState({
      productId,
      stockQuantity,
    });

  const isInCart =
    Boolean(cartItem);

  const cartIsBusy =
    !hasHydrated || isLoading || isReconciling || loadStatus !== "loaded" ||
    productIsPending || actionIsPending || (showQuantityControls && pendingProductIds.length > 0);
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
    const item = state.cart?.items.find((entry) => entry.product.id === productId);
    if (actionIsInFlight.current || !state.hasHydrated || state.loadStatus !== "loaded" ||
        state.isLoading || state.isReconciling || state.pendingProductIds.length > 0 ||
        !item?.isPurchasable || stockQuantity <= 0) return;

    const limit = getCartUpdateLimit(Math.min(stockQuantity, item.product.stockQuantity));
    if (direction === 1 && item.quantity >= limit) return;
    if (direction === -1 && item.quantity > 1 &&
        Math.min(item.quantity - 1, MAX_CART_UPDATE_QUANTITY) > limit) return;

    actionIsInFlight.current = true;
    setActionIsPending(true);
    try {
      if (direction === -1) await state.decreaseQuantity(productId, item.quantity);
      else await state.increaseQuantity(productId, item.quantity);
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
      currentCartState.pendingProductIds.includes(
        productId,
      ) ||
      (showQuantityControls && currentCartState.pendingProductIds.length > 0)
    ) {
      return;
    }

    const currentCartItem =
      currentCartState.cart?.items.find(
        (item) =>
          item.product.id ===
          productId,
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

    const maximum = getMaximumProductAddition(stockQuantity, currentCartItem?.quantity ?? 0);
    if (quantity === null || !Number.isInteger(quantity) || quantity < 1 || quantity > maximum) return;

    actionIsInFlight.current =
      true;
    setActionIsPending(true);

    try {
      const itemWasAdded =
        await addItem(
          productId,
          quantity,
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

            onClick: () => {
              window.location.href =
                "/cart";
            },
          },
        },
      );
    } catch (error) {
      if (showQuantityControls) {
        await recoverCardMutation(error, "Unable to add this product to your cart.");
        return;
      }

      const message =
        error instanceof
        ApiClientError
          ? error.message
          : "Unable to add this product to your cart.";

      toast.error(
        message,
      );
    } finally {
      actionIsInFlight.current =
        false;
      setActionIsPending(false);
    }
  }

  if (showQuantityControls && cartItem && stockQuantity > 0 && cartItem.isPurchasable) {
    const canDecrease = cartItem.quantity === 1 ||
      Math.min(cartItem.quantity - 1, MAX_CART_UPDATE_QUANTITY) <= updateLimit;

    return (
      <div
        role="group"
        aria-label={`Cart quantity controls for ${productName}`}
        aria-busy={actionIsPending || productIsPending}
        className={`grid h-10 grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] gap-1 rounded-lg border border-primary/45 bg-primary/10 ${className ?? ""}`}
      >
        <Button type="button" size="icon" className="-m-px"
          aria-label={`Decrease ${productName} quantity`}
          disabled={!canDecrease}
          aria-disabled={cartIsBusy || !canDecrease}
          onClick={() => void changeCardQuantity(-1)}>
          <Minus aria-hidden="true" />
        </Button>
        <output
          aria-label={`${productName} quantity ${cartItem.quantity}`}
          className="self-center text-center text-sm font-bold text-primary tabular-nums"
        >
          {cartItem.quantity}
        </output>
        <Button type="button" size="icon" className="-m-px"
          aria-label={`Increase ${productName} quantity`}
          disabled={cartItem.quantity >= updateLimit}
          aria-disabled={cartIsBusy || cartItem.quantity >= updateLimit}
          onClick={() => void changeCardQuantity(1)}>
          <Plus aria-hidden="true" />
        </Button>
      </div>
    );
  }

  return (
    <Button
      type="button"
      size={size}
      disabled={
        cartIsBusy ||
        !purchaseState.canAddToCart ||
        quantity === null || !Number.isInteger(quantity) || quantity < 1 ||
        quantity > getMaximumProductAddition(stockQuantity, purchaseState.cartQuantity)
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
      ) : isInCart ? (
        <Check className="h-4 w-4" />
      ) : (
        <ShoppingCart className="h-4 w-4" />
      )}

      {purchaseState.isOutOfStock
        ? "Unavailable"
        : purchaseState.hasReachedStockLimit
          ? "Stock Limit Reached"
          : actionIsPending || productIsPending
            ? "Updating..."
            : isInCart
              ? `In Cart (${cartItem?.quantity ?? 0})`
              : "Add to Cart"}
    </Button>
  );
}
