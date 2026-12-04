import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers, Play, RefreshCw } from "lucide-react";
import { ApiError, fetchOperationsQueue, triggerOutboxRelay } from "../api";
import { queryKeys } from "../api/queryClient";
import type { OutboxEventItem, WorkerJobItem } from "../types";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  MetricCard,
  PageHeader,
  Skeleton,
  StatusBadge,
  Tabs,
  useToast,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface WorkerQueuePageProps {
  onViewOrder: (orderId: string) => void;
  onRequireAuth?: () => void;
}

export const WorkerQueuePage: React.FC<WorkerQueuePageProps> = ({
  onViewOrder,
  onRequireAuth,
}) => {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"jobs" | "outbox">("jobs");

  const {
    data,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.operationsQueue,
    queryFn: ({ signal }) => fetchOperationsQueue(signal),
    refetchInterval: 15_000,
  });

  const relayMutation = useMutation({
    mutationFn: () => triggerOutboxRelay(),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: queryKeys.operationsQueue });
      await qc.invalidateQueries({ queryKey: queryKeys.notifications });
      pushToast(
        "success",
        "Outbox Relay Executed",
        `Processed: ${JSON.stringify(res.relayed_count)}`,
      );
    },
    onError: (err: unknown) => {
      pushToast(
        "error",
        "Outbox Relay Failed",
        err instanceof Error ? err.message : "Could not run outbox relay",
      );
    },
  });

  const jobColumns: ColumnDef<WorkerJobItem>[] = [
    {
      key: "task_id",
      header: "Correlation / Task ID",
      render: (j) => (
        <span className="font-mono text-[11px] text-[var(--text-secondary)]">{j.task_id}</span>
      ),
    },
    {
      key: "order_id",
      header: "Order ID",
      render: (j) => (
        <span className="font-mono text-[12px] font-semibold text-[var(--accent-primary)]">
          {j.order_id}
        </span>
      ),
    },
    {
      key: "status",
      header: "State",
      render: (j) => <StatusBadge status={j.status} />,
    },
    {
      key: "attempts",
      header: "Attempts",
      align: "right",
      render: (j) => (
        <span className="font-mono text-[12px] tabular-nums">
          {j.attempt_count} ({j.retry_count} retries)
        </span>
      ),
    },
    {
      key: "duration",
      header: "Duration",
      align: "right",
      render: (j) => (
        <span className="font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
          {j.execution_duration_ms !== null ? `${j.execution_duration_ms} ms` : "—"}
        </span>
      ),
    },
    {
      key: "failure",
      header: "Sanitized Notes",
      render: (j) => (
        <span className="text-[12px] text-[var(--text-secondary)] block max-w-xs truncate">
          {j.failure_reason || "Clean execution"}
        </span>
      ),
    },
  ];

  const outboxColumns: ColumnDef<OutboxEventItem>[] = [
    {
      key: "id",
      header: "Outbox ID",
      render: (e) => <span className="font-mono text-[11px] text-[var(--text-muted)]">{e.id}</span>,
    },
    {
      key: "event_type",
      header: "Event Type",
      render: (e) => <Badge tone="neutral" mono>{e.event_type}</Badge>,
    },
    {
      key: "aggregate_id",
      header: "Order ID",
      render: (e) => (
        <span className="font-mono text-[12px] font-semibold text-[var(--accent-primary)]">
          {e.aggregate_id}
        </span>
      ),
    },
    {
      key: "status",
      header: "Relay Status",
      render: (e) => <StatusBadge status={e.status} />,
    },
    {
      key: "attempts",
      header: "Attempts",
      align: "right",
      render: (e) => <span className="font-mono text-[12px] tabular-nums">{e.attempts}</span>,
    },
    {
      key: "published_at",
      header: "Published",
      align: "right",
      render: (e) => (
        <span className="font-mono text-[11px] text-[var(--text-muted)]">
          {e.published_at ? new Date(e.published_at).toLocaleString() : e.last_error || "Pending"}
        </span>
      ),
    },
  ];

  const isAuthError =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Worker & Outbox Queue"
        description="Real persisted task lifecycle telemetry derived from Order state machine rows, transactional outbox queue, and Redis broker depth."
        meta={
          data && (
            <Badge tone="accent" mono>
              {data.summary.execution_mode}
            </Badge>
          )
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={relayMutation.isPending}
              leftIcon={<Play className="w-3.5 h-3.5" />}
              onClick={() => relayMutation.mutate()}
            >
              Relay Pending Outbox
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={isFetching}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => refetch()}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between">
          <div className="text-[13px] text-[var(--text-secondary)]">
            {error instanceof Error ? error.message : "Administrator role required."}
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to inspect worker queue"}
          onRetry={() => refetch()}
        />
      ) : isLoading || !data ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <MetricCard label="Queued (RECEIVED)" value={data.summary.queued} />
            <MetricCard label="Active Stages" value={data.summary.active} tone="info" />
            <MetricCard
              label="Retrying"
              value={data.summary.retrying}
              tone={data.summary.retrying > 0 ? "warning" : "default"}
            />
            <MetricCard
              label="Dead-Letter"
              value={data.summary.dead_letter}
              tone={data.summary.dead_letter > 0 ? "error" : "default"}
            />
            <MetricCard
              label="Outbox Pending"
              value={data.summary.outbox_pending}
              sublabel={`${data.summary.outbox_published} published`}
            />
            <MetricCard
              label="Redis Broker Queue"
              value={
                data.summary.redis_queue_depth !== null
                  ? data.summary.redis_queue_depth
                  : "Offline"
              }
              sublabel={
                data.summary.celery_workers_online !== null
                  ? `${data.summary.celery_workers_online} worker(s)`
                  : "Broker unreachable"
              }
            />
          </div>

          <div className="flex items-center justify-between">
            <Tabs
              value={tab}
              onChange={(v) => setTab(v as "jobs" | "outbox")}
              items={[
                { id: "jobs", label: `Order Worker Jobs (${data.jobs.length})` },
                { id: "outbox", label: `Outbox Queue (${data.outbox_events.length})` },
              ]}
            />
          </div>

          {tab === "jobs" ? (
            data.jobs.length === 0 ? (
              <EmptyState
                title="No worker jobs recorded yet"
                icon={<Layers className="w-6 h-6" />}
              />
            ) : (
              <DataTable
                columns={jobColumns}
                rows={data.jobs}
                rowKey={(j) => j.order_id}
                onRowClick={(j) => onViewOrder(j.order_id)}
              />
            )
          ) : data.outbox_events.length === 0 ? (
            <EmptyState
              title="Outbox table is empty"
              description="Notifications emitted during order state transitions appear here."
            />
          ) : (
            <DataTable
              columns={outboxColumns}
              rows={data.outbox_events}
              rowKey={(e) => e.id}
              onRowClick={(e) => onViewOrder(e.aggregate_id)}
            />
          )}
        </>
      )}
    </div>
  );
};
