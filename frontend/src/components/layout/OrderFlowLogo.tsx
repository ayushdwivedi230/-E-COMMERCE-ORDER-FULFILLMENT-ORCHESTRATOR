import React from "react";

interface OrderFlowLogoProps {
  compact?: boolean;
  onDark?: boolean;
}

export const OrderFlowLogo: React.FC<OrderFlowLogoProps> = ({
  compact = false,
  onDark = false,
}) => {
  return (
    <div className="of-logo flex items-center gap-2.5 select-none">
      <div className="of-logo__mark">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path d="m12 3 8 4.6v8.8L12 21l-8-4.6V7.6L12 3Z" stroke="#eff6ea" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="m4 7.6 8 4.6 8-4.6M12 12.2V21M8 5.3l8 4.6" stroke="#aadebd" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      </div>
      {!compact && (
        <div className="flex flex-col leading-none">
          <span
            className={`text-[15px] font-semibold tracking-tight ${
              onDark ? "text-white" : "text-[var(--text-primary)]"
            }`}
          >
            OrderFlow AI
          </span>
        </div>
      )}
    </div>
  );
};
