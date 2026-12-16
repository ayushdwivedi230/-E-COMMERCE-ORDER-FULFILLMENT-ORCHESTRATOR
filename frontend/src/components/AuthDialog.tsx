import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchAuthCapabilities, loginAccount, registerAccount } from "../api";
import { queryKeys } from "../api/queryClient";
import type { AuthSession } from "../types";
import { Button, Dialog, Input, Tabs, useToast } from "./ui";

interface AuthDialogProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (session: AuthSession) => void;
}

const DEMO_ACCOUNT_HINTS = [
  {
    label: "Admin Operator",
    email: "admin@orderflow.local",
    note: "Full operations, inventory & recovery",
  },
  {
    label: "Fraud Auditor",
    email: "auditor@orderflow.local",
    note: "Compliance queue approve/reject & audit",
  },
  {
    label: "Customer (CUST-001)",
    email: "customer@orderflow.local",
    note: "Own orders & status tracking",
  },
];

export const AuthDialog: React.FC<AuthDialogProps> = ({
  open,
  onClose,
  onAuthenticated,
}) => {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: capabilities } = useQuery({
    queryKey: queryKeys.capabilities,
    queryFn: fetchAuthCapabilities,
    enabled: open,
    staleTime: 60_000,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const session =
        tab === "login"
          ? await loginAccount(email.trim(), password)
          : await registerAccount(email.trim(), fullName.trim(), password);
      pushToast("success", "Authenticated", `Signed in as ${session.email} (${session.role})`);
      onAuthenticated(session);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Authentication failed";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Operator Authentication"
      description="Sign in with JWT credentials to access your role-scoped OrderFlow workspace."
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <Tabs
          value={tab}
          onChange={(v) => {
            setTab(v as "login" | "register");
            setError(null);
          }}
          items={[
            { id: "login", label: "Sign In" },
            { id: "register", label: "Register Customer" },
          ]}
        />

        <form onSubmit={handleSubmit} className="space-y-3">
          {tab === "register" && (
            <Input
              label="Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Jane Operator"
              required
            />
          )}
          <Input
            label="Email Address"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="operator@company.com"
            autoComplete="username"
            required
          />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter account password"
            autoComplete={tab === "login" ? "current-password" : "new-password"}
            minLength={tab === "register" ? 15 : undefined}
            maxLength={128}
            required
          />

          {error && (
            <div className="text-[12px] text-[var(--status-error)] bg-[var(--status-error-bg)] border border-[var(--status-error-border)] rounded-[6px] px-3 py-2">
              {error}
            </div>
          )}

          <div className="pt-1 flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={loading}>
              {tab === "login" ? "Sign In" : "Create Account"}
            </Button>
          </div>
        </form>

        {tab === "login" && (
          <p className="text-xs text-[var(--text-secondary)]">
            For a password reset or an invitation to an existing customer account, contact your workspace administrator.
          </p>
        )}

        {tab === "login" && capabilities?.demo_mode && (
          <div className="pt-3 border-t border-[var(--border-default)]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
              Development Seeded Identities ({capabilities.environment})
            </div>
            <p className="text-[11px] text-[var(--text-muted)] mb-2">
              Click an account to prefill email; enter the environment&apos;s seeded password from local documentation.
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              {DEMO_ACCOUNT_HINTS.map((hint) => (
                <button
                  key={hint.email}
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setEmail(hint.email);
                    setError(null);
                  }}
                  className="flex items-center justify-between px-3 py-2 rounded-[6px] border border-[var(--border-default)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-left transition-colors cursor-pointer"
                >
                  <div>
                    <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                      {hint.label}
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                      {hint.email}
                    </div>
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)]">{hint.note}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
};
