import React from "react";

interface OrderFlowLogoProps {
  compact?: boolean;
}

export const OrderFlowLogo: React.FC<OrderFlowLogoProps> = ({ compact = false }) => {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <svg
        width="28"
        height="28"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="OrderFlow Logo"
        className="shrink-0"
      >
        <rect width="28" height="28" rx="6" fill="var(--accent-primary)" />
        <path
          d="M7.5 10.5H15.5M15.5 10.5L13 8M15.5 10.5L13 13"
          stroke="#FFFFFF"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M20.5 17.5H12.5M12.5 17.5L15 15M12.5 17.5L15 20"
          stroke="#CBD5E1"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="20" cy="10.5" r="2" fill="#FFFFFF" />
        <circle cx="8" cy="17.5" r="2" fill="#CBD5E1" />
      </svg>

      {!compact && (
        <div className="min-w-0 leading-tight">
          <div className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)] truncate">
            OrderFlow
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] truncate">
            Fulfillment Ops
          </div>
        </div>
      )}
    </div>
  );
};
