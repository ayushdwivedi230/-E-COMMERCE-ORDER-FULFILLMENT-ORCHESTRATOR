import React from "react";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "error" | "info";

interface BadgeProps {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
  mono?: boolean;
}

const TONE_MAP: Record<BadgeTone, string> = {
  neutral:
    "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-default)]",
  accent:
    "bg-[var(--accent-tint)] text-[var(--accent-primary)] border-[var(--accent-primary)]/25",
  success:
    "bg-[var(--status-success-bg)] text-[var(--status-success)] border-[var(--status-success-border)]",
  warning:
    "bg-[var(--status-warning-bg)] text-[var(--status-warning)] border-[var(--status-warning-border)]",
  error:
    "bg-[var(--status-error-bg)] text-[var(--status-error)] border-[var(--status-error-border)]",
  info:
    "bg-[var(--status-info-bg)] text-[var(--status-info)] border-[var(--status-info-border)]",
};

export const Badge: React.FC<BadgeProps> = ({
  tone = "neutral",
  children,
  className = "",
  mono = false,
}) => {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] border text-[11px] font-medium leading-4 whitespace-nowrap ${
        mono ? "font-mono" : ""
      } ${TONE_MAP[tone]} ${className}`}
    >
      {children}
    </span>
  );
};

export const StatusBadge: React.FC<{ status: string; className?: string }> = ({
  status,
  className = "",
}) => {
  const normalized = (status || "UNKNOWN").toUpperCase();
  let tone: BadgeTone = "neutral";
  let dotColor = "bg-[var(--text-muted)]";

  if (
    [
      "DISPATCHED",
      "CONFIRMED",
      "PASSED",
      "APPROVED",
      "APPROVED_OVERRIDE",
      "LOW",
      "LOW_RISK",
      "HEALTHY",
      "READY",
      "UP",
      "OPERATIONAL",
      "PUBLISHED",
      "DELIVERED",
      "SUCCESS",
      "RESERVED",
      "COMMITTED",
      "IN_STOCK",
    ].includes(normalized)
  ) {
    tone = "success";
    dotColor = "bg-[var(--status-success)]";
  } else if (
    [
      "HELD",
      "HELD_FOR_REVIEW",
      "REJECTED_FRAUD",
      "FAILED",
      "FAILED_VALIDATION",
      "DEAD_LETTER",
      "OUT_OF_STOCK",
      "HIGH",
      "HIGH_RISK",
      "HIGH_RISK_HELD",
      "DOWN",
      "UNAVAILABLE",
      "CANCELLED",
    ].includes(normalized)
  ) {
    tone = "error";
    dotColor = "bg-[var(--status-error)]";
  } else if (
    [
      "RETRYING",
      "DEGRADED",
      "PENDING",
      "WARNING",
      "MEDIUM",
      "MEDIUM_RISK",
      "SUBSTITUTE_RECOMMENDED",
      "BACKORDER_PROPOSED",
      "LOW_STOCK",
      "FLAGGED",
    ].includes(normalized)
  ) {
    tone = "warning";
    dotColor = "bg-[var(--status-warning)]";
  } else if (["RECEIVED", "VALIDATED", "FRAUD_CHECKED", "PRICED", "PROCESSING"].includes(normalized)) {
    tone = "info";
    dotColor = "bg-[var(--status-info)]";
  }

  return (
    <Badge tone={tone} mono className={className}>
      <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
      <span>{normalized}</span>
    </Badge>
  );
};
