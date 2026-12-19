# OrderFlow AI technical audit

## Baseline

The audit started from commit `0d1e7da` on `feat/visual-command-center`. That checkout contains FastAPI, SQLAlchemy, Alembic, PostgreSQL, Celery, Redis, React, TanStack Query, and a React Flow fulfillment canvas. The order pipeline runs validation, inventory reservation, fraud scoring, pricing, dispatch coordination, and notification. SQL records supply order transitions, inventory reservations, agent traces, and the notification outbox. The existing UI includes orders, inventory, analytics, review, queue and system health pages. Prometheus and Grafana configuration is checked in.

The baseline backend suite passed 384 tests and skipped the PostgreSQL-only concurrency test under SQLite. The frontend production build and lint completed. Vitest initially attempted to write into the Windows user profile. A temporary workspace marker and a workspace-local Vitest data directory allowed subsequent runs.

## Subsystem review

| Subsystem | Existing implementation | Follow-up |
| --- | --- | --- |
| Agents and LLM gateway | Validation, inventory, fraud, pricing, dispatch and notification run inside the existing pipeline. The LLM gateway augments explanations and notification copy. | Verify configured providers using sandbox credentials. Establish evaluation results for model and prompt versions before exposing more tools. |
| Inventory and transitions | The inventory service locks PostgreSQL rows and records reservations. The state machine persists order transitions. | Audit recovery across every commit boundary when restarting orders after worker crashes. The 50-client test covers concurrent submissions against one SKU. |
| Idempotency and outbox | A database record claims each submission key. Notification rows use an independent outbox consumer. | Define ownership scope for idempotency records and reconcile abandoned in-progress claims. Broker publication of order jobs needs a durable handoff. |
| Customer memory and catalog | The customer directory computes history summaries per customer. The catalog loads products and enriches them with reservation data before applying filters. | Bound directory and catalog work as row counts grow. Measure SQL query counts and response sizes using realistic datasets. |
| Browser and operational API | The UI uses role-aware routes, an order ledger, a command palette, a fulfillment canvas and operational pages. | Complete end-to-end and accessibility coverage for each role, major page and viewport. |
| Deployment and observability | Existing Compose, Render, CI, Prometheus and Grafana definitions support the current service layout. | Verify service health and queue behavior with a live Redis broker and worker. Docker's engine endpoint was unavailable during this verification, so browser testing used native PostgreSQL and the application processes directly. |

## Confirmed findings

| Priority | Finding | Remediation and evidence |
| --- | --- | --- |
| Critical | Public registration could associate a new login with an existing customer record. | Registration creates a new customer in the same transaction as its login and session. The API rejects client-supplied associations. A database constraint enforces one account per customer. An operator-issued invitation goes to an independently verified recipient and is bound to one customer record. Regression tests cover all three boundaries in `test_browser_sessions.py`. |
| High | The unauthenticated WebSocket broadcast order data to the entire connection pool. | Origin validation and a short-lived ticket gate the connection. Each refresh signal is derived from events the principal may access. Messages contain a kind and per-connection sequence only. The stream regression test checks authorization and observes committed activity across independent database sessions. |
| High | Refresh tokens were reusable through their full TTL and persisted in frontend local storage. | Rotating opaque credentials use durable, hashed records. Reuse revokes the session and its access tokens. The browser keeps the access token in memory and stores the refresh credential in an HttpOnly cookie. Session and frontend tests cover these changes. |
| High | Account recovery had no expiring, single-use reset mechanism. | The support-issued password reset expires after 30 minutes, stores a digest, consumes the credential in the password update transaction, and revokes existing sessions. |
| High | API startup called the demo seeder even in production. Existing demo accounts used documented passwords. | Startup seeds only when demo mode is enabled. Authentication denies known seed accounts when demo mode is disabled. Production configuration rejects debug mode, demo mode and enabled fake reasoning. |
| Medium | Redis limiting performed synchronous I/O and permanently downgraded after the first connection failure. | Redis commands are asynchronous and retried on later requests. Each counter and its expiry are written atomically. Production login, registration and refresh return `503` when Redis is unavailable. Other routes retain a bounded per-process fallback. |
| Medium | Auth validation errors could echo input values. | Auth validation errors retain field locations and messages and omit submitted values. |
| High | A successful database write followed by broker failure can leave an accepted order without a queued job. | Open. Order submission currently commits before calling Celery, independently of the notification outbox. Use a durable submission record and verify worker replay idempotency. |
| Medium | Alembic and the API could resolve different databases when both database environment variables were set. | Both now use `settings.effective_database_url`. The migration rehearsal uses a disposable database. |

## Risks still requiring verification

| Area | Risk or limitation | Priority |
| --- | --- | --- |
| Historical identity links | A valid foreign key or a unique customer link cannot prove that an association made before the fix was legitimate. Review existing links against trusted ownership records. Migration stops if it detects duplicate associations. | High |
| Email identity | Registration validates email syntax and creates an independent identity. For existing accounts, a trusted support operator independently verifies the record's email before issuing and privately delivering an invitation or password reset link. Automated email delivery and self-service verification remain open. | High |
| Approval and payment | Fraud actions have role checks and state transitions. Payment-provider capture and refund correctness, carrier delivery and provider signatures require sandbox integrations. | High |
| Tenant isolation | Current resource scope is global staff access plus per-customer order access. Organization membership and tenant-aware authorization are absent. | High |
| Logs and data handling | Order payloads and run traces can contain customer information. Review retention, production sinks, access policies, and fields emitted by individual agents and provider clients. | High |
| Credential retention | Expired credential digests and account challenges remain available for revocation and audit until records are pruned. Add a documented retention policy and cleanup job. | Medium |
| Outbox and worker recovery | The notification consumer is database-backed. Review broker publication, redelivery after crashes, external side effects, retry budgets and tenant scoping before adding providers. | High |
| Stream scalability | Each open stream polls the latest 32 authorized order event IDs every three seconds. Shared PostgreSQL carries committed events across API and worker processes. Measure database load at representative connection counts before adding a Redis fan-out layer. | Medium |
| Dependency posture | npm reported zero known advisories for resolved production frontend dependencies. pip-audit reported no known advisories for the installed Python environment. Runtime Python dependencies include loose version bounds. Scan the resolved deployment image before release. | Medium |
| Frontend consistency | The existing role-scoped navigation and design tokens are reusable. Refresh behavior changed with browser sessions. Complete the requested responsive and accessibility review against actual routes. | Medium |
| Configuration | Terminate TLS at the ingress and configure trusted proxies explicitly. Browser cookies crossing site boundaries depend on browser third-party cookie policy. A same-site frontend and API avoid that dependency. | Medium |

The refresh protocol follows [RFC 9700 guidance on refresh-token rotation](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14). The WebSocket design follows [OWASP guidance on origin validation and message authorization](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html).
