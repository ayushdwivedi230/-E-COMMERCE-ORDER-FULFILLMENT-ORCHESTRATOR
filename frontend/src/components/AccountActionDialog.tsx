import { useState, type FormEvent } from "react";
import { redeemAccountAction, type AccountActionKind } from "../api";
import type { AuthSession } from "../types";
import { Button, Dialog, Input } from "./ui";

export interface AccountLink {
  kind: AccountActionKind;
  token: string;
}

export function AccountActionDialog({ link, onClose, onComplete }: {
  link: AccountLink;
  onClose: () => void;
  onComplete: (session: AuthSession | null) => void;
}) {
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const isInvitation = link.kind === "customer_invite";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      onComplete(await redeemAccountAction(link.kind, link.token, password));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update the account.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={isInvitation ? "Activate customer account" : "Reset password"}
      description="Choose a password with at least 15 characters."
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <Input
          label="New password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="new-password"
          minLength={15}
          maxLength={128}
          required
        />
        {error && <p role="alert" className="text-sm text-[var(--status-error)]">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={pending}>{isInvitation ? "Activate account" : "Update password"}</Button>
        </div>
      </form>
    </Dialog>
  );
}
