"use client";

// My points: every balance in one table, changed where it's shown. What needs
// him comes first; free nights and lounge access are folded at the end.

import { useId, useState } from "react";
import MissingTableNotice from "@/components/MissingTableNotice";
import { CARD_REGISTRY } from "@/lib/cards/registry";
import { fmtDate, fmtNum } from "@/lib/format";
import type { LoyaltyRow, RewardBalanceRow } from "@/lib/perks";
import {
  accountGroups, accountSource, cardSource, cashbackNote, emailCheckText, type emailState, expiryText, formOf, KIND_LABEL, needsYou, shortDay,
  type Account, type AccountForm, type Need,
} from "@/lib/points/accounts";
import { progGroup, progName } from "@/lib/points/labels";
import { cardFullName, cashbackCards, familyNames, nextExpiry, type PlanWallet, type PointsCard } from "@/lib/points/wallet";
import { cardLabel, type RedemptionsData } from "@/lib/redemptions-data";
import { istDay } from "@/lib/rewards/dates";
import { MEMBER_RULES } from "@/lib/transfer-partners/member-rules";
import { balanceOf, type PartnerExpiry } from "@/lib/transfer-partners/partner-holdings";
import { PROGRAM_GROUPS, type ProgramKey } from "@/lib/transfer-partners/programs";
import Certificates from "./Certificates";
import { removeAccount, removeCardBalance, saveAccount, saveCardBalance, type BalanceForm } from "./saves";
import { CardArt, Chevron, Mark, Warn } from "./ui";

export type LockedStatement = { card_id: string; closed_on: string };
export type EmailState = ReturnType<typeof emailState> | null;

export type MyPointsProps = {
  data: RedemptionsData;
  cards: PointsCard[];
  expiries: PartnerExpiry[];
  next: PlanWallet["next"];
  statements: LockedStatement[];
  email: EmailState;
  now: Date;
  /** "card:ID" or "account:ID" while one row is open for changes. */
  editing: string | null;
  onEditing: (target: string | null) => void;
  onSaved: (said: string) => Promise<void>;
  onAdd: () => void;
  onPartner: (program: ProgramKey) => void;
  onNavigate: (tab: string, sub?: string) => void;
};

export default function MyPoints(props: MyPointsProps) {
  const { data, cards, now, statements, next, onEditing, onAdd, onSaved, onNavigate } = props;
  const [certificate, setCertificate] = useState<string | null>(null);
  const needs = needsYou({ expiring: data.expiring, loyalty: data.loyalty, cards, next, statements });
  const groups = accountGroups(data.loyalty);
  const cashback = cashbackNote(cashbackCards(data));

  if (data.perksTableMissing) return <MissingTableNotice feature="My points" />;
  return <>
    <CheckEmail email={props.email} now={now} onDone={onSaved} onAdd={onAdd} />

    {needs.length > 0 && <div className="panel rows todo">
      <div className="sec"><h3>Needs you</h3></div>
      {needs.map((n) => <NeedRow key={n.id} need={n} onEdit={onEditing} onCertificate={setCertificate} onSaved={onSaved} />)}
    </div>}

    {cards.length + data.loyalty.length > 0 ? <div className="panel rows">
      <div className="hd acct"><span>Account</span><span className="num">Balance</span><span className="up">Last updated</span><span>Expires</span><span /></div>
      {cards.length > 0 && <div className="sec"><h3>Cards</h3></div>}
      {cards.map((c) => <CardRow key={c.id} {...props} card={c} history={data.rewards.filter((r) => r.card_id === c.id)} />)}
      {groups.map((g) => [
        <div className="sec" key={g.kind}><h3>{KIND_LABEL[g.kind]}</h3></div>,
        ...g.accounts.map((a) => <AccountRow key={a.row.id} {...props} account={a} />),
      ])}
    </div> : <div className="panel empty">
      <h2>No balances yet</h2>
      <p className="soft">Add an airline or hotel account here. Card points appear once you add a card.</p>
      <button type="button" className="btn q" onClick={() => onNavigate("Cards")}>Go to Cards</button>
    </div>}
    <p className="note">A balance you type stays until a newer email or statement replaces it. Dates marked “about” are worked out from the programme’s rule and your emails. Tap a programme for its full rules.{cashback && ` ${cashback}`}</p>

    <Certificates data={data} now={now} open={certificate} onOpen={setCertificate} onSaved={onSaved} onWallet={() => onNavigate("Vouchers")} />
    <Lounges data={data} />
  </>;
}

// ── Email ───────────────────────────────────────────────────────────────────

function CheckEmail({ email, now, onDone, onAdd }: { email: EmailState; now: Date; onDone: MyPointsProps["onSaved"]; onAdd: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/rewards/check-email", { method: "POST" });
      const body = await res.json().catch(() => null) as { error?: string; read: number; updated: number; unreadable: number; left: number } | null;
      if (!res.ok || !body || body.error) setError(body?.error ?? "Reading your email took too long. Please try again.");
      else await onDone(emailCheckText(body));
    } catch {
      setError("Couldn’t reach cardIQ. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return <>
    <div className="between stk top-bar">
      <p className="soft">{email?.at ? `Email last checked on ${shortDay(istDay(new Date(email.at)), now)}. ` : ""}Tap any balance to change it.</p>
      <div className="acts">
        <button type="button" className="btn q" disabled={busy} onClick={check}>{busy ? <><i className="spin" aria-hidden="true" />Checking…</> : "Check email now"}</button>
        <button type="button" className="btn" onClick={onAdd}>Add account</button>
      </div>
    </div>
    {error && <Warn action="Try again" onAction={check} busy={busy}>{error}</Warn>}
    {!error && email?.problem && <Warn>{email.problem}</Warn>}
  </>;
}

// ── Needs you ───────────────────────────────────────────────────────────────

function NeedRow({ need, onEdit, onCertificate, onSaved }: {
  need: Need; onEdit: (target: string) => void; onCertificate: (id: string) => void; onSaved: MyPointsProps["onSaved"];
}) {
  const [unlocking, setUnlocking] = useState(false);
  return (
    <div className="row">
      <span><b>{need.who}</b> <span className="soft">{need.text}</span></span>
      {need.action === "account" ? <button type="button" className="link" onClick={() => onEdit(need.target)}>Update expiry</button>
        : need.action === "voucher" ? <button type="button" className="link" onClick={() => onCertificate(need.target)}>Open it</button>
        : unlocking ? <Unlock card={need.card} onSaved={onSaved} onCancel={() => setUnlocking(false)} />
        : <button type="button" className="link" onClick={() => setUnlocking(true)}>Unlock and update</button>}
    </div>
  );
}

function Unlock({ card, onSaved, onCancel }: { card: PointsCard; onSaved: MyPointsProps["onSaved"]; onCancel: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/rewards/statement-balance", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ card_id: card.id, password }),
      });
      const body = await res.json().catch(() => null) as { error?: string; balance?: number; as_of?: string } | null;
      if (!res.ok || body?.balance == null || !body.as_of) { setError(body?.error ?? "Opening the statement took too long. Please try again."); return; }
      setPassword("");
      await onSaved(`${cardFullName(card)}: ${fmtNum(body.balance)} ${card.unit} on ${fmtDate(body.as_of)}.`);
    } catch {
      setError("Couldn’t reach cardIQ. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="unlock-form" onSubmit={submit}>
      <div className="unlock">
        <input type="password" autoComplete="off" autoFocus aria-label={`Password for the ${cardFullName(card)} statement`} placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button className="btn s" disabled={busy || !password}>{busy ? "Opening…" : "Unlock"}</button>
        <button type="button" className="link" onClick={onCancel}>Cancel</button>
      </div>
      <p className={`sm ${error ? "alert" : "soft"}`} role={error ? "alert" : undefined}>{error ?? "Used once to read the balance, never saved."}</p>
    </form>
  );
}

// ── Rows ────────────────────────────────────────────────────────────────────

/** The parts every row shares: a balance to tap, or a box to fill when none is saved. */
function Row({ mark, name, small, card = false, balance, source, updated, expires, noExpiry, rule, open, onOpen, onName, onQuickSave, children }: {
  mark: React.ReactNode; name: string; small?: string; card?: boolean; balance: number | null; source: string;
  updated: string | null; expires: ReturnType<typeof expiryText> | null; noExpiry?: string; rule?: string; open: boolean; onOpen: (open: boolean) => void;
  onName?: () => void; onQuickSave: (balance: string) => Promise<string | null>; children: React.ReactNode;
}) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = <><b>{name}</b>{small && <small>{small}</small>}</>;
  return <>
    <div className={`row acct ${card ? "cd" : ""}`}>
      <span className="nm">{mark}{onName ? <button type="button" className="who" onClick={onName}>{label}</button> : <span>{label}</span>}</span>
      <span className="bl">{balance != null ? <button type="button" className="bal max-sm:min-h-11 max-sm:min-w-[44px]" aria-expanded={open} aria-controls={id} aria-label={`${name}: ${fmtNum(balance)}, change`} onClick={() => onOpen(!open)}>{fmtNum(balance)}</button>
        : open ? <span className="soft">Not added</span> : (
          <form className="edit" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(await onQuickSave(typed));
            setBusy(false);
          }}>
            <input inputMode="numeric" aria-label={`${name} balance`} placeholder="Balance" value={typed} onChange={(e) => { setTyped(e.target.value); setError(null); }} />
            <button className="btn s" disabled={busy || !typed.trim()}>Save</button>
          </form>
        )}</span>
      <span className="soft up">{updated ? <><span className="only">Updated </span>{updated}</> : <span className="nv">Never</span>}<small className="src">{source}</small></span>
      <span className="ex">{expires && <span className={expires.urgent ? "alert" : "soft"}><span className="only">{expires.alone}</span><span className="nv">{expires.text}</span></span>}{noExpiry && <span className="soft"><span className="only">{noExpiry === "Never" ? "Never expires" : "Expiry not stated"}</span><span className="nv">{noExpiry}</span></span>}{rule && <small>{rule}</small>}</span>
      <span className="num ed"><button type="button" className="link max-sm:min-h-11" aria-expanded={open} aria-controls={id} aria-label={`${open ? "Close" : "Edit"} ${name}`} onClick={() => onOpen(!open)}>{open ? "Close" : "Edit"}</button></span>
    </div>
    {error && <p role="alert" className="alert row-error">{error}</p>}
    <div id={id} hidden={!open}>{open && children}</div>
  </>;
}

function AccountRow({ account: { row, program }, data, cards, expiries, now, editing, onEditing, onSaved, onPartner }: MyPointsProps & { account: Account }) {
  const target = `account:${row.id}`;
  const group = program ? progGroup(program) : "none";
  const balance = balanceOf(row);
  const today = istDay(now);
  const next = program ? nextExpiry(program, row, expiries, today) : row.points_expire_on ? { on: row.points_expire_on, amount: null } : null;
  const name = `${row.owner ? `${row.owner}’s ` : ""}${program ? progName(program) : row.program_name}`;
  const twins = data.loyalty.filter((l) => l.program_name === row.program_name && l.owner === row.owner).length > 1;
  const rule = program ? MEMBER_RULES[program].expiry : null;
  const alliance = group !== "hotel" && program ? PROGRAM_GROUPS.find((g) => g.key === group)!.label : "";
  const save = async (form: AccountForm) => {
    const failed = await saveAccount(form, row);
    if (!failed) { onEditing(null); await onSaved(`${name} saved.`); }
    return failed;
  };
  return (
    <Row mark={<Mark group={group} />} name={name} small={[alliance, twins ? row.member_id ?? "" : "", row.tier === name ? "" : row.tier ?? ""].filter(Boolean).join(", ")} balance={balance}
      source={row.source === "manual" ? "Saved manually" : accountSource(program, row.owner)} updated={balance == null ? null : shortDay(istDay(new Date(row.updated_at)), now)}
      expires={next && balance !== 0 ? expiryText(next, now) : null} noExpiry={next || !balance ? undefined : rule?.never ? "Never" : "Not stated"} rule={balance && !rule?.never ? rule?.short : undefined}
      open={editing === target} onOpen={(open) => onEditing(open ? target : null)} onName={program ? () => onPartner(program) : undefined}
      onQuickSave={(typed) => save({ ...formOf(row), balance: typed })}>
      <EditAccount row={row} data={data} family={familyNames(cards, data.loyalty)} onSave={save} onRemove={async () => {
        if (!window.confirm(`Remove ${name} and its saved balance? This can’t be undone.`)) return null;
        const failed = await removeAccount(row.id);
        if (!failed) { onEditing(null); await onSaved(`${name} removed.`); }
        return failed;
      }} />
    </Row>
  );
}

function EditAccount({ row, data, family, onSave, onRemove }: {
  row: LoyaltyRow; data: RedemptionsData; family: string[]; onSave: (form: AccountForm) => Promise<string | null>; onRemove: () => Promise<string | null>;
}) {
  const [f, setF] = useState(() => formOf(row));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof AccountForm) => (e: { target: { value: string } }) => { setF((old) => ({ ...old, [k]: e.target.value })); setError(null); };
  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(await task());
    setBusy(false);
  };
  const linked = data.cards.map((c) => `${cardLabel(c)} ••${c.last4}`);
  return (
    <form className="extra" onSubmit={(e) => { e.preventDefault(); void run(() => onSave(f)); }}>
      <label className="f">Balance<input autoFocus inputMode="numeric" value={f.balance} onChange={set("balance")} onFocus={(e) => e.target.select()} /></label>
      <label className="f">Points expire<input type="date" value={f.points_expire_on} onChange={set("points_expire_on")} /></label>
      <label className="f">Status<input value={f.tier} placeholder="Gold" onChange={set("tier")} /></label>
      <label className="f">Status until<input type="date" value={f.tier_expires_on} onChange={set("tier_expires_on")} /></label>
      <label className="f">Membership number<input value={f.member_id} autoComplete="off" onChange={set("member_id")} /></label>
      <label className="f">Linked card<select value={f.linked_card} onChange={set("linked_card")}>
        <option value="">None</option>
        {f.linked_card && !linked.includes(f.linked_card) && <option value={f.linked_card}>{f.linked_card}</option>}
        {linked.map((l) => <option key={l} value={l}>{l}</option>)}
      </select></label>
      {family.length > 0 && <label className="f">Whose account<select value={f.owner} onChange={set("owner")}>
        <option value="">Yours</option>
        {[...new Set([...family, ...(f.owner ? [f.owner] : [])])].map((n) => <option key={n} value={n}>{n}</option>)}
      </select></label>}
      <label className="f full">Notes<textarea rows={3} value={f.notes} onChange={set("notes")} /></label>
      {error && <p role="alert" className="alert full">{error}</p>}
      <div className="acts full">
        <button className="btn s" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="link danger" disabled={busy} onClick={() => void run(onRemove)}>Remove account</button>
      </div>
    </form>
  );
}

function CardRow({ card, history, now, editing, onEditing, onSaved }: MyPointsProps & { card: PointsCard; history: RewardBalanceRow[] }) {
  const target = `card:${card.id}`;
  const name = cardFullName(card);
  const expiry = card.expires_on && card.balance ? expiryText({ on: card.expires_on, amount: null }, now) : null;
  const save = async (form: BalanceForm) => {
    const failed = await saveCardBalance(card, form);
    if (!failed) { onEditing(null); await onSaved(`${name} saved.`); }
    return failed;
  };
  const blank: BalanceForm = { balance: "", as_of: istDay(now), expires_on: card.expires_on ?? "", notes: "" };
  return (
    <Row card mark={<CardArt productKey={card.product_key} />} name={name} balance={card.balance} source={cardSource(card)}
      updated={card.as_of ? shortDay(card.as_of, now) : null} expires={expiry} open={editing === target} onOpen={(open) => onEditing(open ? target : null)}
      onQuickSave={(typed) => save({ ...blank, balance: typed })}>
      <EditCard card={card} blank={{ ...blank, balance: card.balance == null ? "" : fmtNum(card.balance) }} history={history} onSave={save} onDelete={async (id) => {
        if (!window.confirm("Delete this saved balance? This can’t be undone.")) return null;
        const failed = await removeCardBalance(id);
        if (!failed) await onSaved("Saved balance deleted.");
        return failed;
      }} />
    </Row>
  );
}

function EditCard({ card, blank, history, onSave, onDelete }: {
  card: PointsCard; blank: BalanceForm; history: RewardBalanceRow[];
  onSave: (form: BalanceForm) => Promise<string | null>; onDelete: (id: string) => Promise<string | null>;
}) {
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof BalanceForm) => (e: { target: { value: string } }) => { setF((old) => ({ ...old, [k]: e.target.value })); setError(null); };
  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(await task());
    setBusy(false);
  };
  const earns = CARD_REGISTRY[card.product_key]?.rewards?.earn_summary;
  return (
    <form className="extra" onSubmit={(e) => { e.preventDefault(); void run(() => onSave(f)); }}>
      <label className="f">Balance<input autoFocus inputMode="numeric" value={f.balance} onChange={set("balance")} onFocus={(e) => e.target.select()} /></label>
      <label className="f">Balance as of<input type="date" value={f.as_of} onChange={set("as_of")} /></label>
      <label className="f">Points expire<input type="date" value={f.expires_on} onChange={set("expires_on")} /></label>
      <label className="f">Note<input value={f.notes} onChange={set("notes")} /></label>
      {error && <p role="alert" className="alert full">{error}</p>}
      <div className="acts full"><button className="btn s" disabled={busy}>{busy ? "Saving…" : "Save"}</button>{earns && <span className="soft sm">Earns {earns}</span>}</div>
      {history.length > 0 && <div className="full"><h3>Saved balances</h3><div className="hist">
        {history.slice(0, 6).map((h) => [
          <span key="d" className="soft">{fmtDate(h.as_of)}</span>, <b key="b" className="num">{fmtNum(Number(h.balance))}</b>, <span key="n" className="soft why">{h.notes}</span>,
          <button key="x" type="button" className="link danger sm" disabled={busy} aria-label={`Delete the balance from ${fmtDate(h.as_of)}`} onClick={() => void run(() => onDelete(h.id))}>Delete</button>,
        ])}
      </div></div>}
    </form>
  );
}

// ── Lounges ─────────────────────────────────────────────────────────────────

function Lounges({ data }: { data: RedemptionsData }) {
  const cards = data.cards.flatMap((card) => {
    const spec = CARD_REGISTRY[card.product_key];
    return spec?.lounge?.domestic || spec?.lounge?.international ? [{ card, spec }] : [];
  });
  if (!cards.length) return null;
  const line = (where: string, l: { provider: string; visits_per_year: number | string } | undefined) =>
    l && <p className="soft">{where}: {l.provider}, {typeof l.visits_per_year === "number" ? `${l.visits_per_year} visits a year` : l.visits_per_year}</p>;
  return (
    <details className="panel fold">
      <summary><span>Lounge access from your cards</span><span className="soft sm">{cards.length} cards</span><Chevron /></summary>
      <div className="inside lounges">{cards.map(({ card, spec }) => (
        <div key={card.id}><b>{cardLabel(card)}</b>{line("In India", spec.lounge.domestic)}{line("Abroad", spec.lounge.international)}
          {spec.benefits_verified_at && <p className="soft sm">Checked {fmtDate(spec.benefits_verified_at)}</p>}</div>
      ))}</div>
    </details>
  );
}
