import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "./ui";

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "An unexpected UI rendering error occurred.",
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[var(--bg-app)] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 space-y-4 shadow-[var(--shadow-subtle)]">
            <div className="flex items-center gap-2.5 text-[var(--status-error)]">
              <AlertTriangle className="w-5 h-5" />
              <h1 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Workspace Recovery Required
              </h1>
            </div>
            <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
              OrderFlow caught an unexpected interface error and prevented a blank screen:
              <span className="block font-mono text-[12px] mt-2 p-2.5 bg-[var(--bg-hover)] rounded-[6px] border border-[var(--border-default)] text-[var(--text-primary)]">
                {this.state.message}
              </span>
            </p>
            <div className="flex gap-2 justify-end">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  window.location.hash = "";
                  this.setState({ hasError: false, message: "" });
                }}
              >
                Reset View
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                onClick={() => window.location.reload()}
              >
                Reload Workspace
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
