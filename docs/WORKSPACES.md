# Company workspaces

Create an account from Company sign-in and open **Manage workspaces**. Creating a workspace creates an empty catalog, customer directory, and order ledger. Add actual products and customers from **Workspace settings** before placing the first order.

The workspace owner can issue, revoke, and replace invitation links and manage member roles. Share a link directly with its intended recipient. Recipients sign in or register with the assigned address and explicitly accept. Links expire after three days, are stored as digests, and can be redeemed once. Accepting another link cannot elevate an existing member.

| Role | Access |
| --- | --- |
| Owner | Workspace settings, team and invitations, and all operational administrator features |
| Admin | Operations, inventory, customer directory, and order management |
| Operator | Customer lookup, order submission, order history, and fulfillment dashboard |
| Auditor | Fraud review, read-only order inspection, and audit and risk analytics |

Each new workspace has its own PostgreSQL schema. Operational requests select a workspace with the `X-OrderFlow-Workspace` header. The API verifies the session and current membership before opening a schema-qualified connection. Public shopping and existing operational accounts continue to use the original data scope. Selecting a company workspace never copies the original catalog, orders, or users.

Order stream tickets carry the authorized workspace and membership is checked again while the connection is open. Queued tasks carry the workspace identifier, and scheduled cleanup and outbox delivery visit the legacy scope and each workspace separately. Prometheus order-level gauges and counters exclude private workspace records.

## Deployment

Apply `alembic upgrade head` before starting the workspace-enabled API. Revision `0007_workspaces` creates the central directory and invitation tables without moving existing operational data. New workspaces are provisioned transactionally using the operational SQLAlchemy metadata. PostgreSQL is required for workspace creation, and the app's database role needs permission to create schemas. Rehearse database changes on a restored copy first. Future operational schema migrations must be applied to both the original schema and the provisioned workspace schemas.

For security and regression coverage, run the workspace tests with a disposable PostgreSQL `TEST_DATABASE_URL`. The regular Playwright suite covers signup, creation, inventory, invitations, and switching in a real local stack.
