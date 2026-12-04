import React from "react";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  actions,
  meta,
}) => {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-[var(--border-default)]">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-[24px] font-semibold leading-8 tracking-[-0.015em] text-[var(--text-primary)]">
            {title}
          </h1>
          {meta}
        </div>
        {description && (
          <p className="text-[14px] text-[var(--text-secondary)] mt-1">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>}
    </div>
  );
};

interface SectionHeaderProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  description,
  actions,
  className = "",
}) => {
  return (
    <div className={`flex items-center justify-between gap-4 ${className}`}>
      <div>
        <h2 className="text-[16px] font-semibold leading-6 text-[var(--text-primary)]">{title}</h2>
        {description && (
          <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
};

interface MetricCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  tone?: "default" | "success" | "warning" | "error" | "info";
  onClick?: () => void;
}

const METRIC_VALUE_COLOR: Record<NonNullable<MetricCardProps["tone"]>, string> = {
  default: "text-[var(--text-primary)]",
  success: "text-[var(--status-success)]",
  warning: "text-[var(--status-warning)]",
  error: "text-[var(--status-error)]",
  info: "text-[var(--status-info)]",
};

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  sublabel,
  tone = "default",
  onClick,
}) => {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`text-left w-full bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 shadow-[var(--shadow-subtle)] ${
        onClick
          ? "hover:border-[var(--border-strong)] transition-colors cursor-pointer"
          : ""
      }`}
    >
      <div className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</div>
      <div
        className={`mt-1.5 text-[24px] font-semibold leading-7 tracking-tight tabular-nums ${METRIC_VALUE_COLOR[tone]}`}
      >
        {value}
      </div>
      {sublabel && (
        <div className="mt-1 text-[12px] text-[var(--text-muted)] truncate">{sublabel}</div>
      )}
    </Tag>
  );
};

export interface TabItem {
  id: string;
  label: string;
  count?: number;
}

export const Tabs: React.FC<{
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
}> = ({ items, value, onChange }) => {
  return (
    <div
      className="inline-flex items-center border-b border-[var(--border-default)] w-full gap-6"
      role="tablist"
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`pb-2.5 text-[13px] font-medium border-b-2 -mb-px transition-colors cursor-pointer flex items-center gap-1.5 ${
              active
                ? "border-[var(--accent-primary)] text-[var(--text-primary)] font-semibold"
                : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span>{item.label}</span>
            {item.count !== undefined && (
              <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.2 rounded-[4px] bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
