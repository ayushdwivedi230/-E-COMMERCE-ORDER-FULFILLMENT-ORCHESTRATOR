import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { fetchProducts } from "../api";
import { queryKeys } from "../api/queryClient";

export interface CartItem { sku: string; quantity: number }
const currency = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" });

export function CartPage({ items, onQuantity, onShop, onCheckout }: {
  items: CartItem[];
  onQuantity: (sku: string, quantity: number) => void;
  onShop: () => void;
  onCheckout: () => void;
}) {
  const catalog = useQuery({ queryKey: queryKeys.products(), queryFn: ({ signal }) => fetchProducts({ signal }) });
  const products = new Map(catalog.data?.map((product) => [product.sku, product]));
  const canCheckout = items.length > 0 && !catalog.isError && items.every(({ sku, quantity }) => {
    const item = products.get(sku);
    return item?.is_active && item.stock_quantity >= quantity;
  });
  const subtotal = items.reduce((total, item) => total + Number(products.get(item.sku)?.price ?? 0) * item.quantity, 0);
  return (
    <div className="of-portal-page">
      <h1>Your cart</h1>
      {!items.length ? <div className="of-panel of-cart-empty"><ShoppingBag size={32} /><h2>Your cart is empty</h2><button className="of-btn of-btn--primary" onClick={onShop}>Browse products <ArrowRight size={16} /></button></div> : (
        <div className="of-dashboard-grid">
          <section className="of-panel" aria-label="Cart items">
            {catalog.isError && <div role="alert" className="of-widget-empty">Stock could not be checked. <button className="of-text-action" onClick={() => void catalog.refetch()}>Retry</button></div>}
            <ul className="of-cart-list">
              {items.map(({ sku, quantity }) => {
                const product = products.get(sku);
                const name = product?.name ?? sku;
                return <li key={sku}>
                  <div><strong>{name}</strong><small>{sku}</small>{product && product.stock_quantity < quantity && <small role="status">Only {product.stock_quantity} available</small>}</div>
                  <div className="of-cart-controls">
                    <button type="button" aria-label={`Decrease ${name} quantity`} disabled={quantity === 1} onClick={() => onQuantity(sku, quantity - 1)}><Minus size={16} /></button>
                    <span aria-label={`Quantity ${quantity}`}>{quantity}</span>
                    <button type="button" aria-label={`Increase ${name} quantity`} disabled={!product || quantity >= product.stock_quantity} onClick={() => onQuantity(sku, quantity + 1)}><Plus size={16} /></button>
                    <button type="button" aria-label={`Remove ${name}`} onClick={() => onQuantity(sku, 0)}><Trash2 size={15} /></button>
                  </div>
                </li>;
              })}
            </ul>
          </section>
          <section className="of-panel of-cart-summary" aria-label="Cart total">
            <h2>Order summary</h2>
            <div><span>Estimated subtotal</span><strong>{catalog.data && !catalog.isError ? currency.format(subtotal) : "—"}</strong></div>
            <p>Stock and totals are confirmed when you submit the order.</p>
            <button className="of-btn of-btn--primary" disabled={!canCheckout} onClick={onCheckout}>Continue to checkout <ArrowRight size={16} /></button>
          </section>
        </div>
      )}
    </div>
  );
}
