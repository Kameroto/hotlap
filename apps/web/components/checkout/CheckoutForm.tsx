"use client";

import { directCheckoutPath } from "@/lib/product-variants";
import Link from "next/link";
import {
  useRouter,
} from "next/navigation";

import {
  AlertTriangle,
  ArrowRight,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  RefreshCw,
  ShoppingBag,
} from "lucide-react";

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  useForm,
  useWatch,
  type FieldError,
  type FieldErrors,
  type UseFormRegister,
} from "react-hook-form";

import {
  zodResolver,
} from "@hookform/resolvers/zod";

import {
  toast,
} from "sonner";

import CheckoutAddressSelector from "@/components/checkout/CheckoutAddressSelector";
import CheckoutOrderSummary from "@/components/checkout/CheckoutOrderSummary";
import ShippingMethodSelector from "@/components/checkout/ShippingMethodSelector";
import Container from "@/components/layout/Container";

import {
  Button,
  buttonVariants,
} from "@/components/ui/button";

import {
  ApiClientError,
  getAccountAddresses,
} from "@/lib/api/client";

import type {
  Address,
  ServerCartItem,
} from "@/lib/api/types";

import {
  createOrder,
  getDirectCheckoutQuote,
  getPaymentOptions,
} from "@/lib/api/orders";

import {
  fingerprintCheckout,
  readCheckoutAttempt,
  saveCheckoutAttempt,
  type CheckoutAttempt,
} from "@/lib/checkout-attempt";

import {
  checkoutSchema,
  type CheckoutFormValues,
} from "@/lib/checkout-schema";

import {
  getShippingMethod,
  type ShippingMethodId,
} from "@/lib/shipping";

import {
  cn,
} from "@/lib/utils";

import {
  useAuthStore,
} from "@/store/auth-store";

import {
  useCartStore,
} from "@/store/cart-store";

import type { CreateOrderRequest, DirectCheckoutQuote, DirectQuoteRequest } from "@/types/order";

import type {
  Product,
} from "@/types/product";

const indianStates = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Puducherry",
];

const inputClassName =
  "mt-2 h-11 w-full rounded-xl border border-white/10 bg-black/20 px-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none";

const textareaClassName =
  "mt-2 min-h-28 w-full resize-y rounded-xl border border-white/10 bg-black/20 px-3 py-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none";

type CheckoutFormProps = {
  directCheckoutRequested?: boolean;
  directProduct?: Product | null;
};

type AddressLoadStatus =
  | "idle"
  | "loading"
  | "loaded"
  | "error";

type DirectQuoteSelection = Omit<DirectQuoteRequest, "productId" | "variantId">;

type DirectQuoteResult = {
  selection: DirectQuoteSelection;
  userId: string;
} & ({ quote: DirectCheckoutQuote; error?: never } | { quote?: never; error: string });

type SubmissionFeedback = {
  type: "error" | "success";
  message: string;
} | null;

export default function CheckoutForm({
  directCheckoutRequested = false,
  directProduct = null,
}: CheckoutFormProps) {
  const router = useRouter();
  const [onlineAvailable, setOnlineAvailable] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<CreateOrderRequest["paymentMethod"]>("CASH_ON_DELIVERY");

  const user = useAuthStore(
    (state) => state.user,
  );

  const authStatus = useAuthStore(
    (state) => state.status,
  );

  const cart = useCartStore(
    (state) => state.cart,
  );

  const cartLoadStatus =
    useCartStore(
      (state) =>
        state.loadStatus,
    );

  const cartLoadError =
    useCartStore(
      (state) =>
        state.loadError,
    );

  const cartIsLoading =
    useCartStore(
      (state) =>
        state.isLoading,
    );

  const cartIsReconciling =
    useCartStore(
      (state) =>
        state.isReconciling,
    );

  const cartItemMutationIsPending =
    useCartStore(
      (state) =>
        state.pendingProductIds.length >
        0,
    );

  const refreshCart =
    useCartStore(
      (state) =>
        state.refreshCart,
    );

  const [
    selectedShippingMethod,
    setSelectedShippingMethod,
  ] = useState<ShippingMethodId>(
    "standard",
  );

  const [addresses, setAddresses] =
    useState<Address[]>([]);

  const [
    addressLoadStatus,
    setAddressLoadStatus,
  ] = useState<AddressLoadStatus>(
    "loading",
  );

  const [
    addressLoadError,
    setAddressLoadError,
  ] = useState<string | null>(
    null,
  );

  const [
    addressRequestVersion,
    setAddressRequestVersion,
  ] = useState(0);

  const [
    submissionFeedback,
    setSubmissionFeedback,
  ] = useState<SubmissionFeedback>(
    null,
  );

  const [
    submissionIsPending,
    setSubmissionIsPending,
  ] = useState(false);

  const submissionIsInFlight =
    useRef(false);

  const checkoutAttempt = useRef<{ userId: string; attempt: CheckoutAttempt } | null>(null);

  const userId = authStatus === "authenticated" ? user?.id : undefined;
  const directProductId = directCheckoutRequested ? directProduct?.id : undefined;
  const directVariantId = directProduct?.selectedVariantId ?? undefined;
  const [directSelection, setDirectSelection] = useState<DirectQuoteSelection>({ quantity: 1 });
  const [directResult, setDirectResult] = useState<DirectQuoteResult | null>(null);
  const quoteChangeIsInFlight = useRef(false);
  const [directAttemptState, setDirectAttemptState] = useState<{ userId: string; attempt: CheckoutAttempt | null } | null>(null);
  const directAttemptIsReady = Boolean(userId && directAttemptState?.userId === userId);
  const pendingDirectAttempt = directAttemptIsReady ? directAttemptState?.attempt ?? null : null;
  const pendingDirect = pendingDirectAttempt?.direct;
  const pendingForAnotherProduct = Boolean(pendingDirect && (
    pendingDirect.purchase.productId !== directProductId || pendingDirect.purchase.variantId !== directVariantId
  ));

  useEffect(() => {
    if (!userId || !directProductId) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        const inMemory = checkoutAttempt.current;
        setDirectAttemptState({
          userId,
          attempt: inMemory?.userId === userId ? inMemory.attempt : readCheckoutAttempt(userId),
        });
      }
    });
    return () => { active = false; };
  }, [directProductId, userId]);

  useEffect(() => {
    if (!userId || !directProductId || !directAttemptIsReady || pendingDirectAttempt) return;
    const controller = new AbortController();
    void getDirectCheckoutQuote({ productId: directProductId, variantId: directVariantId, ...directSelection }, controller.signal)
      .then((quote) => {
        if (!controller.signal.aborted) setDirectResult({ selection: directSelection, userId, quote });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setDirectResult({
          selection: directSelection, userId,
          error: getErrorMessage(error, "Unable to refresh the order summary."),
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) quoteChangeIsInFlight.current = false;
      });
    return () => {
      controller.abort();
      quoteChangeIsInFlight.current = false;
    };
  }, [directProductId, directVariantId, directSelection, userId, directAttemptIsReady, pendingDirectAttempt]);

  const submissionFeedbackReference =
    useRef<HTMLDivElement>(null);

  const addressSelectionWasTouched =
    useRef(false);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    getFieldState,

    formState: {
      errors,
      isSubmitting,
    },
  } = useForm<CheckoutFormValues>({
    resolver: zodResolver(
      checkoutSchema,
    ),

    defaultValues: {
      email: "",
      addressMode: "manual",
      addressId: null,
      phone: "",
      firstName: "",
      lastName: "",
      addressLine1: "",
      addressLine2: "",
      city: "",
      state: "",
      postalCode: "",
      shippingMethod: "standard",
      orderNotes: "",
      confirmOrderDetails: false,
    },
  });

  useEffect(() => {
    if (authStatus !== "authenticated") return;
    const controller = new AbortController();
    void getPaymentOptions(controller.signal).then(({ online }) => {
      if (!controller.signal.aborted) setOnlineAvailable(online);
    }).catch(() => {});
    return () => controller.abort();
  }, [authStatus]);

  const addressMode = useWatch({
    control,
    name: "addressMode",
  });

  const selectedAddressId =
    useWatch({
      control,
      name: "addressId",
    });

  useEffect(() => {
    if (!user) {
      return;
    }

    setValue("email", user.email);

    if (
      !getFieldState(
        "firstName",
      ).isDirty
    ) {
      setValue(
        "firstName",
        user.firstName,
      );
    }

    if (
      !getFieldState(
        "lastName",
      ).isDirty
    ) {
      setValue(
        "lastName",
        user.lastName,
      );
    }

    if (
      user.phone &&
      !getFieldState(
        "phone",
      ).isDirty
    ) {
      setValue(
        "phone",
        user.phone,
      );
    }
  }, [
    getFieldState,
    setValue,
    user,
  ]);

  useEffect(() => {
    if (
      authStatus !==
      "authenticated"
    ) {
      return;
    }

    let requestIsActive = true;

    void getAccountAddresses()
      .then((response) => {
        if (!requestIsActive) {
          return;
        }

        setAddresses(
          response.addresses,
        );
        setAddressLoadStatus(
          "loaded",
        );

        if (
          addressSelectionWasTouched.current
        ) {
          return;
        }

        const preferredAddress =
          response.addresses.find(
            (address) =>
              address.isDefault,
          ) ?? response.addresses[0];

        if (preferredAddress) {
          setValue(
            "addressMode",
            "saved",
          );
          setValue(
            "addressId",
            preferredAddress.id,
          );
          return;
        }

        setValue(
          "addressMode",
          "manual",
        );
        setValue(
          "addressId",
          null,
        );
      })
      .catch((error: unknown) => {
        if (!requestIsActive) {
          return;
        }

        setAddresses([]);
        setAddressLoadStatus(
          "error",
        );
        setAddressLoadError(
          getErrorMessage(
            error,
            "Unable to load your saved addresses.",
          ),
        );

        if (
          !addressSelectionWasTouched.current
        ) {
          setValue(
            "addressMode",
            "manual",
          );
          setValue(
            "addressId",
            null,
          );

          addressSelectionWasTouched.current =
            true;
        }
      });

    return () => {
      requestIsActive = false;
    };
  }, [
    addressRequestVersion,
    authStatus,
    setValue,
  ]);

  const directCheckoutIsValid =
    directCheckoutRequested &&
    directProduct !== null;

  if (
    directCheckoutRequested &&
    !directCheckoutIsValid
  ) {
    return (
      <CheckoutStateShell
        icon={
          <ShoppingBag className="size-6" />
        }
        title="Product unavailable"
        description="This direct checkout link is invalid or the selected product is no longer available. Your cart has not been changed."
      >
        <Link
          href="/products"
          className={cn(
            buttonVariants({
              size: "lg",
            }),
            "mt-7",
          )}
        >
          Browse Products
          <ArrowRight className="size-4" />
        </Link>
        <Link href="/account/orders" className={cn(buttonVariants({ variant: "ghost" }), "mt-7")}>
          View Order History
        </Link>
      </CheckoutStateShell>
    );
  }

  if (
    authStatus === "idle" ||
    authStatus === "loading"
  ) {
    return <CheckoutLoadingState />;
  }

  if (
    !user ||
    authStatus !== "authenticated"
  ) {
    const loginDestination =
      directCheckoutIsValid
        ? `/login?next=${encodeURIComponent(
            directCheckoutPath(directProduct.slug, directVariantId),
          )}`
        : "/login?next=%2Fcheckout";

    return (
      <CheckoutStateShell
        icon={
          <LogIn className="size-6" />
        }
        title="Sign in to checkout"
        description="HotLap checkout requires an account so your order and delivery information remain connected to you."
      >
        <Link
          href={loginDestination}
          className={cn(
            buttonVariants({
              size: "lg",
            }),
            "mt-7",
          )}
        >
          Sign In
          <ArrowRight className="size-4" />
        </Link>
      </CheckoutStateShell>
    );
  }

  const normalCartIsLoading =
    !directCheckoutIsValid &&
    (
      cartLoadStatus === "idle" ||
      cartLoadStatus === "loading" ||
      cartIsLoading ||
      cartIsReconciling
    );

  if (normalCartIsLoading) {
    return <CheckoutLoadingState />;
  }

  if (
    !directCheckoutIsValid &&
    cartLoadStatus === "error"
  ) {
    return (
      <CheckoutStateShell
        icon={
          <AlertTriangle className="size-6" />
        }
        title="Your cart needs to be refreshed"
        description={`${cartLoadError ?? "Unable to confirm your current cart."} Your last confirmed cart has not been discarded.`}
      >
        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <Button
            type="button"
            size="lg"
            disabled={cartIsLoading}
            onClick={() => {
              void refreshCart().catch(
                (error: unknown) => {
                  toast.error(
                    getErrorMessage(
                      error,
                      "Unable to refresh your cart.",
                    ),
                  );
                },
              );
            }}
          >
            {cartIsLoading ? (
              <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            Retry
          </Button>
          <Link
            href="/cart"
            className={cn(
              buttonVariants({
                variant: "outline",
                size: "lg",
              }),
              "border-white/12",
            )}
          >
            Return to Cart
          </Link>
        </div>
      </CheckoutStateShell>
    );
  }

  if (
    !directCheckoutIsValid &&
    (!cart || cart.items.length === 0)
  ) {
    return (
      <CheckoutStateShell
        icon={
          <ShoppingBag className="size-6" />
        }
        title="Your cart is empty"
        description="Add products to your cart before starting normal checkout. If an order response was interrupted, check your order history."
      >
        <Link
          href="/products"
          className={cn(
            buttonVariants({
              size: "lg",
            }),
            "mt-7",
          )}
        >
          Browse Products
          <ArrowRight className="size-4" />
        </Link>
        <Link href="/account/orders" className={cn(buttonVariants({ variant: "ghost" }), "mt-7")}>
          View Order History
        </Link>
      </CheckoutStateShell>
    );
  }

  if (
    !directCheckoutIsValid &&
    cart?.coupon?.isValid ===
      false
  ) {
    return (
      <CheckoutStateShell
        icon={
          <AlertTriangle className="size-6" />
        }
        title="Your coupon needs attention"
        description={`${cart.coupon.message} Remove or resolve the coupon in your cart before checkout. The coupon has not been removed automatically.`}
      >
        <Link
          href="/cart"
          className={cn(
            buttonVariants({
              size: "lg",
            }),
            "mt-7",
          )}
        >
          Return to Cart
          <ArrowRight className="size-4" />
        </Link>
      </CheckoutStateShell>
    );
  }

  const invalidCartItems =
    directCheckoutIsValid
      ? []
      : cart?.items.filter(
          itemHasCheckoutConflict,
        ) ?? [];

  if (invalidCartItems.length > 0) {
    return (
      <CheckoutStateShell
        icon={
          <AlertTriangle className="size-6" />
        }
        title="Your cart needs attention"
        description={`${invalidCartItems.length} ${invalidCartItems.length === 1 ? "item has" : "items have"} an availability conflict. Resolve the cart before checkout; quantities have not been changed automatically.`}
      >
        <Link
          href="/cart"
          className={cn(
            buttonVariants({
              size: "lg",
            }),
            "mt-7",
          )}
        >
          Return to Cart
          <ArrowRight className="size-4" />
        </Link>
      </CheckoutStateShell>
    );
  }

  const currentDirectResult = directResult?.selection === directSelection && directResult.userId === user.id
    ? directResult : null;
  const currentDirectQuote = currentDirectResult?.quote;
  const directQuote = pendingDirect && !pendingForAnotherProduct ? pendingDirect.quote : currentDirectQuote;
  const directQuoteIsLoading = directCheckoutIsValid && (!directAttemptIsReady || (!pendingDirectAttempt && !currentDirectResult));
  const directQuantity = directQuote?.quantity ?? directSelection.quantity;
  const directStock = directQuote?.stockQuantity ?? 0;
  const directError = currentDirectResult?.error ?? (directQuote && (
    directStock === 0 ? "This product is sold out."
      : directQuote.quantity < directSelection.quantity
        ? `Only ${directStock} available. Review your updated quantity.`
        : undefined
  ));
  const shippingSelection = pendingDirect && !pendingForAnotherProduct
    ? pendingDirect.shippingMethod === "EXPRESS" ? "express" : "standard"
    : selectedShippingMethod;
  const checkoutPaymentMethod = pendingDirect && !pendingForAnotherProduct ? pendingDirect.paymentMethod : paymentMethod;

  const checkoutItems: ServerCartItem[] = directCheckoutIsValid ? [{
    id: `direct-${directVariantId ?? directProduct.id}`,
    variantId: directVariantId ?? null,
    quantity: directQuantity,
    lineTotal: directQuote?.subtotal ?? 0,
    isPurchasable: directStock > 0,
    product: directProduct,
  }] : cart?.items ?? [];

  const checkoutSubtotal = directCheckoutIsValid ? directQuote?.subtotal ?? 0 : cart?.subtotal ?? 0;
  const checkoutDiscountAmount = directCheckoutIsValid ? directQuote?.discountAmount ?? 0 : cart?.discountAmount ?? 0;
  const checkoutPromotionCode = directCheckoutIsValid
    ? directQuote?.coupon?.code ?? null
    : cart?.coupon?.isValid ? cart.coupon.code : null;

  const shippingMethod = getShippingMethod(shippingSelection, checkoutSubtotal);
  const quotedShipping = directQuote?.shipping[shippingSelection === "express" ? "EXPRESS" : "STANDARD"];
  const shippingCost = quotedShipping?.cost ?? shippingMethod.cost;
  const total = quotedShipping?.total ?? (cart?.totalBeforeShipping ?? checkoutSubtotal) + shippingCost;

  const checkoutInitializationIsPending =
    addressLoadStatus === "idle" ||
    addressLoadStatus === "loading" ||
    (directCheckoutIsValid
      ? pendingForAnotherProduct || (!pendingDirectAttempt && (
          directQuoteIsLoading || !currentDirectQuote || directStock === 0 || currentDirectQuote.coupon?.isValid === false
        ))
      : cartItemMutationIsPending);

  function pendingAttempt() {
    return checkoutAttempt.current?.userId === user?.id
      ? checkoutAttempt.current?.attempt
      : user && readCheckoutAttempt(user.id);
  }

  function updateDirectSelection(next: DirectQuoteSelection) {
    if (quoteChangeIsInFlight.current || submissionIsInFlight.current || isSubmitting ||
        !directAttemptIsReady || pendingAttempt()) return;
    quoteChangeIsInFlight.current = true;
    setSubmissionFeedback(null);
    setValue("confirmOrderDetails", false);
    setDirectSelection(next);
  }

  const checkoutSubmissionIsPending =
    isSubmitting ||
    submissionIsPending;

  async function submitCheckout(
    values: CheckoutFormValues,
  ): Promise<void> {
    if (
      !user || submissionIsInFlight.current
    ) {
      return;
    }

    submissionIsInFlight.current =
      true;
    setSubmissionIsPending(true);
    setSubmissionFeedback(null);

    let startedNewAttempt = false;
    let attemptWasSent = false;
    let orderWasAccepted = false;
    try {
      const pending = pendingAttempt();
      const resumedDirect = directCheckoutIsValid ? pending?.direct : undefined;
      let purchase: CreateOrderRequest["directPurchase"];
      let reviewedQuote: DirectCheckoutQuote | undefined;
      if (directCheckoutIsValid) {
        if (!directAttemptIsReady || quoteChangeIsInFlight.current || pendingForAnotherProduct) return;
        if (pending) {
          // A replay must reach the existing claim even if that order consumed the remaining stock.
          purchase = resumedDirect?.purchase ?? { productId: directProduct.id, variantId: directVariantId, quantity: 1 };
        } else {
          if (!currentDirectQuote || directStock <= 0 || currentDirectQuote.coupon?.isValid === false) return;
          const selection = { quantity: currentDirectQuote.quantity, couponCode: directSelection.couponCode };
          try {
            reviewedQuote = await getDirectCheckoutQuote({ productId: directProduct.id, variantId: directVariantId, ...selection });
          } catch (error) {
            setDirectResult({
              selection: directSelection, userId: user.id,
              error: getErrorMessage(error, "Unable to refresh the order summary."),
            });
            setValue("confirmOrderDetails", false);
            throw error;
          }
          if (useAuthStore.getState().user?.id !== user.id) return;
          setDirectResult({ selection: directSelection, userId: user.id, quote: reviewedQuote });
          if (!reviewedQuote.stockQuantity || reviewedQuote.quoteToken !== currentDirectQuote.quoteToken) {
            setValue("confirmOrderDetails", false);
            throw new ApiClientError({
              statusCode: 409,
              code: "DIRECT_QUOTE_CHANGED",
              message: "Stock or pricing changed. Review the updated order summary before placing your order.",
            });
          }
          purchase = { productId: directProduct.id, variantId: directVariantId, ...selection, quoteToken: reviewedQuote.quoteToken };
        }
      }

      const usesSavedAddress = values.addressMode === "saved" && values.addressId !== null;
      const cartQuoteToken = directCheckoutIsValid ? undefined : pending ? pending.cartQuoteToken : cart?.checkoutQuoteToken;
      const request: CreateOrderRequest = {
        directPurchase: purchase,
        ...(cartQuoteToken ? { cartQuoteToken } : {}),

        addressId: usesSavedAddress
          ? values.addressId
          : null,

        deliveryAddress:
          usesSavedAddress
            ? undefined
            : {
                recipientName:
                  `${values.firstName.trim()} ${values.lastName.trim()}`,
                phone:
                  values.phone.trim(),
                addressLine1:
                  values.addressLine1.trim(),
                addressLine2:
                  values.addressLine2?.trim() ||
                  null,
                city:
                  values.city.trim(),
                state:
                  values.state.trim(),
                postalCode:
                  values.postalCode.trim(),
                country: "India",
              },

        shippingMethod: resumedDirect?.shippingMethod ??
          (values.shippingMethod === "express" ? "EXPRESS" : "STANDARD"),

        paymentMethod: resumedDirect?.paymentMethod ?? paymentMethod,

        notes:
          values.orderNotes?.trim() ||
          null,
      };

      const fingerprint = await fingerprintCheckout(request);
      if (useAuthStore.getState().user?.id !== user.id) {
        throw new ApiClientError({
          statusCode: 401,
          code: "CHECKOUT_SESSION_CHANGED",
          message: "Your checkout session changed. Sign in and review your order details.",
        });
      }
      if (pendingAttempt()?.key !== pending?.key || (pending && pending.fingerprint !== fingerprint)) {
        throw new ApiClientError({
          statusCode: 409,
          code: "UNRESOLVED_CHECKOUT_ATTEMPT",
          message: "An earlier order attempt is unresolved. Retry with the original details or check your order history.",
        });
      }

      const attempt: CheckoutAttempt = pending ?? {
        key: crypto.randomUUID(),
        fingerprint,
        ...(cartQuoteToken ? { cartQuoteToken } : {}),
        direct: purchase && reviewedQuote ? {
          purchase, quote: reviewedQuote, shippingMethod: request.shippingMethod, paymentMethod: request.paymentMethod,
        } : undefined,
      };
      startedNewAttempt = !pending;
      checkoutAttempt.current = { userId: user.id, attempt };
      saveCheckoutAttempt(user.id, attempt);
      if (directCheckoutIsValid) setDirectAttemptState({ userId: user.id, attempt });
      attemptWasSent = true;
      const response = await createOrder(request, attempt.key);
      orderWasAccepted = true;

      checkoutAttempt.current = null;
      saveCheckoutAttempt(user.id, null);
      if (request.paymentMethod === "ONLINE") {
        if (!directCheckoutIsValid) void refreshCart().catch(() => {});
        router.push(`/account/orders/${response.order.id}`);
        return;
      }

      const successMessage = `Order ${response.order.orderNumber} placed successfully.`;
      setSubmissionFeedback({
        type: "success",
        message: successMessage,
      });
      toast.success(successMessage);

      if (!directCheckoutIsValid) {
        void refreshCart().catch(
          (error: unknown) => {
            console.error(
              "Post-order cart refresh failed:",
              error,
            );
          },
        );
      }

      let confirmationMarker:
        | string
        | null = null;

      try {
        confirmationMarker =
          window.crypto.randomUUID();

        window.sessionStorage.setItem(
          "hotlap-order-confirmation",
          confirmationMarker,
        );
      } catch {
        confirmationMarker = null;
      }

      const orderDestination =
        `/account/orders/${response.order.orderNumber}`;

      router.push(
        confirmationMarker
          ? `${orderDestination}?placed=${encodeURIComponent(
              confirmationMarker,
            )}`
          : orderDestination,
      );
    } catch (error) {
      // These business rejections follow a successful claim and rollback,
      // so there was no committed order for this key when the claim was made.
      if (attemptWasSent && error instanceof ApiClientError && (
        [
          "DELIVERY_ADDRESS_REQUIRED", "ADDRESS_NOT_FOUND", "EMPTY_CART",
          "INSUFFICIENT_STOCK", "PRODUCT_UNAVAILABLE", "CART_COUPON_INVALID", "CART_QUOTE_CHANGED",
          "DIRECT_COUPON_INVALID", "DIRECT_QUOTE_CHANGED", "DIRECT_TOTAL_OUT_OF_RANGE",
        ].includes(error.code) ||
        (startedNewAttempt && [
          "INVALID_ORDER_INFORMATION", "INVALID_IDEMPOTENCY_KEY", "ONLINE_PAYMENT_UNAVAILABLE", "ONLINE_PAYMENT_MINIMUM",
          "CHECKOUT_RETRY_REQUIRED",
        ].includes(error.code))
      )) {
        checkoutAttempt.current = null;
        saveCheckoutAttempt(user.id, null);
        if (directCheckoutIsValid) {
          setDirectAttemptState({ userId: user.id, attempt: null });
          setDirectSelection({ quantity: directQuantity, couponCode: pendingDirect?.purchase.couponCode ?? directSelection.couponCode });
          setValue("confirmOrderDetails", false);
        } else if (error.code === "CART_QUOTE_CHANGED") {
          setValue("confirmOrderDetails", false);
          void refreshCart().catch(() => {});
        }
      }

      const message = getErrorMessage(
        error,
        "Unable to place your order.",
      );

      setSubmissionFeedback({
        type: "error",
        message,
      });
      toast.error(message);

      requestAnimationFrame(() => {
        submissionFeedbackReference.current?.focus();
      });

      if (
        error instanceof
          ApiClientError &&
        error.code ===
          "ADDRESS_NOT_FOUND"
      ) {
        addressSelectionWasTouched.current =
          true;
        setValue(
          "addressMode",
          "manual",
        );
        setValue(
          "addressId",
          null,
        );
        setAddressLoadStatus(
          "loading",
        );
        setAddressLoadError(null);
        setAddressRequestVersion(
          (version) =>
            version + 1,
        );
      }

      if (
        !directCheckoutIsValid &&
        error instanceof
          ApiClientError &&
        [
          "INSUFFICIENT_STOCK",
          "PRODUCT_UNAVAILABLE",
          "CART_COUPON_INVALID",
          "EMPTY_CART",
          "CHECKOUT_RETRY_REQUIRED",
        ].includes(error.code)
      ) {
        await refreshCart().catch(
          () => undefined,
        );
      }
    } finally {
      if (!orderWasAccepted) {
        submissionIsInFlight.current = false;
        setSubmissionIsPending(false);
      }
    }
  }

  return (
    <Container>
      <div className="relative">
        <div className="mb-10">
          <p className="hotlap-kicker">
            Secure Checkout
          </p>
          <h1 className="hotlap-heading mt-4 text-4xl text-foreground sm:text-5xl">
            Complete Your Order.
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            Confirm your account, delivery, shipping, and order information before placing the order.
          </p>
        </div>

        {submissionFeedback && (
          <div
            ref={
              submissionFeedbackReference
            }
            tabIndex={-1}
            role={
              submissionFeedback.type ===
              "error"
                ? "alert"
                : "status"
            }
            className={cn(
              "mb-6 flex gap-3 rounded-2xl border p-4 text-sm leading-6",
              submissionFeedback.type ===
                "error"
                ? "border-destructive/30 bg-destructive/[0.07] text-foreground"
                : "border-emerald-400/25 bg-emerald-400/[0.06] text-foreground",
            )}
          >
            {submissionFeedback.type ===
            "error" ? (
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" />
            ) : (
              <LockKeyhole className="mt-0.5 size-5 shrink-0 text-emerald-400" />
            )}
            <p>{submissionFeedback.message}</p>
          </div>
        )}

        {directCheckoutIsValid && pendingDirectAttempt && (
          <p role="status" className="mb-6 rounded-xl border border-primary/30 p-4 text-sm">
            An earlier checkout is unresolved. Retry with the original delivery details or{" "}
            <Link href="/account/orders" className="font-semibold text-primary underline">view Order History</Link>.
          </p>
        )}

        <form
          onSubmit={(event) => {
            if (
              submissionIsInFlight.current
            ) {
              event.preventDefault();
              return;
            }

            void handleSubmit(
              submitCheckout,
            )(event);
          }}
          noValidate
          aria-busy={
            checkoutSubmissionIsPending
          }
        >
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] xl:gap-10">
            <div className="space-y-6">
              <section className="rounded-2xl border border-white/10 bg-[#101316] p-5 shadow-[0_16px_45px_rgba(0,0,0,0.2)] sm:p-6">
                <p className="hotlap-kicker">
                  Account
                </p>
                <h2 className="mt-3 text-2xl font-bold tracking-tight text-foreground">
                  Contact Information
                </h2>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  Order updates use the email associated with your authenticated HotLap account.
                </p>

                <div className="mt-6">
                  <label
                    htmlFor="checkout-email"
                    className="text-sm font-semibold text-foreground"
                  >
                    Account email
                  </label>
                  <input
                    id="checkout-email"
                    type="email"
                    readOnly
                    aria-readonly="true"
                    aria-describedby="checkout-email-description"
                    autoComplete="email"
                    className={cn(
                      inputClassName,
                      "cursor-default opacity-80",
                    )}
                    {...register("email")}
                  />
                  <p
                    id="checkout-email-description"
                    className="hotlap-supporting-text mt-2 leading-5 text-muted-foreground"
                  >
                    Checkout uses this authenticated account email for the order.
                  </p>
                </div>
              </section>

              <CheckoutAddressSelector
                addresses={addresses}
                selectedAddressId={
                  selectedAddressId
                }
                manualAddressIsSelected={
                  addressMode ===
                  "manual"
                }
                isLoading={
                  addressLoadStatus ===
                  "loading"
                }
                error={addressLoadError}
                selectionError={
                  errors.addressId
                    ?.message
                }
                onSelectAddress={(addressId) => {
                  addressSelectionWasTouched.current =
                    true;
                  setValue(
                    "addressMode",
                    "saved",
                    {
                      shouldValidate: true,
                    },
                  );
                  setValue(
                    "addressId",
                    addressId,
                    {
                      shouldValidate: true,
                    },
                  );
                }}
                onSelectManualAddress={() => {
                  addressSelectionWasTouched.current =
                    true;
                  setValue(
                    "addressMode",
                    "manual",
                    {
                      shouldValidate: true,
                    },
                  );
                  setValue(
                    "addressId",
                    null,
                    {
                      shouldValidate: true,
                    },
                  );
                }}
                onRetry={() => {
                  setAddressLoadStatus(
                    "loading",
                  );
                  setAddressLoadError(
                    null,
                  );
                  setAddressRequestVersion(
                    (version) =>
                      version + 1,
                  );
                }}
              />

              {addressMode === "manual" &&
                addressLoadStatus !==
                  "loading" && (
                  <ManualAddressFields
                    register={register}
                    errors={errors}
                  />
                )}

              <ShippingMethodSelector
                subtotal={
                  checkoutSubtotal
                }
                costs={directQuote && {
                  standard: directQuote.shipping.STANDARD.cost,
                  express: directQuote.shipping.EXPRESS.cost,
                }}
                disabled={directCheckoutIsValid && (checkoutSubmissionIsPending || Boolean(pendingDirect))}
                selectedMethod={shippingSelection}
                onMethodChange={
                  setSelectedShippingMethod
                }
                register={register}
                error={
                  errors.shippingMethod
                }
              />

              <section className="rounded-2xl border border-white/10 bg-[#101316] p-5 shadow-[0_16px_45px_rgba(0,0,0,0.2)] sm:p-6">
                <label
                  htmlFor="checkout-notes"
                  className="text-xl font-bold tracking-tight text-foreground"
                >
                  Order Notes
                  <span className="hotlap-supporting-text ml-2 font-normal text-muted-foreground">
                    Optional
                  </span>
                </label>
                <p
                  id="checkout-notes-description"
                  className="mt-2 text-sm leading-6 text-muted-foreground"
                >
                  Add relevant instructions for this order without including sensitive information.
                </p>
                <textarea
                  id="checkout-notes"
                  aria-invalid={
                    Boolean(
                      errors.orderNotes,
                    )
                  }
                  aria-describedby={
                    errors.orderNotes
                      ? "checkout-notes-description checkout-notes-error"
                      : "checkout-notes-description"
                  }
                  className={
                    textareaClassName
                  }
                  {...register(
                    "orderNotes",
                  )}
                />
                <FieldErrorMessage
                  id="checkout-notes-error"
                  error={
                    errors.orderNotes
                  }
                />
              </section>
            </div>

            <CheckoutOrderSummary
              onlineAvailable={onlineAvailable || checkoutPaymentMethod === "ONLINE"}
              paymentMethod={checkoutPaymentMethod}
              onPaymentMethodChange={setPaymentMethod}
              items={checkoutItems}
              subtotal={
                checkoutSubtotal
              }
              discountAmount={
                checkoutDiscountAmount
              }
              promotionCode={
                checkoutPromotionCode
              }
              shippingCost={
                shippingCost
              }
              total={total}
              register={register}
              confirmationError={
                errors.confirmOrderDetails
              }
              isSubmitting={
                checkoutSubmissionIsPending
              }
              direct={directCheckoutIsValid ? {
                quantity: directQuantity,
                stock: directStock,
                loading: directQuoteIsLoading,
                quoted: Boolean(directQuote),
                locked: Boolean(pendingDirectAttempt),
                issue: pendingDirectAttempt ? undefined : directError,
                coupon: directQuote?.coupon ?? null,
                onQuantityChange: (direction) => {
                  const quantity = directQuantity + direction;
                  if (quantity >= 1 && (direction === -1 || quantity <= directStock)) {
                    updateDirectSelection({ ...directSelection, quantity });
                  }
                },
                onCouponChange: (code) => updateDirectSelection({
                  quantity: directQuantity, couponCode: code?.trim().toUpperCase(),
                }),
                onRetry: () => updateDirectSelection({ ...directSelection }),
              } : undefined}
              isDisabled={
                checkoutInitializationIsPending
              }
            />
          </div>
        </form>
      </div>
    </Container>
  );
}

function ManualAddressFields({
  register,
  errors,
}: {
  register:
    UseFormRegister<CheckoutFormValues>;
  errors: FieldErrors<CheckoutFormValues>;
}) {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#101316] p-5 shadow-[0_16px_45px_rgba(0,0,0,0.2)] sm:p-6">
      <p className="hotlap-kicker">
        New Address
      </p>
      <h2 className="mt-3 text-2xl font-bold tracking-tight text-foreground">
        Enter Delivery Details
      </h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        Required fields are marked with an asterisk. This address is used for this order only.
      </p>

      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        <CheckoutField
          id="checkout-first-name"
          label="First name"
          required
          error={errors.firstName}
        >
          <input
            id="checkout-first-name"
            required
            autoComplete="given-name"
            aria-invalid={
              Boolean(errors.firstName)
            }
            aria-describedby={
              errors.firstName
                ? "checkout-first-name-error"
                : undefined
            }
            className={inputClassName}
            {...register("firstName")}
          />
        </CheckoutField>

        <CheckoutField
          id="checkout-last-name"
          label="Last name"
          required
          error={errors.lastName}
        >
          <input
            id="checkout-last-name"
            required
            autoComplete="family-name"
            aria-invalid={
              Boolean(errors.lastName)
            }
            aria-describedby={
              errors.lastName
                ? "checkout-last-name-error"
                : undefined
            }
            className={inputClassName}
            {...register("lastName")}
          />
        </CheckoutField>

        <div className="sm:col-span-2">
          <CheckoutField
            id="checkout-phone"
            label="Mobile number"
            required
            error={errors.phone}
          >
            <input
              id="checkout-phone"
              type="tel"
              required
              inputMode="numeric"
              autoComplete="tel"
              aria-invalid={
                Boolean(errors.phone)
              }
              aria-describedby={
                errors.phone
                  ? "checkout-phone-error"
                  : undefined
              }
              className={inputClassName}
              {...register("phone")}
            />
          </CheckoutField>
        </div>

        <div className="sm:col-span-2">
          <CheckoutField
            id="checkout-address-1"
            label="Street address"
            required
            error={
              errors.addressLine1
            }
          >
            <input
              id="checkout-address-1"
              required
              autoComplete="address-line1"
              aria-invalid={
                Boolean(
                  errors.addressLine1,
                )
              }
              aria-describedby={
                errors.addressLine1
                  ? "checkout-address-1-error"
                  : undefined
              }
              className={inputClassName}
              {...register(
                "addressLine1",
              )}
            />
          </CheckoutField>
        </div>

        <div className="sm:col-span-2">
          <CheckoutField
            id="checkout-address-2"
            label="Apartment, building or landmark"
            error={
              errors.addressLine2
            }
          >
            <input
              id="checkout-address-2"
              autoComplete="address-line2"
              aria-invalid={
                Boolean(
                  errors.addressLine2,
                )
              }
              aria-describedby={
                errors.addressLine2
                  ? "checkout-address-2-error"
                  : undefined
              }
              className={inputClassName}
              {...register(
                "addressLine2",
              )}
            />
          </CheckoutField>
        </div>

        <CheckoutField
          id="checkout-city"
          label="City"
          required
          error={errors.city}
        >
          <input
            id="checkout-city"
            required
            autoComplete="address-level2"
            aria-invalid={
              Boolean(errors.city)
            }
            aria-describedby={
              errors.city
                ? "checkout-city-error"
                : undefined
            }
            className={inputClassName}
            {...register("city")}
          />
        </CheckoutField>

        <CheckoutField
          id="checkout-state"
          label="State / Union Territory"
          required
          error={errors.state}
        >
          <select
            id="checkout-state"
            required
            autoComplete="address-level1"
            aria-invalid={
              Boolean(errors.state)
            }
            aria-describedby={
              errors.state
                ? "checkout-state-error"
                : undefined
            }
            className={inputClassName}
            {...register("state")}
          >
            <option value="">
              Select state
            </option>
            {indianStates.map(
              (state) => (
                <option
                  key={state}
                  value={state}
                >
                  {state}
                </option>
              ),
            )}
          </select>
        </CheckoutField>

        <CheckoutField
          id="checkout-postal-code"
          label="PIN code"
          required
          error={errors.postalCode}
        >
          <input
            id="checkout-postal-code"
            required
            inputMode="numeric"
            autoComplete="postal-code"
            aria-invalid={
              Boolean(
                errors.postalCode,
              )
            }
            aria-describedby={
              errors.postalCode
                ? "checkout-postal-code-error"
                : undefined
            }
            className={inputClassName}
            {...register(
              "postalCode",
            )}
          />
        </CheckoutField>
      </div>
    </section>
  );
}

function CheckoutField({
  id,
  label,
  required = false,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  error?: FieldError;
  children: ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="text-sm font-semibold text-foreground"
      >
        {label}
        {required && (
          <span
            aria-hidden="true"
            className="ml-1 text-primary"
          >
            *
          </span>
        )}
      </label>
      {children}
      <FieldErrorMessage
        id={`${id}-error`}
        error={error}
      />
    </div>
  );
}

function FieldErrorMessage({
  id,
  error,
}: {
  id: string;
  error?: FieldError;
}) {
  if (!error?.message) {
    return null;
  }

  return (
    <p
      id={id}
      role="alert"
      className="mt-2 text-sm text-destructive"
    >
      {error.message}
    </p>
  );
}

function CheckoutLoadingState() {
  return (
    <Container>
      <div
        role="status"
        className="animate-pulse motion-reduce:animate-none"
      >
        <div className="h-4 w-32 rounded bg-primary/15" />
        <div className="mt-5 h-12 max-w-md rounded bg-white/8" />
        <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-6">
            <div className="h-56 rounded-2xl border border-white/10 bg-[#101316]" />
            <div className="h-72 rounded-2xl border border-white/10 bg-[#101316]" />
          </div>
          <div className="h-[32rem] rounded-2xl border border-white/10 bg-[#101316]" />
        </div>
        <span className="sr-only">
          Loading checkout
        </span>
      </div>
    </Container>
  );
}

function CheckoutStateShell({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Container>
      <div className="relative mx-auto max-w-2xl rounded-3xl border border-white/10 bg-[#101316] px-6 py-14 text-center shadow-[0_24px_70px_rgba(0,0,0,0.3)] sm:px-10 sm:py-16">
        <div className="mx-auto flex size-14 items-center justify-center rounded-xl border border-primary/25 bg-primary/8 text-primary">
          {icon}
        </div>
        <h1 className="hotlap-heading mt-6 text-3xl text-foreground sm:text-4xl">
          {title}
        </h1>
        <p className="mx-auto mt-4 max-w-lg text-sm leading-6 text-muted-foreground sm:text-base">
          {description}
        </p>
        {children}
      </div>
    </Container>
  );
}

function itemHasCheckoutConflict(
  item: ServerCartItem,
): boolean {
  return (
    !item.isPurchasable ||
    item.product.stockQuantity <=
      0 ||
    item.quantity >
      item.product.stockQuantity
  );
}

function getErrorMessage(
  error: unknown,
  fallbackMessage: string,
): string {
  return error instanceof
    ApiClientError
    ? error.message
    : fallbackMessage;
}
