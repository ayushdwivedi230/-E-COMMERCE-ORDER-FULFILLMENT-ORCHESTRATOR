# Frontend Audit — OrderFlow Enterprise Redesign (Phase 5)

**Branch:** `feat/enterprise-frontend-redesign` (branched from `feat/cicd-docs-polish`, preserving uncommitted [Header.tsx](frontend/src/components/layout/Header.tsx) quick-auth bar & [orderflow.spec.ts](tests/e2e/orderflow.spec.ts) fixes)  
**Baseline Check Status:** `oxlint` (0 errors, 13 React hook/immutability warnings), `tsc -b --noEmit` (pass), `vitest run` (3/3 passed), `vite build` (pass).  
**Browser Screenshot Note:** `chrome_devtools` MCP was unavailable in this execution environment, so baseline screenshots could not be captured via browser automation; visual inspection of every TSX source file and CSS stylesheet was completed instead.

---

## 1. Visual & Architectural Problems Identified

1. **Generic Dark-Mode / AI-Template Aesthetic:**
   - Every view hardcodes dark `slate-900`/`slate-950` surfaces paired with `bg-gradient-to-r from-indigo-600 to-violet-600`, `shadow-xl`, `shadow-indigo-600/30`, `rounded-2xl`, `rounded-full` pills, `animate-pulse` dots, and inconsistent color badges (`emerald-*`, `rose-*`, `violet-*`).
   - Unfocused light-mode fallback (`html.light body`) in [index.css](frontend/src/index.css) with no centralized CSS custom properties or token hierarchy.
2. **Dead Vite Boilerplate & Unused Components:**
   - Leftover template stylesheet [App.css](frontend/src/App.css) and unused assets (`src/assets/hero.png`, `react.svg`, `vite.svg`) remain in the bundle tree.
   - [InventoryView.tsx](frontend/src/components/InventoryView.tsx) and [FraudQueueView.tsx](frontend/src/components/FraudQueueView.tsx) duplicate page functionality without clear navigation routes.
3. **Zero Shared UI Primitive Library:**
   - Buttons, form inputs, tables, badges, empty states, loading states, dialogs, and headers are copy-pasted ad hoc across 6 pages (`CreateOrderPage`, `OrderManagementPage`, `FraudReviewPage`, `OrderDetailsPage`, `DashboardPage`, `AgentMonitoringPage`) with inconsistent control heights, paddings, and border radii.
4. **Incomplete Backend Contract Coverage in UI:**
   - **Authentication & RBAC:** API client supports JWT Bearer auth ([api/index.ts](frontend/src/api/index.ts)), yet there is no sign-in dialog, token refresh handling, role-gated navigation (`fraud_auditor`/`admin` vs `customer`), or persistent operator identity bar.
   - **Async 202 vs Sync Pipeline & Server Pagination:** `POST /api/orders` (`202 Accepted` Celery worker dispatch), `GET /api/orders` server-side `status` filter / `sort_by` / `limit` / `offset`, `GET /api/orders/{id}.events` state-machine timeline, `/api/fraud-review/queue|approve|reject`, and `/health` + `/ready` probes are not surfaced systematically.
   - **Browser `alert()` / `confirm()` Calls:** Mutating actions (`Reset Baseline Data`, `Reject Order`) use native blocking browser dialogs instead of accessible confirmation modals and non-blocking toast notifications.

---

## 2. Target Redesign Architecture

1. **Centralized Semantic Design System (`index.css`):**
   - Light-first enterprise palette (`#F7F8FA` app canvas, `#FFFFFF` surfaces, `#182230` primary ink, `#64748B` secondary, `#94A3B8` muted, `#E2E8F0` hairlines, `#284B78` primary accent / `#203C61` hover, semantic `#15803D`, `#B45309`, `#B91C1C`, `#2563EB`), `Inter` typography scale (`24–28px` / `16–18px` / `14px` / `13px` / `12px`), `tabular-nums`, selective `JetBrains Mono` / monospace for IDs & SKUs, strict `4px` spacing & `6px` control radius.
2. **Typed Component Primitives (`frontend/src/components/ui/`):**
   - Complete accessible suite: `Button`, `IconButton`, `Input`, `Select`, `Checkbox`, `SearchField`, `Badge`, `StatusBadge`, `Tooltip`, `Dialog`, `Drawer`, `DropdownMenu`, `Tabs`, `DataTable`, `Pagination`, `EmptyState`, `ErrorState`, `Skeleton`, `PageHeader`, `SectionHeader`, `MetricCard`, `ConfirmDialog`, `Toast` (`ToastProvider`).
3. **Enterprise Workspace Shell (`AppShell`, `Sidebar`, `Topbar`, `OrderFlowLogo`):**
   - Collapsible `232px` desktop sidebar (`64px` collapsed) with custom geometric `OrderFlowLogo` SVG, logical grouping (**WORKSPACE**: Overview, Orders, Create Order, Inventory; **OPERATIONS**: Fraud Review, Order Details; **SYSTEM**: Agent Telemetry, System Health), role-aware visibility, WebSocket health indicator, global command/order search, account sign-in/role menu, and mobile drawer.
4. **Refactored Operational Views & Full Backend Integration:**
   - Replace native `alert()`/`confirm()` with `ConfirmDialog` and `Toast`.
   - Wire both Async (`POST /api/orders` 202 + live poll) and Sync (`POST /api/orders/process`) execution modes, server-side pagination/sorting in Orders, full `OrderEvent` audit timeline + `Inventory` catalog view + `/api/fraud-review` compliance queue + `/health` & `/ready` & run-logs System Health view.
   - Eliminate all `oxlint` warnings (`react/set-state-in-effect`, `react/immutability`, `exhaustive-deps`) and verify Vitest + Playwright E2E compatibility.
