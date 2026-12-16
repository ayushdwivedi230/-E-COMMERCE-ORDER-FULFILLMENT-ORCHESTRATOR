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
    <div className="flex items-center gap-2.5 select-none">
      <div className="w-8 h-8 rounded-[8px] bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shrink-0 shadow-sm">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="11" height="6" rx="1.5" fill="white" />
          <rect x="10" y="14" width="11" height="6" rx="1.5" fill="#99F6E4" />
          <path
            d="M14 7H17.5C18.6046 7 19.5 7.89543 19.5 9V11.5"
            stroke="white"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M10 17H6.5C5.39543 17 4.5 16.1046 4.5 15V12.5"
            stroke="#99F6E4"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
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
          <span
            className={`text-[10px] font-medium tracking-wider uppercase mt-0.5 ${
              onDark ? "text-blue-200/70" : "text-[var(--text-muted)]"
            }`}
          >
            Command Center
          </span>
        </div>
      )}
    </div>
  );
};
