import React, { useState } from "react";
import { loginAccount, registerAccount } from "../api";
import type { AuthSession } from "../types";
import { Button, Dialog, Input, Tabs, useToast } from "./ui";

interface AuthDialogProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (session: AuthSession) => void;
}

const DEMO_CREDENTIALS = [
  {
    label: "Admin",
    email: "admin@orderflow.local",
    password: "AdminPassword123!",
    note: "Full workspace & RBAC access",
  },
  {
    label: "Fraud Auditor",
    email: "auditor@orderflow.local",
    password: "AuditorPassword123!",
    note: "Review queue approve/reject",
  },
  {
    label: "Customer",
    email: "customer@orderflow.local",
    password: "CustomerPassword123!",
    note: "CUST-001 own-order scope",
  },
];

export const AuthDialog: React.FC<AuthDialogProps> = ({
  open,
  onClose,
  onAuthenticated,
}) => {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("admin@orderflow.local");
  const [password, setPassword] = useState("AdminPassword123!");
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const handleDemoFill = async (demoEmail: string, demoPassword: string) => {
    setEmail(demoEmail);
    setPassword(demoPassword);
    setLoading(true);
    setError(null);
    try {
      const session = await loginAccount(demoEmail, demoPassword);
      pushToast("success", "Session Switched", `Signed in as ${session.email} (${session.role})`);
      onAuthenticated(session);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Sign-in failed";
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
      description="Sign in with JWT credentials to access protected fulfillment and audit routes."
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
            placeholder="admin@orderflow.local"
            required
          />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••••••"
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
          <div className="pt-3 border-t border-[var(--border-default)]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
              Seeded Workspace Accounts
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {DEMO_CREDENTIALS.map((cred) => (
                <button
                  key={cred.label}
                  type="button"
                  disabled={loading}
                  onClick={() => handleDemoFill(cred.email, cred.password)}
                  className="flex items-center justify-between px-3 py-2 rounded-[6px] border border-[var(--border-default)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-left transition-colors cursor-pointer"
                >
                  <div>
                    <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                      {cred.label}
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                      {cred.email}
                    </div>
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)]">{cred.note}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
};
