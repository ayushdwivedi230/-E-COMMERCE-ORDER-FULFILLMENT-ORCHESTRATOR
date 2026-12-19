import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DatabaseZap, LogOut, Moon, Shield, Sun, UserCheck } from "lucide-react";
import { fetchAuthCapabilities, loadDemoFixtures, logoutAccount } from "../api";
import { queryKeys } from "../api/queryClient";
import { useTheme } from "../context/themeStore";
import { Badge, Button, SectionHeader, useToast } from "../components/ui";

interface ProfileSettingsPageProps {
  mode: "profile" | "settings";
  session: { role: string; email: string; customer_id?: string | null } | null;
  onSessionChange: () => void;
  onOpenAuth: () => void;
}

export const ProfileSettingsPage: React.FC<ProfileSettingsPageProps> = ({
  mode,
  session,
  onSessionChange,
  onOpenAuth,
}) => {
  const { theme, toggleTheme } = useTheme();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const { data: caps } = useQuery({
    queryKey: queryKeys.capabilities,
    queryFn: fetchAuthCapabilities,
    staleTime: 60_000,
  });

  const handleLoadDemo = async () => {
    try {
      const res = await loadDemoFixtures();
      await qc.invalidateQueries();
      pushToast("success", "Demo Scenarios Synced", `${res.count} new synthetic orders added.`);
    } catch (err: unknown) {
      pushToast("error", "Demo Load Failed", err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <div className="space-y-5 animate-page-enter max-w-4xl">
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-6 shadow-[var(--shadow-card)] space-y-4">
        <SectionHeader
          title={mode === "settings" ? "Platform & Security Settings" : "Account Profile & Session"}
          description={
            mode === "settings"
              ? "Active JWT authorization posture, runtime environment flags, and demo workspace utilities."
              : "Review your authenticated identity, role scope, and workspace display preference."
          }
        />

        {session ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px]">
            <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)]">
              <div className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                Authenticated Email
              </div>
              <div className="font-medium text-[var(--text-primary)] mt-1 flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate">{session.email}</span>
              </div>
            </div>
            <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)]">
              <div className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                RBAC Role
              </div>
              <div className="mt-1">
                <Badge tone="info" mono>
                  {session.role}
                </Badge>
              </div>
            </div>
            <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)]">
              <div className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                Ownership Scope
              </div>
              <div className="font-mono font-semibold text-[var(--text-primary)] mt-1">
                {session.customer_id || "Global Staff Scope"}
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-[8px] border border-[var(--border-default)] flex items-center justify-between">
            <span className="text-[13px] text-[var(--text-secondary)]">Not currently signed in.</span>
            <Button size="sm" variant="primary" onClick={onOpenAuth}>
              Sign In
            </Button>
          </div>
        )}

        <div className="pt-2 flex flex-wrap gap-2.5">
          <Button
            size="sm"
            variant="secondary"
            leftIcon={theme === "light" ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            onClick={toggleTheme}
          >
            Appearance: {theme === "light" ? "Light Mode" : "Dark Mode"}
          </Button>
          <Button size="sm" variant="secondary" onClick={onOpenAuth}>
            Switch Account
          </Button>
          {session && (
            <Button
              size="sm"
              variant="danger"
              leftIcon={<LogOut className="w-3.5 h-3.5" />}
              onClick={async () => {
                try {
                  await logoutAccount();
                  qc.clear();
                  onSessionChange();
                  pushToast("info", "Signed Out", "This device's session has ended.");
                } catch (error) {
                  pushToast("error", "Sign-out failed", (error as Error).message);
                }
              }}
            >
              Sign Out
            </Button>
          )}
          {session && (
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                try {
                  await logoutAccount(true);
                  qc.clear();
                  onSessionChange();
                  pushToast("info", "Signed Out", "All sessions have ended.");
                } catch (error) {
                  pushToast("error", "Sign-out failed", (error as Error).message);
                }
              }}
            >
              Sign Out All Devices
            </Button>
          )}
        </div>
      </div>

      {mode === "settings" && session?.role === "admin" && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-6 shadow-[var(--shadow-card)] space-y-4">
          <SectionHeader
            title="Runtime Capabilities & Compliance Guardrails"
            description="Verified backend policy flags reported by /api/auth/capabilities."
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
            <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-blue-600" />
                <span>Environment Mode</span>
              </div>
              <Badge tone="neutral" mono>
                {caps?.environment || "development"}
              </Badge>
            </div>
            <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] flex items-center justify-between">
              <span>Demo Fixtures Policy</span>
              <Badge tone={caps?.demo_mode ? "success" : "warning"} mono>
                {caps?.demo_mode ? "ENABLED (DEV/DEMO)" : "LOCKED (PRODUCTION)"}
              </Badge>
            </div>
          </div>

          {caps?.demo_mode && (
            <div className="pt-2">
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<DatabaseZap className="w-3.5 h-3.5" />}
                onClick={handleLoadDemo}
              >
                Load Deterministic Portfolio Showcase Scenarios
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
