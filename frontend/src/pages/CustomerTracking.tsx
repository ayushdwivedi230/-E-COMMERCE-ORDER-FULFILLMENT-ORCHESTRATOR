import { ArrowLeft, Check, Clock3, Package, Truck } from "lucide-react";
import type { FullOrderDetails } from "../types";

const recordedLabels: Record<string, string> = {
  RECEIVED: "Order placed", PENDING: "Order placed", VALIDATED: "Processing", RESERVED: "Stock reserved",
  FRAUD_CHECKED: "Verification complete", PRICED: "Preparing for dispatch", PACKED: "Packed",
  DISPATCHED: "Dispatch recorded", IN_TRANSIT: "In transit", OUT_FOR_DELIVERY: "Out for delivery", DELIVERED: "Delivered",
  HELD: "Verification in progress", HELD_FOR_REVIEW: "Verification in progress", OUT_OF_STOCK: "Awaiting stock",
  RETRYING: "Processing delayed", CANCELLED: "Cancelled", FAILED_VALIDATION: "Order needs attention",
  REJECTED_FRAUD: "Order could not be completed", FAILED: "Order needs attention", DEAD_LETTER: "Order needs attention",
};
const date = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function CustomerTracking({ order, refresh, refreshing, onBack }: {
  order: FullOrderDetails;
  refresh: () => void;
  refreshing: boolean;
  onBack: () => void;
}) {
  const history = order.events?.flatMap((event) => {
    const label = recordedLabels[event.to_status];
    return label ? [{ id: event.id, label, at: event.created_at }] : [];
  }) ?? [];
  const displayStatus = recordedLabels[order.status] || "Order update";
  const shipment = order.shipment;
  return (
    <div className="of-portal-page">
      <button className="of-text-action" type="button" onClick={onBack}><ArrowLeft size={16} /> My orders</button>
      <section className="of-customer-hero">
        <div>
          <p className="of-kicker">{order.order_id}</p>
          <h1>{displayStatus}</h1>
          <p>Placed {date(order.created_at)}</p>
          <button type="button" className="of-btn of-btn--outline" disabled={refreshing} onClick={refresh}>{refreshing ? "Checking…" : "Check for updates"}</button>
        </div>
        <img src="/doorstep-editorial.webp" alt="" />
      </section>
      <div className="of-dashboard-grid">
        <section className="of-panel">
          <div className="of-panel__heading"><h2>Delivery progress</h2></div>
          {history.length ? <ol className="of-tracking-list">{history.map((event) => (
            <li key={event.id}><span><Check size={15} /></span><div><strong>{event.label}</strong><small>{date(event.at)}</small></div></li>
          ))}</ol> : <div className="of-widget-empty"><Clock3 size={18} /><p>More details will appear when a status update is recorded.</p></div>}
        </section>
        <section className="of-panel of-cart-summary">
          <h2><Truck size={18} /> Shipment</h2>
          <p>{shipment?.carrier ? `Assigned carrier: ${shipment.carrier}` : "Carrier appears after dispatch."}</p>
          {order.tracking_id && <p>OrderFlow reference <strong className="font-mono">{order.tracking_id}</strong></p>}
          <p>{order.tracking_id ? "This reference tracks updates recorded in OrderFlow." : "Delivery address on file"}</p>
        </section>
      </div>
      <section className="of-panel">
        <div className="of-panel__heading"><h2>Items in this order</h2></div>
        <ul className="of-item-list">{order.items.map((item) => <li key={item.sku}><Package size={16} /> <span>{item.name}</span><strong>× {item.quantity}</strong></li>)}</ul>
      </section>
    </div>
  );
}
