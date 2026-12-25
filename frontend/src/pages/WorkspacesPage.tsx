import { useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Building2, Check, Copy, Plus, Users } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  changeCompanyRole, createCompanyWorkspace, createWorkspaceCustomer, createWorkspaceProduct,
  inviteCompanyMember, joinCompanyWorkspace, listCompanyInvitations, listCompanyMembers,
  removeCompanyMember, revokeCompanyInvitation, updateCompanyWorkspace,
} from "../api";
import { StorefrontSettings } from "./StorefrontSettings";
import { OrderFlowLogo } from "../components/layout/OrderFlowLogo";
import type { CompanyWorkspace, WorkspaceInput, WorkspaceRole } from "../types/workspaces";

const roles: { value: WorkspaceRole; label: string; description: string }[] = [
  { value: "operator", label: "Operator", description: "Create orders and view the fulfillment overview." },
  { value: "auditor", label: "Auditor", description: "Review fraud holds, analytics, and audit activity." },
  { value: "admin", label: "Admin", description: "Manage operations, inventory, and customer records." },
];

function values(form: HTMLFormElement) {
  return Object.fromEntries(new FormData(form)) as Record<string, string>;
}

function RoleOptions() {
  return roles.map((role) => <option key={role.value} value={role.value}>{role.label}</option>);
}

function WorkspaceFields({ workspace }: { workspace?: CompanyWorkspace }) {
  const [name, setName] = useState(workspace?.name ?? "");
  const [slug, setSlug] = useState(workspace?.slug ?? "");
  const [editedSlug, setEditedSlug] = useState(Boolean(workspace));
  return <>
    <label>Company name<input name="name" required minLength={2} maxLength={120} value={name} onChange={(event) => {
      const next = event.target.value;
      setName(next);
      if (!editedSlug) setSlug(next.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48).replace(/-$/, ""));
    }} /></label>
    <label>Industry<input name="industry" required minLength={2} maxLength={80} defaultValue={workspace?.industry} placeholder="e.g. Retail and distribution" /></label>
    <label>Workspace slug<input name="slug" required minLength={3} maxLength={48} pattern="[a-z0-9]+(-[a-z0-9]+)*"
      value={slug} onChange={(event) => { setEditedSlug(true); setSlug(event.target.value); }} /></label>
  </>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="of-ws-panel"><h2>{title}</h2>{children}</section>;
}

export default function WorkspacesPage({
  email, workspaces, selected, inviteToken, onOpened, onSaved, onBack, onSignOut, loading, loadError,
}: {
  email: string; workspaces: CompanyWorkspace[]; selected: CompanyWorkspace | null; inviteToken: string | null;
  onOpened: (workspace: CompanyWorkspace) => void; onSaved: (workspace: CompanyWorkspace) => void;
  onBack: () => void; onSignOut: () => Promise<unknown>; loading: boolean; loadError?: string;
}) {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const id = selected?.id ?? "";
  const owner = selected?.role === "owner";
  const membersKey = ["workspace-members", id];
  const invitationsKey = ["workspace-invitations", id];
  const members = useQuery({ queryKey: membersKey, queryFn: () => listCompanyMembers(id), enabled: owner });
  const invitations = useQuery({ queryKey: invitationsKey, queryFn: () => listCompanyInvitations(id), enabled: owner });

  async function run(operation: () => Promise<void>) {
    setPending(true);
    setMessage("");
    setError("");
    try {
      await operation();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The request could not be completed.");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>, operation: (data: Record<string, string>, form: HTMLFormElement) => Promise<void>) {
    event.preventDefault();
    const form = event.currentTarget;
    void run(() => operation(values(form), form));
  }

  function workspaceInput(data: Record<string, string>): WorkspaceInput {
    return { name: data.name, industry: data.industry, slug: data.slug };
  }

  return <main className="of-ws">
    <header className="of-ws-header">
      <a href="#/" aria-label="OrderFlow AI home"><OrderFlowLogo /></a>
      <button type="button" className="of-text-action" onClick={onBack}><ArrowLeft size={16} /> Back to app</button>
    </header>
    <div className="of-ws-intro">
      <p className="of-kicker"><Building2 size={15} /> Company workspaces</p>
      <h1>{selected ? selected.name : "Choose a workspace"}</h1>
      <p>Signed in as {email}</p>
    </div>

    {(error || loadError) && <p className="of-form__error" role="alert">{error || loadError}</p>}
    {message && <p className="of-ws-success" role="status"><Check size={16} />{message}</p>}

    {inviteToken && <Panel title="Join a company workspace">
      <p>Accept the invitation using the email address it was sent to.</p>
      <div className="of-ws-actions">
        <button disabled={pending} className="of-btn of-btn--primary" onClick={() => void run(async () => onOpened(await joinCompanyWorkspace(inviteToken)))}>Accept invitation</button>
        <button disabled={pending} className="of-btn of-btn--outline" onClick={() => void run(async () => { await onSignOut(); })}>Switch account</button>
      </div>
    </Panel>}

    <div className="of-ws-grid">
      <Panel title="Your workspaces">
        {loading && <p aria-live="polite">Loading workspaces…</p>}
        {!loading && workspaces.length === 0 && <p>Create your first workspace or open an invitation from a workspace owner.</p>}
        <ul className="of-ws-list">
          {workspaces.map((workspace) => <li key={workspace.id}>
            <div><strong>{workspace.name}</strong><small>{workspace.industry} · {workspace.role}</small></div>
            <button type="button" className="of-btn of-btn--outline" onClick={() => onOpened(workspace)}>Open</button>
          </li>)}
        </ul>
        {(workspaces.length > 0 || inviteToken) && (
          <button className="of-text-action" onClick={() => setCreating(!creating)}>
            <Plus size={16} />{creating ? "Hide setup" : "Set up another workspace"}
          </button>
        )}
      </Panel>

      {(creating || (!loading && workspaces.length === 0 && !inviteToken)) && <Panel title="Set up a new workspace">
        <form className="of-form" onSubmit={(event) => submit(event, async (data) => {
          onOpened(await createCompanyWorkspace(workspaceInput(data)));
        })}>
          <WorkspaceFields />
          <button type="submit" disabled={pending} className="of-btn of-btn--primary">Create workspace</button>
        </form>
      </Panel>}

      {owner && selected && <Panel title="Workspace settings">
        <form className="of-form" onSubmit={(event) => submit(event, async (data) => {
          onSaved(await updateCompanyWorkspace(id, workspaceInput(data)));
          setMessage("Workspace details saved.");
        })}>
          <WorkspaceFields workspace={selected} />
          <button disabled={pending} type="submit" className="of-btn of-btn--primary">Save settings</button>
        </form>
      </Panel>}
    </div>

    {owner && <div className="of-ws-grid">
      <Panel title="Invite an employee">
        <form className="of-form" onSubmit={(event) => submit(event, async (data) => {
          const result = await inviteCompanyMember(id, data.email, data.role as WorkspaceRole);
          setInviteLink(`${window.location.origin}${window.location.pathname}#/join-workspace?token=${result.token}`);
          void qc.invalidateQueries({ queryKey: invitationsKey });
        })}>
          <label>Work email<input type="email" name="email" maxLength={150} required /></label>
          <label>Role<select name="role"><RoleOptions /></select></label>
          <button disabled={pending} className="of-btn of-btn--primary" type="submit">Create invitation link</button>
        </form>
        {inviteLink && <div className="of-form of-ws-invite">
          <label>Private invitation link<input readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} /></label>
          <button className="of-btn of-btn--outline" onClick={() => void run(async () => {
            await navigator.clipboard.writeText(inviteLink);
            setMessage("Invitation link copied.");
          })}><Copy size={15} /> Copy link</button>
          <p>Share this link with the intended recipient. It expires in three days.</p>
        </div>}
        <ul className="of-ws-list">
          {invitations.data?.map((invite) => <li key={invite.id}>
            <div><strong>{invite.email}</strong><small>{invite.role} · expires {new Date(invite.expires_at).toLocaleDateString()}</small></div>
            <button className="of-text-action" disabled={pending} onClick={() => void run(async () => {
              await revokeCompanyInvitation(id, invite.id);
              setInviteLink("");
              await qc.invalidateQueries({ queryKey: invitationsKey });
              setMessage("Invitation revoked.");
            })}>Revoke</button>
          </li>)}
        </ul>
        {invitations.error && <p role="alert">{invitations.error.message}</p>}
      </Panel>
      <Panel title="Members and permissions">
        <ul className="of-ws-list">
          {members.data?.map((member) => <li key={member.id}>
            <div><strong>{member.name}</strong><small>{member.email}</small></div>
            {member.role === "owner" ? <span>Owner</span> : <div className="of-ws-actions">
              <select aria-label={`Role for ${member.name}`} value={member.role} disabled={pending} onChange={(event) => {
                const role = event.target.value as WorkspaceRole;
                void run(async () => {
                  await changeCompanyRole(id, member.id, role);
                  await qc.invalidateQueries({ queryKey: membersKey });
                  setMessage("Member role updated.");
                });
              }}><RoleOptions /></select>
              <button className="of-text-action" disabled={pending} onClick={() => {
                if (window.confirm(`Remove ${member.name} from this workspace?`)) void run(async () => {
                  await removeCompanyMember(id, member.id);
                  await qc.invalidateQueries({ queryKey: membersKey });
                  setMessage("Member removed.");
                });
              }}>Remove</button>
            </div>}
          </li>)}
        </ul>
        {members.error && <p role="alert">{members.error.message}</p>}
        <dl className="of-ws-roles">{roles.map((role) => <div key={role.value}><dt><Users size={14} /> {role.label}</dt><dd>{role.description}</dd></div>)}</dl>
      </Panel>
    </div>}

    {selected && (selected.role === "owner" || selected.role === "admin") && <div className="of-ws-grid">
      <Panel title="Add a product">
        <form className="of-form" onSubmit={(event) => submit(event, async (data, form) => {
          await createWorkspaceProduct({ name: data.name, sku: data.sku, price: data.price, stock_quantity: Number(data.stock),
            category: data.category, description: data.description });
          await qc.invalidateQueries();
          form.reset();
          setMessage("Product added to this workspace.");
        })}>
          <label>Product name<input name="name" required minLength={2} maxLength={200} /></label>
          <label>SKU<input name="sku" required maxLength={50} /></label>
          <label>Unit price<input name="price" type="number" min="0.01" step="0.01" required /></label>
          <label>Category<input name="category" maxLength={100} /></label>
          <label>Description<textarea name="description" maxLength={2000} /></label>
          <label>Starting stock<input name="stock" type="number" min="0" max="1000000" required /></label>
          <button className="of-btn of-btn--primary" disabled={pending} type="submit">Add product</button>
        </form>
      </Panel>
      <Panel title="Add a customer">
        <form className="of-form" onSubmit={(event) => submit(event, async (data, form) => {
          await createWorkspaceCustomer({ name: data.name, email: data.email, address: data.address });
          await qc.invalidateQueries();
          form.reset();
          setMessage("Customer added to this workspace.");
        })}>
          <label>Customer name<input name="name" required minLength={2} maxLength={150} /></label>
          <label>Email<input name="email" type="email" required maxLength={150} /></label>
          <label>Address<input name="address" maxLength={400} /></label>
          <button className="of-btn of-btn--primary" disabled={pending} type="submit">Add customer</button>
        </form>
      </Panel>
    </div>}
  {selected && (selected.role === "owner" || selected.role === "admin") && <StorefrontSettings workspace={selected} />}
  </main>;
}
