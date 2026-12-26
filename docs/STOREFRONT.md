# Merchant storefront handbook

## Open a storefront

1. Create or select a company workspace and add the products you sell to its catalog.
2. Open **Workspaces** and select **Storefront settings**. As owner, configure your business address, timezone, shipping country, flat shipping charge, tax rate, and branding.
3. List each product you want customers to see. New and existing products start hidden. Owners and admins can change which products are listed.
4. Publish the store and share the link `/#/store/<workspace-slug>`. Customers can browse before signing in. They need an OrderFlow account to place orders and check order status.
5. To pause sales, unpublish the store. Buyers can still view their own previous purchases.

## Maintain the product catalog

In **Manage products**, owners and admins can edit a product's name, category, description, and price. Archive a product to remove it from the storefront and prevent new orders. Existing orders retain their recorded price and reservations. Restoring an archived product makes it eligible for sale internally. List it explicitly to show it on the storefront again.

To reuse a product's details, open **Edit** and enter a new SKU under **SKU for copy**. The copy starts unlisted with zero stock. Use inventory restocking to add stock before listing the copy. Item history and reservations stay with the original SKU.

## Process a purchase

The order enters the merchant's workspace with a stock reservation for up to one hour. Each buyer can have two open storefront reservations at a time, and a storefront can have 25. Pack the order and arrange delivery with your carrier. In **Storefront settings**, enter the carrier and its tracking reference to record dispatch. The action consumes the reservation and updates the buyer's order history. Orders that expire before dispatch can no longer be dispatched through this flow.

The storefront supports domestic delivery to the United States or India and displays USD. Its pricing uses the configured flat shipping fee and tax percentage on merchandise. Payment is due on delivery. The merchant arranges collection and handles any adjustments. Automated tax compliance, online payment, carrier booking, tracking synchronization, and returns are outside this phase.

## Access and data handling

- The public catalog exposes the company name, branding, configured charges, and published product details. It omits internal stock levels, the business address, and customer information.
- Each checkout resolves its workspace from the published URL. The server confirms the current total, locks product inventory, and records the order and its buyer in one transaction. Retrying the same checkout key and request returns the same order.
- Buyer history is restricted to the signed-in buyer. Owners and admins can manage listings and dispatch orders in their active workspace. Production order submission rejects client-asserted prepaid authorization.
- The storefront uses the existing database and browser session settings. It has no payment or carrier provider credentials.

See the [API reference](API.md#merchant-storefronts), [release procedure](DEPLOYMENT.md#merchant-storefront-release), and [commercial roadmap](COMMERCIAL_ROADMAP.md).
