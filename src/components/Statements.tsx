"use client";

// Cards → Statements: which card statements still need a password, what each checked
// one changed, and anything on them or in the daily money check worth a look.

import { useCallback, useEffect, useState } from "react";
import { istDay } from "@/lib/rewards/dates";
import { fmtDate } from "@/lib/format";
import { showAlerts, useHiddenAlerts } from "@/lib/hidden-alerts";
import { invalidateHomeSpend } from "@/lib/home-spend-cache";
import { plural } from "@/lib/points/labels";
import type { BankToCheck, Change, CheckedStatement, LookItem } from "@/lib/statements/desk";
import { invalidateTransactionsAll } from "@/lib/transactions-cache";
import { refreshVoucherLimits } from "@/lib/voucher-limits-cache";
import { Alert, HideButton } from "./HideAlert";
import { askDesk, type Desk } from "./LookLine";
import "./statements.css";

type Outcome = { opened: number; unread: number; locked: number; damaged: number; left: number; added: number; billed: number };
type Job = { state: "queued" | "checking" } | { state: "failed"; text: string } | { state: "done"; bank: string; text: string };

const FIRST = 3;
const FIRST_CHECKED = 6;
const DAY = 86400000;
// One bank at a time, in the order pressed, so he can type them all and walk away. Kept
// outside the screen so leaving it and coming back can't start two at once.
const line = { last: Promise.resolve() };
const inLine = (job: () => Promise<void>) => { line.last = line.last.then(job); };

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** What one press of Check did, in one line. */
export function outcomeText(o: Outcome): string {
  const did = [o.added ? `added ${o.added} that ${o.added === 1 ? "was" : "were"} missing` : "", o.billed ? `noted what the bank billed for ${plural(o.billed, "charge")}` : ""].filter(Boolean);
  return [
    `Opened ${o.opened}${did.length ? ` and ${did.join(", and ")}` : o.unread ? "" : ". Nothing was missing"}.`,
    o.unread ? `${o.unread} couldn’t be read, so nothing from ${o.unread === 1 ? "it" : "them"} was used.` : "",
    o.locked ? `${o.locked} stayed locked and need${o.locked === 1 ? "s" : ""} a different password.` : "",
    o.damaged ? `${o.damaged} couldn’t be opened: the file looks damaged.` : "",
    o.left ? `${o.left} more to go: press Check again.` : "",
  ].filter(Boolean).join(" ");
}

type Problem = { id: string; text: string } | null;
/** What the daily check should own up to, or null when it ran properly and recently. */
export function checkProblem(desk: Pick<Desk, "ran_at" | "ran_ok">, now: number): Problem {
  if (!desk.ran_at) return { id: "controls-never", text: "The daily money check hasn’t run yet, so only your statements are covered here." };
  const day = fmtDate(istDay(new Date(desk.ran_at)));
  if (now - Date.parse(desk.ran_at) > 1.5 * DAY) return { id: `controls-old:${desk.ran_at}`, text: `The daily money check last ran on ${day}, so this list may be out of date.` };
  return desk.ran_ok ? null : { id: `controls-partial:${desk.ran_at}`, text: "The last daily money check couldn’t look everywhere, so something may be missing here." };
}

export default function Statements() {
  const [desk, setDesk] = useState<Desk & { problem: Problem } | null>(null);
  const [deskError, setDeskError] = useState<string | null>(null);
  const [banks, setBanks] = useState<BankToCheck[] | null>(null);
  const [banksError, setBanksError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [again, setAgain] = useState<BankToCheck[]>([]);

  const loadDesk = useCallback(() => askDesk<Desk>().then((d) => { setDesk({ ...d, problem: checkProblem(d, Date.now()) }); setDeskError(null); }, (e: Error) => setDeskError(e.message)), []);
  const loadBanks = useCallback(() => askDesk<{ banks: BankToCheck[] }>("?part=waiting").then((b) => { setBanks(b.banks); setBanksError(null); }, (e: Error) => setBanksError(e.message)), []);
  useEffect(() => { void loadDesk(); void loadBanks(); }, [loadDesk, loadBanks]);

  const check = ({ family, bank }: BankToCheck, password: string) => {
    const set = (job: Job) => setJobs((all) => ({ ...all, [family]: job }));
    set({ state: "queued" });
    inLine(async () => {
      set({ state: "checking" });
      try {
        const res = await fetch("/api/statements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bank: family, password }) });
        const body = await res.json().catch(() => null) as (Outcome & { error?: string }) | null;
        if (!res.ok || !body) { set({ state: "failed", text: body?.error ?? "That took too long. It’s safe to try again." }); return; }
        set({ state: "done", bank, text: outcomeText(body) });
        setAgain((list) => list.filter((b) => b.family !== family));
        invalidateHomeSpend();
        void invalidateTransactionsAll();
        refreshVoucherLimits();
        await Promise.all([loadDesk(), loadBanks()]);
      } catch {
        set({ state: "failed", text: "Couldn’t reach cardIQ. Check your connection and try again." });
      }
    });
  };

  const waiting = banks?.reduce((n, b) => n + b.count, 0) ?? 0;
  const unread = desk?.checked.filter((c) => c.result === "didnt_balance").length ?? 0;
  const months = [...new Set((banks ?? []).map((b) => b.months))];
  const shown = [...(banks ?? []), ...again.filter((a) => !banks?.some((b) => b.family === a.family))];
  const finished = Object.entries(jobs).flatMap(([family, job]) => job.state === "done" && !shown.some((b) => b.family === family) ? [{ family, ...job }] : []);

  return <div className="stm">
    <header className="stm-top">
      <div>
        <h2>{banks ? (waiting ? `${waiting} to check` : unread ? `${unread} couldn’t be read` : "All checked") : banksError ? "Statements" : "Looking for statements…"}</h2>
        {banks && <p>{waiting ? `${plural(banks.length, "bank")}${months.length === 1 ? `, ${months[0]}` : ""}` : unread ? "Nothing else is waiting for a password." : "Every statement since November is in."}</p>}
      </div>
      {shown.length > 0 && <p className="stm-safe">Passwords are used once, never saved.</p>}
    </header>

    {desk ? <WorthALook look={desk.look} problem={desk.problem} /> : deskError && <Failed id="statements-load" text={deskError} retry={() => { void loadDesk(); if (banksError) void loadBanks(); }} />}

    {/* When nothing at all loads, one line says it for both. */}
    {banksError && (desk || !deskError) && <Failed id="statements-gmail" text={banksError} retry={loadBanks} />}
    {(shown.length > 0 || finished.length > 0) && <section className="stm-box" aria-label="Statements to check">
      {shown.map((b, i) => <BankRow key={b.family} bank={b} first={i === 0} job={jobs[b.family]} onCheck={(password) => check(b, password)} />)}
      {finished.map((f) => <div key={f.family} className="stm-bank stm-finished" role="status"><strong>{f.bank}</strong><p>{f.text}</p></div>)}
    </section>}

    {desk && desk.checked.length > 0 && <Checked list={desk.checked}
      onAgain={(c) => {
        const known = [...(banks ?? []), ...again].some((b) => b.family === c.family);
        if (!known) setAgain((list) => [...list, { family: c.family, bank: c.bank, cards: c.cards, count: 0, months: "", hints: [] }]);
        setJobs(({ [c.family]: _gone, ...rest }) => rest);
        document.querySelector(".stm")?.scrollIntoView({ behavior: "smooth" });
      }} />}
  </div>;
}

function Failed({ id, text, retry }: { id: string; text: string; retry: () => void }) {
  const again = <button type="button" onClick={retry}>Try again</button>;
  return <Alert id={id} what={text} className="stm-failed" quiet={<>Not loaded. {again}</>}>{text} {again}</Alert>;
}

function LookRow({ item }: { item: LookItem }) {
  return <li>
    <span className={`stm-topic stm-topic-${item.topic.toLowerCase()}`}>{item.topic}</span>
    <p>{item.text}</p>
    <HideButton ids={[item.key]} what={item.text} />
  </li>;
}

export function WorthALook({ look, problem }: { look: LookItem[]; problem: Problem }) {
  const hidden = useHiddenAlerts();
  const [all, setAll] = useState(false);
  const open = look.filter((l) => !hidden.has(l.key));
  const away = look.filter((l) => hidden.has(l.key)).map((l) => l.key);
  const main = open.filter((l) => l.rank < 3), small = open.filter((l) => l.rank === 3);
  const first = all ? main : main.slice(0, FIRST);
  const more = main.length - first.length;
  return <>
    {problem && !hidden.has(problem.id) && <p className="stm-failed">{problem.text} <HideButton ids={[problem.id]} what={problem.text} /></p>}
    {open.length > 0 && <section className="stm-look" aria-label="Worth a look">
      <header><h3>Worth a look {main.length > 0 && <span>{main.length}</span>}</h3><HideButton ids={open.map((l) => l.key)} what="everything worth a look" label="Hide all" /></header>
      {first.length > 0 && <ul>{first.map((l) => <LookRow key={l.key} item={l} />)}</ul>}
      {(more > 0 || all) && main.length > FIRST && <button type="button" className="stm-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</button>}
      {small.length > 0 && <details><summary>{plural(small.length, "small thing")}, fine unless one looks wrong to you</summary><ul>{small.map((l) => <LookRow key={l.key} item={l} />)}</ul></details>}
    </section>}
    {away.length > 0 && <p className="stm-away">{away.length} hidden until you next sign in. <button type="button" onClick={() => showAlerts(...away)}>Show</button></p>}
    {!look.length && !problem && <p className="stm-clear">Nothing looks wrong on your bills, refunds or points.</p>}
  </>;
}

export function BankRow({ bank, first = true, job, onCheck }: { bank: BankToCheck; /** Open on a phone without a tap. */ first?: boolean; job?: Job; onCheck: (password: string) => void }) {
  const [password, setPassword] = useState("");
  const [tapped, setTapped] = useState(false);
  const busy = job?.state === "queued" || job?.state === "checking";
  const failed = job?.state === "failed";
  const done = job?.state === "done";
  useEffect(() => { if (done) setPassword(""); }, [done]);
  // The other ways a bank builds its password only matter once the first hasn't worked.
  const hints = failed || done ? bank.hints : bank.hints.slice(0, 1);
  const id = `stm-${bank.family}`;
  // A phone shows one bank's box at a time; on a laptop every box is always there.
  const folded = !first && !tapped && !job;
  return <form className={`stm-bank ${folded ? "stm-folded" : ""}`} onSubmit={(e) => { e.preventDefault(); if (password.trim() && !busy) onCheck(password); }}>
    <div className="stm-who">
      <strong>{bank.bank}</strong>
      <p>{bank.cards}</p>
      <p>{bank.count ? `${plural(bank.count, "statement")}, ${bank.months}` : "To try again"}</p>
    </div>
    {folded && <button type="button" className="stm-unfold" aria-label={`Type the ${bank.bank} password`} onClick={() => setTapped(true)}>Open</button>}
    <div className="stm-pass">
      <input type="password" autoComplete="off" aria-label={`Password for ${bank.bank} statements`} aria-describedby={`${id}-hint`} placeholder="Statement password"
        value={password} disabled={busy} onChange={(e) => setPassword(e.target.value)} />
      <div id={`${id}-hint`}>{hints.map((h, i) => <p key={h.rule}>{i > 0 && <b>Or: </b>}{h.rule}. Like <code>{h.example}</code></p>)}</div>
      {failed && <p className="stm-bad" role="alert">{job.text}</p>}
      {done && <p className="stm-good" role="status">{job.text}</p>}
    </div>
    <button type="submit" className="stm-go" disabled={busy || !password.trim()}>{job?.state === "checking" ? "Checking…" : job?.state === "queued" ? "Next in line" : "Check"}</button>
  </form>;
}

const SAID: Record<Change["kind"], string> = { charge: "Charge", refund: "Refund", fee: "Bank fees", fee_back: "Fees returned" };

export function Checked({ list, onAgain }: { list: CheckedStatement[]; onAgain: (c: CheckedStatement) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, FIRST_CHECKED);
  return <section className="stm-box" aria-label="Checked statements">
    <h3>Checked</h3>
    {shown.map((c) => {
      const unread = c.result === "didnt_balance";
      return <details key={c.key} className="stm-checked">
        <summary>
          <span><strong>{c.bank}</strong> {c.cards}<small>{fmtDate(c.received_on)}</small></span>
          <span className={unread ? "stm-bad" : "stm-good"}>{unread ? "Couldn’t be read" : c.changes.length ? `${c.changes.length} added` : c.result === "no_activity" ? "No charges" : "Nothing missing"}</span>
        </summary>
        {unread ? <p>cardIQ’s reading doesn’t add up to the bank’s own total, so nothing from it was used. The bank has probably changed its layout, so ask Claude to look at it first. <button type="button" onClick={() => onAgain(c)}>Try again</button></p>
          : c.result === "no_activity" ? <p>The bank lists no charges or payments on this one.</p> : <>
            <p>{[c.total_due != null && c.total_due > 0 ? `Bill ${rupees(c.total_due)}` : "", plural(c.lines, "line"), "adds up to the bank’s own total"].filter(Boolean).join(", ")}.</p>
            {c.changes.length > 0 && <table><caption className="sr-only">Added from this statement</caption><tbody>
              {c.changes.map((x) => <tr key={x.id}><td>{fmtDate(x.on)}</td><td>{x.merchant}<small>{SAID[x.kind]}</small></td><td>{x.kind === "refund" || x.kind === "fee_back" ? "+" : ""}{rupees(x.amount)}</td></tr>)}
            </tbody></table>}
          </>}
      </details>;
    })}
    {list.length > FIRST_CHECKED && <button type="button" className="stm-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${list.length - FIRST_CHECKED} older`}</button>}
  </section>;
}
