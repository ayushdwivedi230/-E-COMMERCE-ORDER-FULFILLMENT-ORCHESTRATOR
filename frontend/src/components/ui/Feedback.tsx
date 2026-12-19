import React from "react";
import { AlertCircle, Inbox, RefreshCw } from "lucide-react";
import { Button } from "./Button";

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon,
  action,
}) => {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 border border-dashed border-[var(--border-default)] rounded-[6px] bg-[var(--bg-surface)]">
      <div className="w-9 h-9 rounded-[6px] bg-[var(--bg-subtle)] text-[var(--text-secondary)] flex items-center justify-center mb-3">
        {icon || <Inbox className="w-4 h-4" />}
      </div>
      <div className="text-sm font-semibold text-[var(--text-primary)]">{title}</div>
      {description && (
        <p className="text-[13px] text-[var(--text-secondary)] mt-1 max-w-md">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
};

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = "Unable to load data",
  message,
  onRetry,
}) => {
  return (
    <div className="border border-[var(--status-error-border)] bg-[var(--status-error-bg)] rounded-[6px] p-4 flex items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        <AlertCircle className="w-4 h-4 text-[var(--status-error)] mt-0.5 shrink-0" />
        <div>
          <div className="text-sm font-semibold text-[var(--status-error)]">{title}</div>
          <p className="text-[13px] text-[var(--text-primary)] mt-0.5">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button
          size="sm"
          variant="secondary"
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          onClick={onRetry}
        >
          Retry
        </Button>
      )}
    </div>
  );
};

export const Skeleton: React.FC<{ className?: string }> = ({ className = "" }) => (
  <div
    className={`rounded-[4px] bg-[var(--bg-subtle)] animate-pulse ${className}`}
    aria-hidden="true"
  />
);

export const Tooltip: React.FC<{ content: string; children: React.ReactNode }> = ({
  content,
  children,
}) => (
  <span title={content} className="inline-flex items-center">
    {children}
  </span>
);
