export interface OrderItemState {
  product_id?: string | null;
  sku: string;
  name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
}

export interface AddressState {
  street: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
}

export interface PaymentState {
  payment_method: string;
  payment_status: string;
  card_last4?: string;
  transaction_token?: string;
  billing_address?: AddressState;
}

export interface AgentLogEntry {
  agent_name: string;
  action: string;
  status: string;
  message: string;
  execution_time_ms: number;
  timestamp: string;
  details?: Record<string, unknown>;
}

export interface SubstituteRecommendation {
  original_sku: string;
  substitute_sku: string;
  substitute_name: string;
  substitute_price: number;
  reason: string;
}

export interface BackorderProposal {
  sku: string;
  product_name: string;
  requested_quantity: number;
  available_quantity: number;
  estimated_restock_days: number;
}

export interface NotificationDraft {
  channel: string;
  recipient_email?: string;
  recipient_phone?: string;
  subject: string;
  body: string;
  sms_summary: string;
  status: string;
  intent: string;
  created_at?: string;
}

export interface OrderState {
  order_id: string;
  customer_id: string;
  customer_name?: string;
  customer_email?: string;
  customer_phone?: string;
  items: OrderItemState[];
  shipping_address: AddressState;
  payment_information: PaymentState;
  coupon_code?: string;
  validation_status: string;
  inventory_status: string;
  fraud_status: string;
  pricing_status: string;
  dispatch_status: string;
  fraud_score: number;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  shipping_cost: number;
  final_amount: number;
  hold_reason?: string;
  tracking_id?: string;
  carrier?: string;
  shipping_method?: string;
  review_status?: string;
  substitute_recommendations: SubstituteRecommendation[];
  backorder_proposals: BackorderProposal[];
  fraud_risk_factors: string[];
  fraud_ai_reasoning?: string;
  customer_notification_draft?: NotificationDraft;
  agent_execution_logs: AgentLogEntry[];
}

export interface AsyncOrderAccepted {
  order_id: string;
  status: string;
  message: string;
  correlation_id?: string;
}

export interface CustomerHistoryStats {
  customer_id: string;
  total_orders: number;
  successful_orders: number;
  suspicious_orders: number;
  failed_payment_attempts: number;
  total_spent: number;
  average_order_value: number;
  suspicion_rate: number;
  risk_tier: string;
  prior_orders: Array<{
    id: string;
    order_id: string;
    status: string;
    amount: number;
    is_suspicious: boolean;
    failed_payment_attempts: number;
    notes?: string;
    created_at: string;
  }>;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone?: string;
  address: string;
  billing_address?: string;
  status: string;
  created_at: string;
  history_stats?: CustomerHistoryStats;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  description?: string;
  price: number;
  stock_quantity: number;
  storefront_visible?: boolean;
  reserved_quantity?: number;
  on_hand_quantity?: number;
  low_stock_threshold?: number;
  stock_status?: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK";
  substitute_sku?: string;
  category?: string;
  is_active: boolean;
}

export interface ProductReservationItem {
  id: string;
  order_id: string;
  sku: string;
  quantity_reserved: number;
  status: string;
  order_status?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ProductReservationsResponse {
  product: Product;
  reservations: ProductReservationItem[];
}

export interface OrderSummary {
  order_id: string;
  customer_id: string;
  customer_name?: string;
  item_count?: number;
  status: string;
  final_amount: number;
  fraud_score: number;
  hold_reason?: string;
  tracking_id?: string;
  created_at: string;
}

export interface OrdersPageResponse {
  items: OrderSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface OrderEvent {
  id: string;
  from_status: string | null;
  to_status: string;
  actor: string;
  reason?: string;
  created_at: string;
}

export interface DashboardAnalytics {
  total_orders: number;
  completed_orders: number;
  held_orders: number;
  pending_orders: number;
  failed_orders?: number;
  total_revenue: number;
  average_order_value: number;
  fraud_stats: {
    total_evaluated: number;
    high_risk_count: number;
    medium_risk_count: number;
    low_risk_count: number;
    average_fraud_score: number;
    escalation_rate: number;
  };
  status_distribution: Array<{ name: string; value: number; color: string }>;
  risk_distribution: Array<{ tier: string; count: number; color: string }>;
  exception_breakdown?: Array<{ status: string; label: string; count: number }>;
  daily_throughput?: Array<{ date: string; dispatched: number; exceptions: number; total: number }>;
  retry_stats?: {
    retried_orders: number;
    outbox_pending: number;
    outbox_failed: number;
  };
  recent_activity: Array<{
    id: string;
    order_id: string;
    agent_name: string;
    action: string;
    status: string;
    message: string;
    execution_time_ms: number;
    timestamp: string;
  }>;
}

export interface AgentTelemetryItem {
  agent_name: string;
  total_executions: number;
  successful_executions: number;
  held_or_warning_executions: number;
  failed_executions: number;
  average_latency_ms: number;
  status: string;
  recent_events: Array<{
    order_id: string;
    action: string;
    status: string;
    message: string;
    execution_time_ms: number;
    timestamp: string;
  }>;
}

export interface AgentsTelemetryResponse {
  framework: string;
  version: string;
  agents: AgentTelemetryItem[];
}

export interface FullOrderDetails {
  order_id: string;
  customer_id: string;
  status: string;
  retry_count?: number;
  shipping_address: string;
  billing_address?: string;
  payment_method: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  shipping_cost: number;
  total_amount: number;
  fraud_score: number;
  hold_reason?: string;
  tracking_id?: string;
  created_at: string;
  items: Array<{
    sku: string;
    name: string;
    quantity: number;
    unit_price: number;
    total_price: number;
  }>;
  agent_logs: Array<{
    agent_name: string;
    action: string;
    status: string;
    message: string;
    details?: string | Record<string, unknown>;
    execution_time_ms: number;
    created_at: string;
  }>;
  events?: OrderEvent[];
  shipment?: {
    tracking_id: string;
    carrier: string;
    shipping_method: string;
    status: string;
    estimated_delivery?: string;
    dispatch_notes?: string;
  } | null;
  fraud_reviews: Array<{
    fraud_score: number;
    risk_level: string;
    reasons: string[] | string;
    ai_explanation?: string;
    decision: string;
  }>;
  notification_draft?: NotificationDraft;
}

export interface HeldOrder {
  order_id: string;
  customer_id: string;
  customer_name?: string;
  customer_email?: string;
  shipping_address?: string;
  total_amount?: number;
  status: string;
  hold_reason?: string;
  fraud_score: number;
  created_at: string;
  items?: Array<{
    sku: string;
    name: string;
    quantity: number;
    unit_price: number;
    total_price: number;
  }>;
  fraud_reviews: Array<{
    fraud_score: number;
    risk_level: string;
    reasons: string[] | string;
    ai_explanation?: string;
    decision: string;
  }>;
  notification_draft?: NotificationDraft;
}

export interface AuthSession {
  access_token: string;
  token_type?: string;
  role: string;
  email: string;
  customer_id?: string | null;
}

export interface SystemHealthResponse {
  status: string;
  app_name: string;
  build_version: string;
  environment: string;
}

export interface SystemReadyResponse {
  status: string;
  checks: {
    database: string;
    redis: string;
    schema?: string;
  };
}

export interface RunLogSummary {
  order_id: string;
  customer_id: string;
  status: string;
  total_amount: number;
  fraud_score: number;
  tracking_id?: string | null;
  created_at?: string | null;
}

export interface AuthCapabilities {
  demo_mode: boolean;
  environment: string;
  async_order_processing: boolean;
}

export interface AuditEventRecord {
  id: string;
  timestamp: string | null;
  event_type: string;
  entity: string;
  entity_id: string;
  actor: string;
  from_status: string | null;
  to_status: string;
  correlation_id: string;
  reason?: string | null;
  payload: Record<string, unknown>;
}

export interface AuditEventsPageResponse {
  items: AuditEventRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface WorkerJobItem {
  task_id: string;
  order_id: string;
  task_type: string;
  status: string;
  attempt_count: number;
  retry_count: number;
  queued_at: string | null;
  updated_at: string | null;
  execution_duration_ms: number | null;
  failure_reason?: string | null;
}

export interface OutboxEventItem {
  id: string;
  event_type: string;
  aggregate_id: string;
  status: string;
  attempts: number;
  last_error?: string | null;
  created_at: string | null;
  published_at: string | null;
}

export interface OperationsQueueResponse {
  summary: {
    queued: number;
    active: number;
    retrying: number;
    dead_letter: number;
    failed: number;
    dispatched: number;
    outbox_pending: number;
    outbox_failed: number;
    outbox_published: number;
    redis_queue_depth: number | null;
    celery_workers_online: number | null;
    execution_mode: string;
  };
  jobs: WorkerJobItem[];
  outbox_events: OutboxEventItem[];
}

export interface ServiceStateItem {
  name: string;
  status: "OPERATIONAL" | "DEGRADED" | "UNAVAILABLE" | "UNKNOWN" | string;
  latency_ms: number | null;
  detail: string;
}

export interface OperationsHealthSummary {
  checked_at: string;
  environment: string;
  execution_mode: string;
  grafana_url: string | null;
  services: ServiceStateItem[];
  metrics: {
    total_orders: number;
    dispatched_orders: number;
    error_orders: number;
    error_rate_pct: number;
    retried_orders: number;
    pending_outbox: number;
  };
}

export interface AppNotification {
  id: string;
  order_id: string;
  order_status: string;
  channel: string;
  subject: string;
  body: string;
  delivery_status: string;
  timestamp: string | null;
}

export interface AnalyticsOverviewResponse {
  window_days: number;
  summary: {
    total_orders: number;
    dispatched_orders: number;
    success_rate_pct: number;
    total_value: number;
    in_progress: number;
    pending_fraud_reviews: number;
    out_of_stock_count: number;
    failed_orders: number;
    retried_orders: number;
    avg_order_latency_ms: number;
    previous_period_orders: number;
    previous_period_dispatched: number;
  };
  daily_trends: Array<{
    date: string;
    orders: number;
    dispatched: number;
    failed: number;
    revenue: number;
  }>;
  status_distribution: Array<{ status: string; count: number }>;
  latency_distribution: Array<{ bucket: string; count: number }>;
  stage_durations: Array<{
    stage: string;
    executions: number;
    avg_ms: number;
    max_ms: number;
  }>;
  top_products: Array<{
    sku: string;
    name: string;
    units: number;
    revenue: number;
    orders: number;
  }>;
  reservation_outcomes: Array<{ status: string; count: number }>;
  fraud_breakdown: Array<{ risk_level: string; decision: string; count: number }>;
  failure_categories: Array<{ category: string; status: string; count: number }>;
}
