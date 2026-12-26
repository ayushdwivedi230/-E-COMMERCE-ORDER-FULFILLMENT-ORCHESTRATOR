import { useState, type FormEvent } from "react";
import { ExternalLink } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  dispatchMerchantOrder, duplicateWorkspaceProduct, editWorkspaceProduct, fetchMerchantOrders, fetchProducts, fetchStorefrontProfile,
  saveStorefrontProfile, updateStorefrontVisibility,
} from "../api";
import type { StorefrontProfile } from "../types/storefront";
import type { CompanyWorkspace } from "../types/workspaces";

export function StorefrontSettings({ workspace }: { workspace: CompanyWorkspace }) {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editingSku, setEditingSku] = useState<string>();
  const owner = workspace.role === "owner";
  const profileKey = ["storefront-profile", workspace.id];
  const productsKey = ["storefront-managed-products", workspace.id];
  const ordersKey = ["storefront-merchant-orders", workspace.id];
  const profile = useQuery({ queryKey: profileKey, queryFn: ({ signal }) => fetchStorefrontProfile(workspace.id, signal), enabled: owner });
  const products = useQuery({ queryKey: productsKey, queryFn: ({ signal }) => fetchProducts({ signal }) });
  const orders = useQuery({ queryKey: ordersKey, queryFn: ({ signal }) => fetchMerchantOrders(signal) });
  const values = profile.data;
  const editing = products.data?.find((product) => product.sku === editingSku);

  async function run(action: () => Promise<void>, success: string) {
    setError("");
    setMessage("");
    setPending(true);
    try {
      await action();
      setMessage(success);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The action failed. Try again.");
    } finally {
      setPending(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next: StorefrontProfile = {
      published: data.has("published"), description: String(data.get("description")),
      business_address: String(data.get("business_address")), accent: String(data.get("accent")),
      timezone: String(data.get("timezone")), country: data.get("country") === "IN" ? "IN" : "US",
      shipping_fee: String(data.get("shipping_fee")), tax_percent: String(data.get("tax_percent")),
    };
    void run(async () => {
      const saved = await saveStorefrontProfile(workspace.id, next);
      qc.setQueryData(profileKey, saved);
      void qc.invalidateQueries({ queryKey: ["public-storefront", workspace.slug] });
    }, next.published ? "Storefront published." : "Storefront settings saved. The catalog is private.");
  }

  return <div className="of-ws-grid">
    {owner && <section className="of-ws-panel">
      <h2>Storefront settings</h2>
      <p>Only explicitly listed products appear in your public storefront.</p>
      {profile.isPending && <p role="status">Loading store settings…</p>}
      {profile.error && <p role="alert">{profile.error.message}</p>}
      {profile.isSuccess && <form className="of-form" onSubmit={save}>
        <label>Store description<input name="description" maxLength={500} defaultValue={values?.description} /></label>
        <label>Business address<input name="business_address" required minLength={8} maxLength={400} defaultValue={values?.business_address} /></label>
        <label>Delivery country<select name="country" defaultValue={values?.country ?? "US"}>
          <option value="US">United States</option><option value="IN">India</option>
        </select></label>
        <label>Business timezone<input name="timezone" required defaultValue={values?.timezone ?? "UTC"} /></label>
        <label>Brand accent<input name="accent" type="color" defaultValue={values?.accent ?? "#286253"} /></label>
        <label>Flat shipping fee (USD)<input name="shipping_fee" required type="number" min="0" step="0.01" defaultValue={values?.shipping_fee ?? "0.00"} /></label>
        <label>Tax percentage on merchandise<input name="tax_percent" required type="number" min="0" max="100" step="0.01" defaultValue={values?.tax_percent ?? "0.00"} /></label>
        <label className="of-shop-publish"><input name="published" type="checkbox" defaultChecked={values?.published} /> Publish storefront</label>
        <button type="submit" className="of-btn of-btn--primary" disabled={pending}>Save storefront settings</button>
      </form>}
      {values?.published && <a className="of-text-action" href={`#/store/${workspace.slug}`} target="_blank" rel="noreferrer">
        <ExternalLink size={16} /> Open public storefront
      </a>}
    </section>}

    <section className="of-ws-panel">
      <h2>Manage products</h2>
      {products.isPending && <p role="status">Loading products…</p>}
      {products.error && <p role="alert">{products.error.message}</p>}
      {products.data?.length === 0 && <p>Add products before publishing your catalog.</p>}
      <ul className="of-ws-list">{products.data?.map((product) => <li key={product.id}>
        <div><strong>{product.name}</strong><small>{product.sku}{product.is_active ? "" : " · Archived"}</small></div>
        <div className="of-ws-actions">
          <button className="of-text-action" type="button" onClick={() => setEditingSku(product.sku)} disabled={pending}
            aria-label={`Edit ${product.sku}`}>Edit</button>
          <label className="of-shop-publish">
          <input type="checkbox" aria-label={`List ${product.name}`} checked={Boolean(product.storefront_visible)} disabled={pending || !product.is_active}
            onChange={(event) => {
              const visible = event.target.checked;
              void run(async () => {
                await updateStorefrontVisibility(product.sku, visible);
                await qc.invalidateQueries({ queryKey: productsKey });
                void qc.invalidateQueries({ queryKey: ["public-storefront", workspace.slug] });
              }, "Product visibility updated.");
            }} />
          Listed
          </label>
        </div>
      </li>)}</ul>
      {editing && <div key={editing.sku}>
        <h3>Edit {editing.sku}</h3>
        <form className="of-form" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void run(async () => {
            await editWorkspaceProduct(editing.sku, {
              name: String(fields.get("name")), price: String(fields.get("price")),
              description: String(fields.get("description")), category: String(fields.get("category")),
              is_active: fields.get("state") === "active",
            });
            await qc.invalidateQueries();
            setEditingSku(undefined);
          }, "Product updated.");
        }}>
          <label>Product name<input name="name" defaultValue={editing.name} required minLength={2} maxLength={200} /></label>
          <label>Unit price<input name="price" defaultValue={editing.price} type="number" min="0.01" step="0.01" required /></label>
          <label>Category<input name="category" defaultValue={editing.category} maxLength={100} /></label>
          <label>Description<textarea name="description" defaultValue={editing.description} maxLength={2000} /></label>
          <label>Product status<select name="state" defaultValue={editing.is_active ? "active" : "archived"}>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select></label>
          <div className="of-ws-actions">
            <button type="submit" className="of-btn of-btn--primary" disabled={pending}>Save product</button>
            <button type="button" className="of-text-action" onClick={() => setEditingSku(undefined)}>Close</button>
          </div>
        </form>
        <form className="of-form" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void run(async () => {
            await duplicateWorkspaceProduct(editing.sku, String(fields.get("sku")).trim());
            await qc.invalidateQueries();
            setEditingSku(undefined);
          }, "Product duplicated. The copy starts unlisted with zero stock.");
        }}>
          <label>SKU for copy<input name="sku" required maxLength={50} /></label>
          <button className="of-btn of-btn--outline" type="submit" disabled={pending}>Duplicate product</button>
        </form>
      </div>}
    </section>

    <section className="of-ws-panel">
      <h2>Storefront orders</h2>
      <p>Record dispatch after handing the order to the actual carrier.</p>
      {orders.isPending && <p role="status">Loading orders…</p>}
      {orders.error && <p role="alert">{orders.error.message}</p>}
      {orders.data?.length === 0 && <p>Storefront purchases will appear here.</p>}
      <ul className="of-ws-list">{orders.data?.map((order) => <li key={order.order_id}>
        <div><strong>{order.order_id}</strong><small>{order.status} · USD {order.total}</small></div>
        {order.status === "RESERVED" && <details><summary>Record dispatch</summary>
          <form className="of-form" onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            void run(async () => {
              await dispatchMerchantOrder(order.order_id, String(fields.get("carrier")), String(fields.get("tracking")));
              await qc.invalidateQueries();
            }, "Dispatch recorded.");
          }}>
            <label>Carrier<input name="carrier" required minLength={2} maxLength={100} /></label>
            <label>Carrier tracking reference<input name="tracking" required minLength={3} maxLength={100} /></label>
            <button className="of-btn of-btn--primary" type="submit" disabled={pending}>Save dispatch</button>
          </form>
        </details>}
        {order.tracking_reference && <small>{order.tracking_reference}</small>}
      </li>)}</ul>
    </section>
    {(message || error) && <p className={error ? "of-form__error" : "of-ws-success"} role={error ? "alert" : "status"}>
      {error || message}
    </p>}
  </div>;
}
