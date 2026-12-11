import {
  DEFAULT_PRODUCT_PAGE,
  DEFAULT_PRODUCT_SORT,
  isProductSortOption,
  type ProductCatalogueQuery,
  type ProductSortOption,
} from "@/types/product-catalog";

type SearchParamValue =
  | string
  | string[]
  | undefined;

export type ProductSearchParams = Record<
  string,
  SearchParamValue
>;

const MAX_SEARCH_LENGTH =
  120;

const MAX_CATEGORY_LENGTH =
  100;

function getFirstValue(
  value: SearchParamValue,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }

  return value;
}

function normalizeOptionalValue(
  value: SearchParamValue,
  maximumLength: number,
): string | undefined {
  const firstValue =
    getFirstValue(value);

  const normalizedValue =
    firstValue?.trim();

  if (!normalizedValue) {
    return undefined;
  }

  return normalizedValue.slice(
    0,
    maximumLength,
  );
}

function parsePage(
  value: SearchParamValue,
): number {
  const normalizedValue =
    normalizeOptionalValue(
      value,
      20,
    );

  if (!normalizedValue) {
    return DEFAULT_PRODUCT_PAGE;
  }

  const parsedPage =
    Number.parseInt(
      normalizedValue,
      10,
    );

  if (
    !Number.isSafeInteger(
      parsedPage,
    ) ||
    parsedPage < 1
  ) {
    return DEFAULT_PRODUCT_PAGE;
  }

  return parsedPage;
}

function parseSort(
  value: SearchParamValue,
): ProductSortOption {
  const normalizedValue =
    normalizeOptionalValue(
      value,
      40,
    );

  if (
    normalizedValue &&
    isProductSortOption(
      normalizedValue,
    )
  ) {
    return normalizedValue;
  }

  return DEFAULT_PRODUCT_SORT;
}

export function parseCataloguePrice(value: SearchParamValue): number | undefined {
  const text = getFirstValue(value)?.trim();
  return text && /^\d{1,10}(?:\.\d{1,2})?$/.test(text) ? Number(text) : undefined;
}

export function parseProductCatalogueQuery(
  searchParams: ProductSearchParams,
): ProductCatalogueQuery {
  const minimumPrice = parseCataloguePrice(searchParams.minimumPrice);
  const maximumPrice = parseCataloguePrice(searchParams.maximumPrice);
  const availability = getFirstValue(searchParams.inStock);
  return {
    ...(minimumPrice === undefined ? {} : { minimumPrice }),
    ...(maximumPrice === undefined || (minimumPrice !== undefined && maximumPrice < minimumPrice) ? {} : { maximumPrice }),
    ...(availability === "true" || availability === "false" ? { inStock: availability === "true" } : {}),
    search:
      normalizeOptionalValue(
        searchParams.search,
        MAX_SEARCH_LENGTH,
      ),

    category:
      normalizeOptionalValue(
        searchParams.category,
        MAX_CATEGORY_LENGTH,
      ),

    sort:
      parseSort(
        searchParams.sort,
      ),

    page:
      parsePage(
        searchParams.page,
      ),
  };
}

export function productCatalogueQueryIsCanonical(
  searchParams: ProductSearchParams,
  query: ProductCatalogueQuery,
): boolean {
  const supportedKeys =
    new Set([
      "search",
      "category",
      "sort",
      "page",
      "minimumPrice",
      "maximumPrice",
      "inStock",
    ]);

  if (
    Object.keys(
      searchParams,
    ).some(
      (key) =>
        !supportedKeys.has(
          key,
        ),
    )
  ) {
    return false;
  }

  const expectedValues: Record<
    string,
    string | undefined
  > = {
    minimumPrice: query.minimumPrice?.toString(),
    maximumPrice: query.maximumPrice?.toString(),
    inStock: query.inStock?.toString(),
    search:
      query.search,

    category:
      query.category,

    sort:
      query.sort &&
      query.sort !==
        DEFAULT_PRODUCT_SORT
        ? query.sort
        : undefined,

    page:
      query.page &&
      query.page >
        DEFAULT_PRODUCT_PAGE
        ? String(query.page)
        : undefined,
  };

  return Object.entries(
    expectedValues,
  ).every(
    ([key, expectedValue]) => {
      const rawValue =
        searchParams[key];

      if (
        Array.isArray(rawValue)
      ) {
        return false;
      }

      return expectedValue ===
        undefined
        ? rawValue ===
            undefined
        : rawValue ===
            expectedValue;
    },
  );
}

export function buildProductCatalogueUrl({
  search,
  category,
  sort,
  page,
  minimumPrice,
  maximumPrice,
  inStock,
}: ProductCatalogueQuery): string {
  const searchParams =
    new URLSearchParams();

  if (search?.trim()) {
    searchParams.set(
      "search",
      search.trim(),
    );
  }

  if (category?.trim()) {
    searchParams.set(
      "category",
      category.trim(),
    );
  }

  if (
    sort &&
    sort !==
      DEFAULT_PRODUCT_SORT
  ) {
    searchParams.set(
      "sort",
      sort,
    );
  }

  if (
    page &&
    page >
      DEFAULT_PRODUCT_PAGE
  ) {
    searchParams.set(
      "page",
      String(page),
    );
  }

  if (minimumPrice !== undefined) searchParams.set("minimumPrice", String(minimumPrice));
  if (maximumPrice !== undefined) searchParams.set("maximumPrice", String(maximumPrice));
  if (inStock !== undefined) searchParams.set("inStock", String(inStock));

  const queryString =
    searchParams.toString();

  return queryString
    ? `/products?${queryString}`
    : "/products";
}
