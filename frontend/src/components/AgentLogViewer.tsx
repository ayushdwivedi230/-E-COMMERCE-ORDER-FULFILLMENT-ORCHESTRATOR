import React from "react";
import type { AgentLogEntry } from "../types";
import { EmptyState, StatusBadge } from "./ui";

interface AgentLogViewerProps {
  logs: AgentLogEntry[];
}

export const AgentLogViewer: React.FC<AgentLogViewerProps> = ({ logs }) => {
  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 shadow-[var(--shadow-subtle)]">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[13px] font-semibold text-[var(--text-primary)]">
          Agent Execution Trace
        </span>
        <span className="text-[12px] font-mono tabular-nums text-[var(--text-muted)]">
          {logs.length} event(s)
        </span>
      </div>

      {logs.length === 0 ? (
        <EmptyState
          title="No execution logs yet"
          description="Submit an order to inspect per-agent validations, stock locks, and pricing outputs."
        />
      ) : (
        <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
          {logs.map((log, idx) => (
            <div key={`${log.agent_name}-${idx}`} className="p-3 text-[13px] hover:bg-[var(--bg-hover)]">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">{log.agent_name}</span>
                  <span className="text-[12px] font-mono text-[var(--text-secondary)]">
                    {log.action}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                    {log.execution_time_ms} ms
                  </span>
                  <StatusBadge status={log.status} />
                </div>
              </div>
              <p className="text-[12px] text-[var(--text-secondary)] mt-1">{log.message}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
