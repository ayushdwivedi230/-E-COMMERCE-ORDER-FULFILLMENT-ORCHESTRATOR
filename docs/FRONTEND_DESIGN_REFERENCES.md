# OrderFlow AI design references

OrderFlow uses a warm, neutral interface with forest-green controls, compact operating views, and original architectural warehouse and parcel illustrations. Staff see data and exceptions that require action. Customers see a storefront, their cart, and recorded updates on their own orders.

| Reference | Design principle selected for OrderFlow |
| --- | --- |
| [Shopify](https://www.shopify.com/) | Keep transactions understandable. Separate product discovery, cart review, and shipping details. |
| [ShipBob fulfillment dashboards](https://www.shipbob.com/fulfillment-dashboards/) | Structure navigation around fulfillment and inventory work, with shortcuts from summaries to operational records. |
| [Linear](https://linear.app/) | Use strong hierarchy and dense, quiet navigation, and retain a keyboard-accessible command surface. |
| [Stripe](https://stripe.com/) | Put financial context next to amounts. Label recorded dispatched order value without implying payment capture. |
| [ShipStation](https://www.shipstation.com/) | Position the order queue and shipping state as everyday operator views. |
| [AfterShip](https://www.aftership.com/) | Show a chronological customer shipment story with confirmed tracking references. |
| [Palantir AIP](https://www.palantir.com/platforms/aip/) | Keep operational decision context tied to the underlying record. The execution viewer opens the persisted order. |
| [n8n](https://n8n.io/) | Use connected stages and a separate inspection view. The Studio can scrub backward through recorded order events. |
| [Datadog](https://www.datadoghq.com/) | Differentiate API liveness, dependencies, workers, and real-time connection state. |

The illustrations were generated for this repository and converted to WebP. The fulfillment diagram and charts represent application state. The public landing’s selectable stages explain the workflow and contain no operational estimates.

## Dashboard definitions

- Orders received counts orders included in the backend’s selected reporting window. The comparison is the absolute count change against the preceding equal-length window.
- In fulfillment and dispatched reflect the recorded current state of orders created in the window. The pipeline shows a subset of lifecycle states and can omit orders awaiting attention.
- Dispatched order value sums recorded totals on dispatched orders in the window. It measures order value.
- The pipeline links open the current-status ledger filter. The ledger filter covers all available dates.
- The trend plots days with orders. Exception and stock widgets show current snapshots across all dates.
