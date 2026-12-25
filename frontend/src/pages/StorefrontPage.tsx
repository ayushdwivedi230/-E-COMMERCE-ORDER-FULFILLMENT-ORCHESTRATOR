import { useRef, useState, type CSSProperties, type FormEvent } from "react";
import { ArrowLeft, PackageCheck, Search, ShoppingBag } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createIdempotencyKey, fetchMyStorefrontOrders, fetchStorefront, loginAccount, logoutAccount,
  placeStorefrontOrder, registerAccount,
} from "../api";
import { OrderFlowLogo } from "../components/layout/OrderFlowLogo";
import type { StorefrontCheckout, StorefrontPurchase } from "../types/storefront";

const money = (amount: number) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(amount);
const displayStatus: Record<string, string> = { RESERVED: "Stock held", FAILED: "Stock hold expired", DISPATCHED: "Dispatch recorded", CANCELLED: "Cancelled" };

function readCart(key: string): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      return Object.fromEntries(Object.entries(saved).filter(([sku, quantity]) =>
        /^[A-Z0-9][A-Z0-9_.-]{0,49}$/.test(sku) && Number.isInteger(quantity) && quantity > 0 && quantity <= 25));
    }
  } catch { /* Start with an empty cart when local storage is unavailable. */ }
  return {};
}

export default function StorefrontPage({ slug, identity }: { slug: string; identity?: string }) {
  const cartKey = `orderflow:storefront:${slug}`;
  const [cart, setCart] = useState(() => readCart(cartKey));
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [signingUp, setSigningUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<StorefrontPurchase | null>(null);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const qc = useQueryClient();
  const catalog = useQuery({ queryKey: ["public-storefront", slug], queryFn: ({ signal }) => fetchStorefront(slug, signal), retry: false });
  const orders = useQuery({
    queryKey: ["storefront-account-orders", slug, identity],
    queryFn: ({ signal }) => fetchMyStorefrontOrders(slug, signal),
    enabled: Boolean(identity),
    retry: false,
  });
  const data = catalog.data;
  const lines = data?.products.filter((entry) => Object.hasOwn(cart, entry.sku)) ?? [];
  const subtotal = lines.reduce((sum, product) => sum + Math.round(Number(product.price) * 100) * cart[product.sku], 0);
  const shipping = lines.length ? Math.round(Number(data?.shipping_fee ?? 0) * 100) : 0;
  const tax = Math.round(subtotal * Math.round(Number(data?.tax_percent ?? 0) * 100) / 10_000);
  const total = subtotal + tax + shipping;

  function updateCart(sku: string, quantity: number) {
    const next = Object.fromEntries(Object.entries(cart).filter(([item]) => item !== sku));
    if (quantity > 0) next[sku] = Math.min(quantity, 25);
    setCart(next);
    try { window.localStorage.setItem(cartKey, JSON.stringify(next)); } catch { /* Continue in memory. */ }
    setReceipt(null);
  }

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      const email = String(fields.get("email")).trim();
      const password = String(fields.get("password"));
      if (signingUp) await registerAccount(email, String(fields.get("name")).trim(), password);
      else await loginAccount(email, password);
    });
  }

  function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !identity || !lines.length) return;
    const fields = new FormData(event.currentTarget);
    const order: StorefrontCheckout = {
      items: lines.map(({ sku }) => ({ sku, quantity: cart[sku] })),
      expected_total: (total / 100).toFixed(2),
      street: String(fields.get("street")), city: String(fields.get("city")),
      state: String(fields.get("state")), postal_code: String(fields.get("postal_code")), country: data.country,
    };
    const body = JSON.stringify(order);
    if (attempt.current?.body !== body) attempt.current = { body, key: createIdempotencyKey() };
    const key = attempt.current.key;
    void run(async () => {
      const paidLater = await placeStorefrontOrder(slug, order, key);
      setReceipt(paidLater);
      setCart({});
      try { window.localStorage.removeItem(cartKey); } catch { /* In-memory cart is already clear. */ }
      attempt.current = null;
      void qc.invalidateQueries({ queryKey: ["storefront-account-orders", slug] });
      void qc.invalidateQueries({ queryKey: ["public-storefront", slug] });
    });
  }

  const categories = [...new Set(data?.products.flatMap((product) => product.category ? [product.category] : []) ?? [])];
  const catalogProducts = data?.products.filter((product) =>
    (!category || product.category === category) &&
    `${product.name} ${product.sku}`.toLowerCase().includes(search.trim().toLowerCase())
  ) ?? [];

  return <main className="of-ws of-shop" style={{ "--merchant-accent": data?.accent ?? "#286253" } as CSSProperties}>
    <header className="of-ws-header">
      <a href="#/" aria-label="OrderFlow AI home"><OrderFlowLogo /></a>
      <a className="of-text-action" href="#/"><ArrowLeft size={16} /> OrderFlow home</a>
    </header>
    {catalog.isPending && <p role="status">Opening the storefront…</p>}
    {catalog.error && <p role="alert" className="of-form__error">{catalog.error.message}</p>}
    {data && <>
      <section className="of-ws-intro of-shop-hero">
        <p className="of-kicker"><ShoppingBag size={16} /> {data.industry}</p>
        <h1>{data.name}</h1>
        {data.description && <p>{data.description}</p>}
        <p>Cash on delivery · Prices in USD · Ships within {data.country === "IN" ? "India" : "the United States"}</p>
      </section>
      {error && <p className="of-form__error" role="alert">{error}</p>}
      {receipt && <section className="of-ws-panel" role="status">
        <h2><PackageCheck size={19} /> Order received</h2>
        <p>{receipt.order_id} · {money(Number(receipt.total))} due on delivery. The merchant will arrange dispatch.</p>
      </section>}
      <div className="of-shop-layout">
        <section aria-label="Products">
          <div className="of-shop-filters of-form">
            <label><Search size={15} /> Search products<input value={search} onChange={(event) => setSearch(event.target.value)} /></label>
            {categories.length > 0 && <label>Category<select value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="">All categories</option>
              {categories.map((value) => <option key={value}>{value}</option>)}
            </select></label>}
          </div>
          {catalogProducts.length === 0 && <p className="of-ws-panel">No products match this view.</p>}
          <ul className="of-shop-grid">
            {catalogProducts.map((product) => <li className="of-ws-panel" key={product.sku}>
              {product.category && <p>{product.category}</p>}
              <h2>{product.name}</h2>
              {product.description && <p>{product.description}</p>}
              <strong>{money(Number(product.price))}</strong>
              <button type="button" className="of-btn of-btn--outline" disabled={!product.available || cart[product.sku] >= 25}
                onClick={() => updateCart(product.sku, (cart[product.sku] ?? 0) + 1)}>
                {product.available ? "Add to cart" : "Out of stock"}
              </button>
            </li>)}
          </ul>
        </section>
        <aside className="of-ws-panel of-shop-cart">
          <h2>Your cart</h2>
          {lines.length === 0 && <p>Add an item to begin.</p>}
          <ul className="of-ws-list">
            {lines.map((product) => <li key={product.sku}>
              <strong>{product.name}</strong>
              <div className="of-ws-actions">
                <button className="of-btn of-btn--outline" aria-label={`Remove one ${product.name}`} onClick={() => updateCart(product.sku, cart[product.sku] - 1)}>−</button>
                <span aria-live="polite">{cart[product.sku]}</span>
                <button className="of-btn of-btn--outline" aria-label={`Add one ${product.name}`} disabled={cart[product.sku] >= 25 || !product.available} onClick={() => updateCart(product.sku, cart[product.sku] + 1)}>+</button>
              </div>
            </li>)}
          </ul>
          {lines.length > 0 && <dl className="of-shop-totals">
            <div><dt>Subtotal</dt><dd>{money(subtotal / 100)}</dd></div>
            <div><dt>Shipping</dt><dd>{money(shipping / 100)}</dd></div>
            <div><dt>Merchant-configured tax</dt><dd>{money(tax / 100)}</dd></div>
            <div><dt>Due on delivery</dt><dd>{money(total / 100)}</dd></div>
          </dl>}
          {lines.length > 0 && identity && <form className="of-form" onSubmit={checkout}>
            <label>Street address<input name="street" autoComplete="street-address" required maxLength={150} /></label>
            <label>City<input name="city" autoComplete="address-level2" required maxLength={150} /></label>
            <label>State<input name="state" autoComplete="address-level1" required maxLength={150} /></label>
            <label>{data.country === "IN" ? "PIN code" : "ZIP code"}<input name="postal_code" autoComplete="postal-code" required maxLength={12} /></label>
            <button type="submit" className="of-btn of-btn--primary" disabled={busy || lines.some((item) => !item.available)}>
              {busy ? "Submitting…" : "Place cash-on-delivery order"}
            </button>
            <button type="button" className="of-text-action" onClick={() => void catalog.refetch()}>Refresh prices and availability</button>
          </form>}
          {!identity && <form className="of-form" onSubmit={authenticate}>
            <h2>{signingUp ? "Create an account" : "Sign in to order and track deliveries"}</h2>
            {signingUp && <label>Full name<input name="name" autoComplete="name" required minLength={2} /></label>}
            <label>Email address<input name="email" type="email" autoComplete="username" required /></label>
            <label>Password<input name="password" type="password" required minLength={signingUp ? 15 : undefined} autoComplete={signingUp ? "new-password" : "current-password"} /></label>
            <button className="of-btn of-btn--primary" type="submit" disabled={busy}>{signingUp ? "Create account" : "Sign in"}</button>
            <button className="of-text-action" type="button" onClick={() => setSigningUp(!signingUp)}>{signingUp ? "Use an existing account" : "Create an account"}</button>
          </form>}
        </aside>
      </div>
    </>}
    {identity && <section className="of-ws-panel of-shop-history">
      <div className="of-ws-header"><h2>My orders</h2>
        <div className="of-ws-actions">
          <button className="of-text-action" onClick={() => void orders.refetch()}>Check for updates</button>
          <button className="of-text-action" onClick={() => void run(async () => {
            await logoutAccount();
            setReceipt(null);
            attempt.current = null;
          })}>Sign out</button>
        </div>
      </div>
      {orders.isPending && <p role="status">Loading orders…</p>}
      {!orders.error && orders.data?.length === 0 && <p>Your orders from this merchant will appear here.</p>}
      {orders.data && <ul className="of-ws-list">{orders.data.map((order) => <li key={order.order_id}>
        <div><strong>{order.order_id}</strong><small>{displayStatus[order.status] ?? order.status}
          {order.tracking_reference && ` · Carrier reference ${order.tracking_reference}`}</small></div>
        <span>{money(Number(order.total))}</span>
      </li>)}</ul>}
    </section>}
  </main>;
}
