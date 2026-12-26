export interface StorefrontProfile {
  published: boolean;
  description: string;
  business_address: string;
  timezone: string;
  accent: string;
  shipping_fee: string;
  tax_percent: string;
  country: "US" | "IN";
}

export interface StorefrontProduct {
  sku: string;
  name: string;
  description: string | null;
  category: string | null;
  price: string;
  available: boolean;
}

export interface StorefrontCatalog {
  name: string;
  slug: string;
  industry: string;
  description: string;
  accent: string;
  currency: "USD";
  country: StorefrontProfile["country"];
  shipping_fee: string;
  tax_percent: string;
  products: StorefrontProduct[];
}

export interface StorefrontPurchase {
  order_id: string;
  status: string;
  total: string;
  currency: "USD";
  payment_method: "CASH_ON_DELIVERY";
  payment_status: "DUE_ON_DELIVERY";
  tracking_reference: string | null;
  placed_at: string;
}

export interface StorefrontCheckout {
  items: { sku: string; quantity: number }[];
  expected_total: string;
  street: string;
  city: string;
  state: string;
  postal_code: string;
  country: StorefrontProfile["country"];
}
