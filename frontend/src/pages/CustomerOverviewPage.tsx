import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Package, ShoppingBag } from "lucide-react";
import { fetchOrdersPaginated, fetchProducts } from "../api";
import { queryKeys } from "../api/queryClient";
import { CategoryProductIllustration } from "../components/illustrations/LogisticsIllustrations";
import { Button, ErrorState, Skeleton, StatusBadge } from "../components/ui";

export function CustomerOverviewPage({ onBrowseCatalog, onCreateWithSku, onViewOrder, onViewNotifications }: {
  onBrowseCatalog: () => void;
  onCreateWithSku: (sku: string) => void;
  onViewOrder: (orderId: string) => void;
  onViewNotifications: () => void;
}) {
  const orders = useQuery({
    queryKey: queryKeys.orders({ customerHome: true, limit: 5 }),
    queryFn: ({ signal }) => fetchOrdersPaginated({ limit: 5, signal }),
  });
  const catalog = useQuery({ queryKey: queryKeys.products(), queryFn: ({ signal }) => fetchProducts({ signal }) });
  const available = catalog.data?.filter((product) => product.is_active && product.stock_quantity > 0).slice(0, 4);

  return (
    <div className="of-portal-page animate-page-enter">
      <section className="of-customer-hero">
        <div>
          <h1>Shop and track.</h1>
          <p>Find what you need and follow your orders through dispatch.</p>
          <button className="of-btn of-btn--primary" onClick={onBrowseCatalog}><ShoppingBag size={16} /> Browse products</button>
        </div>
        <img src="/doorstep-editorial.webp" alt="Packages at a doorstep beside a delivery van" />
      </section>
      <section className="of-panel">
        <div className="of-panel__heading"><h2>Your recent orders</h2><button className="of-text-action" onClick={onViewNotifications}>Order updates <ArrowRight size={15} /></button></div>
        {orders.isPending && <Skeleton className="h-24 m-4" />}
        {orders.isError && <ErrorState message={orders.error.message} onRetry={() => void orders.refetch()} />}
        {orders.data?.items.length ? <ul className="of-order-feed">
          {orders.data.items.map((order) => <li key={order.order_id}><button type="button" onClick={() => onViewOrder(order.order_id)}>
            <span className="font-mono">{order.order_id}</span><span>{new Date(order.created_at).toLocaleDateString()}</span>
            <StatusBadge status={order.status} /><ArrowRight size={15} />
          </button></li>)}
        </ul> : orders.data && <div className="of-widget-empty"><Package size={20} /><p>Your orders will appear here after checkout.</p></div>}
      </section>
      <section className="of-panel">
        <div className="of-panel__heading"><h2>Available now</h2><button className="of-text-action" onClick={onBrowseCatalog}>Full catalog <ArrowRight size={15} /></button></div>
        {catalog.isPending && <Skeleton className="h-24 m-4" />}
        {catalog.isError && <ErrorState message={catalog.error.message} onRetry={() => void catalog.refetch()} />}
        {available?.length ? <div className="of-customer-products">{available.map((product) => (
          <article key={product.sku}>
            <CategoryProductIllustration className="h-14 w-20" category={product.category} />
            <h3>{product.name}</h3><p>{new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(Number(product.price))}</p>
            <Button size="sm" variant="secondary" onClick={() => onCreateWithSku(product.sku)}>Add to cart</Button>
          </article>
        ))}</div> : available && <div className="of-widget-empty">There are no available products right now.</div>}
      </section>
    </div>
  );
}
