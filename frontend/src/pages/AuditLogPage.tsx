import React, { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Copy, RefreshCw, ScrollText } from "lucide-react";
import { ApiError, fetchAuditEvents } from "../api";
import { queryKeys } from "../api/queryClient";
import type { AuditEventRecord } from "../types";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  StatusBadge,
  useToast,
} from "../components/ui";

interface AuditLogPageProps {
  onViewOrder: (orderId: string) => void;
  onRequireAuth?: () => void;
}

const PAGE_LIMIT = 25;

export const AuditLogPage: React.FC<AuditLogPageProps> = ({
  onViewOrder,
  onRequireAuth,
}) => {
  const { pushToast } = useToast();
  const [orderFilter, setOrderFilter] = useState("");
  const [debouncedOrder, setDebouncedOrder] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [debouncedActor, setDebouncedActor] = useState("");
  const [corrFilter, setCorrFilter] = useState("");
  const [debouncedCorr, setDebouncedCorr] = useState("");
  const [eventType, setEventType] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [offset, setOffset] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedOrder(orderFilter.trim());
      setDebouncedActor(actorFilter.trim());
      setDebouncedCorr(corrFilter.trim());
      setOffset(0);
    }, 220);
    return () => window.clearTimeout(t);
  }, [orderFilter, actorFilter, corrFilter]);

  const queryParams = {
    limit: PAGE_LIMIT,
    offset,
    order_id: debouncedOrder || undefined,
    actor: debouncedActor || undefined,
    correlation_id: debouncedCorr || undefined,
    event_type: eventType !== "ALL" ? eventType : undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
  };

  const {
    data,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.auditEvents(queryParams),
    queryFn: ({ signal }) => fetchAuditEvents({ ...queryParams, signal }),
    placeholderData: keepPreviousData,
  });

  const copyIdentifier = (label: string, val: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(val).catch(() => {});
    }
    pushToast("info", `Copied ${label}`, val);
  };

  const events: AuditEventRecord[] = data?.items ?? [];
  const total = data?.total ?? 0;

  const isAuthError =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Log Explorer"
        description="Read-only, sanitized ledger of immutable order state transitions and transactional outbox publications."
        meta={
          <Badge tone="neutral" mono>
            READ-ONLY · {total} EVENTS
          </Badge>
        }
        actions={
          <Button
            size="sm"
            variant="secondary"
            loading={isFetching}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => refetch()}
          >
            Refresh
          </Button>
        }
      />

      {/* Filter Bar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 shadow-[var(--shadow-subtle)]">
        <Input
          label="Order ID"
          value={orderFilter}
          onChange={(e) => setOrderFilter(e.target.value)}
          placeholder="ORD-..."
          className="font-mono"
        />
        <Select
          label="Event Stream"
          value={eventType}
          onChange={(e) => {
            setEventType(e.target.value);
            setOffset(0);
          }}
        >
          <option value="ALL">All Events</option>
          <option value="ORDER_STATE">Order State Transitions</option>
          <option value="OUTBOX">Outbox Relay Events</option>
        </Select>
        <Input
          label="Actor"
          value={actorFilter}
          onChange={(e) => setActorFilter(e.target.value)}
          placeholder="ValidationAgent / email"
        />
        <Input
          label="Correlation ID"
          value={corrFilter}
          onChange={(e) => setCorrFilter(e.target.value)}
          placeholder="CORR-..."
          className="font-mono"
        />
        <Input
          label="Date From"
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setOffset(0);
          }}
        />
        <Input
          label="Date To"
          type="date"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setOffset(0);
          }}
        />
      </div>

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between">
          <div className="text-[13px] text-[var(--text-secondary)]">
            {error instanceof Error ? error.message : "Staff role required."}
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load audit events"}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <Skeleton className="h-72 w-full" />
      ) : events.length === 0 ? (
        <EmptyState
          title="No audit events match your filters"
          description="Adjust date range, actor, order ID, or correlation ID filters."
          icon={<ScrollText className="w-6 h-6" />}
        />
      ) : (
        <div className="space-y-3">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] overflow-x-auto shadow-[var(--shadow-subtle)]">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-[var(--border-default)] bg-[var(--bg-hover)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Entity ID</th>
                  <th className="py-2.5 px-3">Actor</th>
                  <th className="py-2.5 px-3">Transition</th>
                  <th className="py-2.5 px-3">Correlation ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {events.map((ev) => {
                  const isOpen = expandedId === ev.id;
                  return (
                    <React.Fragment key={ev.id}>
                      <tr
                        onClick={() => setExpandedId(isOpen ? null : ev.id)}
                        className="hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-3 font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                          {ev.timestamp ? new Date(ev.timestamp).toLocaleString() : "—"}
                        </td>
                        <td className="py-2.5 px-3">
                          <Badge tone="neutral" mono>
                            {ev.event_type}
                          </Badge>
                        </td>
                        <td
                          className="py-2.5 px-3 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onViewOrder(ev.entity_id)}
                              className="font-mono font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                            >
                              {ev.entity_id}
                            </button>
                            <button
                              type="button"
                              aria-label={`Copy ${ev.entity_id}`}
                              onClick={() => copyIdentifier("Entity ID", ev.entity_id)}
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">
                          {ev.actor}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {ev.from_status && (
                              <>
                                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                                  {ev.from_status}
                                </span>
                                <span className="text-[var(--text-muted)]">→</span>
                              </>
                            )}
                            <StatusBadge status={ev.to_status} />
                          </div>
                        </td>
                        <td
                          className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-secondary)] whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <span>{ev.correlation_id}</span>
                            <button
                              type="button"
                              aria-label={`Copy ${ev.correlation_id}`}
                              onClick={() => copyIdentifier("Correlation ID", ev.correlation_id)}
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-[var(--bg-hover)]">
                          <td colSpan={6} className="p-3.5 border-t border-[var(--border-default)]">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                              Sanitized Event Payload ({ev.id})
                            </div>
                            <pre className="text-[11px] font-mono text-[var(--text-primary)] whitespace-pre-wrap break-all bg-[var(--bg-surface)] p-3 rounded-[6px] border border-[var(--border-default)]">
                              {JSON.stringify(ev.payload, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            total={total}
            limit={PAGE_LIMIT}
            offset={offset}
            onPageChange={setOffset}
          />
        </div>
      )}
    </div>
  );
};
