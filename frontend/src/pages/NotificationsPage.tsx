import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Bell, RefreshCw } from "lucide-react";
import { fetchNotifications } from "../api";
import { queryKeys } from "../api/queryClient";
import { EmptyParcelIllustration } from "../components/illustrations/LogisticsIllustrations";
import { Badge, Button, ErrorState, PageHeader, Skeleton, StatusBadge } from "../components/ui";

interface NotificationsPageProps {
  onViewOrder: (orderId: string) => void;
  onRequireAuth?: () => void;
  userRole?: string | null;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  onViewOrder,
  onRequireAuth,
  userRole,
}) => {
  const { data: items = [], isLoading, isFetching, error, refetch } = useQuery({
    queryKey: queryKeys.notifications,
    queryFn: ({ signal }) => fetchNotifications(50, signal),
    enabled: Boolean(userRole),
  });

  if (!userRole) {
    return (
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-6 flex items-center justify-between">
        <span className="text-[13px] text-[var(--text-secondary)]">
          Sign in to view your order notifications.
        </span>
        {onRequireAuth && (
          <Button size="sm" variant="primary" onClick={onRequireAuth}>
            Sign In
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-page-enter">
      <PageHeader
        title="Notifications Center"
        description="Real transactional outbox and delivered customer notifications scoped to your account."
        meta={
          <Badge tone="info" mono>
            {items.length} RECORDS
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

      {error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load notifications"}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : items.length === 0 ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-10 text-center space-y-2">
          <EmptyParcelIllustration className="w-16 h-16 mx-auto" />
          <div className="text-[14px] font-semibold">No notifications recorded yet</div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Order confirmations, holds, and cancellations appear here automatically.
          </p>
        </div>
      ) : (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] divide-y divide-[var(--border-default)] shadow-[var(--shadow-card)]">
          {items.map((n) => (
            <div
              key={n.id}
              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--bg-hover)] transition-colors"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Bell className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="font-mono text-[12px] font-semibold text-blue-600">
                    {n.order_id}
                  </span>
                  <StatusBadge status={n.delivery_status} />
                  <StatusBadge status={n.order_status} />
                  <Badge tone="neutral" mono>
                    {n.channel}
                  </Badge>
                </div>
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">{n.subject}</div>
                <p className="text-[12px] text-[var(--text-secondary)]">{n.body}</p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-[11px] font-mono text-[var(--text-muted)]">
                  {n.timestamp ? new Date(n.timestamp).toLocaleString() : "—"}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  onClick={() => onViewOrder(n.order_id)}
                >
                  Open Order
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
