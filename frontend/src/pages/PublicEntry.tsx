import { useState, type FormEvent } from "react";
import { ArrowDownRight, ArrowLeft, ArrowRight, Box, Check, Eye, EyeOff, PackageCheck, ScanLine, Truck } from "lucide-react";
import { loginAccount, registerAccount } from "../api";
import { apiConfiguration } from "../api/config";
import { OrderFlowLogo } from "../components/layout/OrderFlowLogo";
import type { AuthSession } from "../types";

export type Portal = "company" | "customer";
const warehouseImage = "/warehouse-editorial.webp";
const journey = [
  { name: "Receive", detail: "Capture an order and check its details before work starts.", icon: ScanLine },
  { name: "Reserve", detail: "Hold available stock against the confirmed order.", icon: Box },
  { name: "Review", detail: "Route flagged orders to an authorized reviewer.", icon: PackageCheck },
  { name: "Dispatch", detail: "Record dispatch and share the confirmed status with the customer.", icon: Truck },
];

export function PublicLanding({ onPortal, onCatalog }: {
  onPortal: (portal: Portal) => void;
  onCatalog: () => void;
}) {
  const [selected, setSelected] = useState(0);
  return (
    <div className="of-public">
      <header className="of-public__top">
        <a href="#/" aria-label="OrderFlow AI home"><OrderFlowLogo /></a>
        <nav aria-label="Public navigation">
          <a href="#/catalog" onClick={(event) => { event.preventDefault(); onCatalog(); }}>Catalog</a>
          <button className="of-btn of-btn--plain" onClick={() => onPortal("customer")}>Customer portal <ArrowRight size={15} /></button>
        </nav>
      </header>
      <main className="of-public__body">
        <section className="of-landing-hero">
          <div className="of-landing-hero__copy">
            <p className="of-kicker">Fulfillment operations</p>
            <h1>Every order.<br />In view.</h1>
            <p>Intelligent fulfillment. Complete operational visibility.</p>
            <div className="of-actions">
              <button className="of-btn of-btn--primary" onClick={() => onPortal("company")}>Open company workspace <ArrowRight size={17} /></button>
              <button className="of-btn of-btn--outline" onClick={() => onPortal("customer")}>Track my orders</button>
            </div>
          </div>
          <figure className="of-warehouse">
            <img src={warehouseImage} alt="Isometric fulfillment warehouse with inventory racks, conveyor belts and a loading bay" fetchPriority="high" />
          </figure>
        </section>
        <section className="of-journey" aria-labelledby="journey-title">
          <div className="of-journey__label"><h2 id="journey-title">From intake to dispatch</h2><ArrowDownRight size={21} aria-hidden="true" /></div>
          <div className="of-journey__steps" role="group" aria-label="Explore the fulfillment stages">
            {journey.map(({ name, icon: Icon }, index) => (
              <button key={name} type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}>
                <Icon size={16} aria-hidden="true" /> {name}
              </button>
            ))}
          </div>
          <p aria-live="polite">{journey[selected].detail}</p>
        </section>
      </main>
    </div>
  );
}

export function AccessPage({ portal, onPortal, onAuthenticated }: {
  portal: Portal;
  onPortal: (portal: Portal) => void;
  onAuthenticated: (session: AuthSession) => void;
}) {
  const [mode, setMode] = useState<"login" | "register" | "recovery">("login");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const registering = mode === "register";
  const title = mode === "recovery" ? "Reset your password" : registering ? "Create a customer account" : portal === "company" ? "Sign in to your workspace" : "Sign in to track your orders";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email")).trim();
    const password = String(fields.get("password"));
    setPending(true);
    setError("");
    try {
      const session = registering
        ? await registerAccount(email, String(fields.get("name")).trim(), password)
        : await loginAccount(email, password);
      onAuthenticated(session);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to sign in. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="of-access">
      <section className="of-access__art">
        <a href="#/" aria-label="OrderFlow AI home"><OrderFlowLogo /></a>
        <div><h2>From shelf<br />to doorstep.</h2><p>Follow the work behind every delivery.</p></div>
        <img src={warehouseImage} alt="" fetchPriority="high" />
        <ol aria-label="Fulfillment stages">{journey.map(({ name }) => <li key={name}><Check size={13} /> {name}</li>)}</ol>
      </section>
      <section className="of-access__form">
        <a className="of-back" href="#/"><ArrowLeft size={16} /> Back to home</a>
        <div className="of-access__fields">
          <div className="of-switch" aria-label="Portal" role="group">
            {(["company", "customer"] as const).map((name) => (
              <button key={name} aria-pressed={name === portal} onClick={() => onPortal(name)}>{name === "company" ? "Company" : "Customer"}</button>
            ))}
          </div>
          <h1>{title}</h1>
          {mode === "recovery" ? (
            <div className="of-form">
              <p>Ask your workspace administrator for a secure, single-use password reset link.</p>
              <button type="button" className="of-btn of-btn--outline" onClick={() => setMode("login")}>Back to sign in</button>
            </div>
          ) : (
            <form className="of-form" onSubmit={submit}>
              {registering && <label>Full name<input name="name" autoComplete="name" minLength={2} maxLength={120} required /></label>}
              <label>Email address<input name="email" type="email" autoComplete="username" required /></label>
              <label>Password
                <span className="of-password">
                  <input name="password" type={shown ? "text" : "password"} minLength={registering ? 15 : undefined} maxLength={128} autoComplete={registering ? "new-password" : "current-password"} required />
                  <button type="button" onClick={() => setShown((value) => !value)} aria-label={shown ? "Hide password" : "Show password"}>{shown ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                </span>
              </label>
              {registering && <small>Use at least 15 characters.</small>}
              {!registering && <button className="of-text-action" type="button" onClick={() => setMode("recovery")}>Forgot password?</button>}
              {(error || apiConfiguration.problem) && <p className="of-form__error" role="alert">{error || apiConfiguration.problem}</p>}
              <button className="of-btn of-btn--primary of-form__submit" disabled={pending || Boolean(apiConfiguration.problem)}>{pending ? "Please wait…" : registering ? "Create account" : "Sign in"} <ArrowRight size={17} /></button>
            </form>
          )}
          {portal === "customer" && mode !== "recovery" && (
            <button className="of-text-action" type="button" onClick={() => { setError(""); setMode(registering ? "login" : "register"); }}>{registering ? "Already have an account? Sign in" : "New customer? Create an account"}</button>
          )}
          {portal === "company" && mode === "login" && <p className="of-access__hint">Need workspace access? Contact your administrator.</p>}
        </div>
      </section>
    </main>
  );
}
