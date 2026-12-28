"use client";

// Free nights, flight vouchers and other certificates he was given. Folded
// under My points. Gift cards he bought live in the Vouchers wallet instead.

import { useMemo, useState } from "react";
import MissingTableNotice from "@/components/MissingTableNotice";
import { fmtDate, fmtINR } from "@/lib/format";
import { listOf, plural } from "@/lib/points/labels";
import {
  effectiveVoucherStatus, parseVoucherQuantity, parseVoucherValue, sortVouchersForDisplay, VOUCHER_TYPE_LABELS, type PerkVoucherRow,
} from "@/lib/redemptions";
import { cardLabel, EXPIRY_WINDOW_DAYS, type RedemptionsData } from "@/lib/redemptions-data";
import { expiryState } from "@/lib/perks";
import { removeCertificate, saveCertificate, setCertificateStatus } from "./saves";
import { Chevron, Sheet, Warn } from "./ui";

type Form = {
  brand: string; title: string; voucher_type: PerkVoucherRow["voucher_type"]; quantity: string; value_inr: string; expires_on: string;
  card_id: string; granted_by: string; code: string; status: PerkVoucherRow["status"]; notes: string;
};
const EMPTY: Form = {
  brand: "", title: "", voucher_type: "hotel_night", quantity: "1", value_inr: "", expires_on: "", card_id: "", granted_by: "", code: "", status: "unused", notes: "",
};
const formFrom = (v: PerkVoucherRow): Form => ({
  brand: v.brand, title: v.title ?? "", voucher_type: v.voucher_type, quantity: String(v.quantity), value_inr: v.value_inr == null ? "" : String(v.value_inr),
  expires_on: v.expires_on ?? "", card_id: v.card_id ?? "", granted_by: v.granted_by ?? "", code: v.code ?? "", status: v.status, notes: v.notes ?? "",
});

const NEW = "new";

export default function Certificates({ data, now, open, onOpen, onSaved, onWallet }: {
  data: RedemptionsData; now: Date;
  /** The certificate being edited, "new" while adding one, or null. */
  open: string | null; onOpen: (id: string | null) => void;
  onSaved: (said: string) => Promise<void>; onWallet: () => void;
}) {
  const [search, setSearch] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortVouchersForDisplay(data.vouchers.filter((v) => !q || `${v.brand} ${v.title ?? ""} ${v.granted_by ?? ""} ${v.notes ?? ""}`.toLowerCase().includes(q)), now);
  }, [data.vouchers, search, now]);
  const live = sorted.filter((v) => effectiveVoucherStatus(v, now) === "unused");
  const done = sorted.length - live.length;
  const visible = showDone ? sorted : live;
  const unused = data.vouchers.filter((v) => effectiveVoucherStatus(v, now) === "unused").length;
  const editing = open && open !== NEW ? data.vouchers.find((v) => v.id === open) : undefined;

  const run = async (task: () => Promise<string | null>, said: string) => {
    setBusy(true);
    const failed = await task();
    setBusy(false);
    setError(failed);
    if (!failed) await onSaved(said);
  };

  return <>
    <details className="panel fold">
      <summary><span>Free nights and certificates</span><span className="soft sm">{unused ? `${unused} to use` : "None saved"}</span><Chevron /></summary>
      <div className="inside">
        {data.vouchersTableMissing ? <MissingTableNotice feature="Certificates" migration="021_redemptions.sql" /> : <>
          {error && <Warn action="Dismiss" onAction={() => setError(null)}>{error}</Warn>}
          <div className="between stk">
            <p className="soft">Free hotel nights, flight vouchers and card milestone gifts, so none expires unseen.</p>
            <div className="acts"><button type="button" className="btn q s" onClick={onWallet}>Bought gift cards</button><button type="button" className="btn s" onClick={() => onOpen(NEW)}>Add certificate</button></div>
          </div>
          {(data.vouchers.length > 1 || done > 0) && <div className="between cert-tools">
            {data.vouchers.length > 1 && <input className="in" type="search" aria-label="Search certificates" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />}
            {done > 0 && <button type="button" className="link" onClick={() => setShowDone((s) => !s)}>{showDone ? "Hide" : "Show"} used and expired ({done})</button>}
          </div>}
          {data.vouchers.length > 0 && !visible.length && <p className="soft">{search.trim() ? "Nothing matches that search." : "Nothing left to use."}</p>}
          {visible.map((v) => {
            const status = effectiveVoucherStatus(v, now);
            const exp = expiryState(v.expires_on, EXPIRY_WINDOW_DAYS, now);
            const card = data.cards.find((c) => c.id === v.card_id);
            const about = [v.granted_by && `from ${v.granted_by}`, card && `${cardLabel(card)} ••${card.last4}`, v.code && `code ${v.code}`].filter(Boolean) as string[];
            return (
              <div key={v.id} className="li cert">
                <span><b>{v.brand}{v.quantity > 1 && `, ${v.quantity} of them`}</b> <span className="soft">{v.title || VOUCHER_TYPE_LABELS[v.voucher_type]}{status !== "unused" && `, ${status}`}</span>
                  {about.length > 0 && <span className="soft sm"><br />{listOf(about)}</span>}{v.notes && <span className="soft sm"><br />{v.notes}</span>}</span>
                <span className="num">{v.value_inr != null && <b>{fmtINR(Number(v.value_inr))}</b>}<br />
                  <span className={`sm ${exp.kind === "expired" || exp.kind === "soon" ? "alert" : "soft"}`}>{exp.kind === "none" ? "Expiry not added"
                    : exp.kind === "expired" ? `Expired ${fmtDate(v.expires_on!)}` : exp.kind === "soon" ? (exp.days ? `Expires in ${plural(exp.days, "day")}` : "Expires today") : `Expires ${fmtDate(v.expires_on!)}`}</span>
                  <span className="cert-acts">
                    {status === "unused" && <button type="button" className="link sm" disabled={busy} onClick={() => void run(() => setCertificateStatus(v.id, "used"), `${v.brand} marked used.`)}>Mark used</button>}
                    {v.status === "used" && <button type="button" className="link sm" disabled={busy} onClick={() => void run(() => setCertificateStatus(v.id, "unused"), `${v.brand} marked unused.`)}>Not used</button>}
                    <button type="button" className="link sm" onClick={() => onOpen(v.id)}>Edit</button>
                  </span></span>
              </div>
            );
          })}
        </>}
      </div>
    </details>
    {(open === NEW || editing) && <Sheet label={editing ? "Edit certificate" : "Add certificate"} onClose={() => onOpen(null)}>
      <CertificateForm key={open} data={data} before={editing} onDone={async (said) => { onOpen(null); await onSaved(said); }} />
    </Sheet>}
  </>;
}

function CertificateForm({ data, before, onDone }: { data: RedemptionsData; before?: PerkVoucherRow; onDone: (said: string) => Promise<void> }) {
  const [f, setF] = useState<Form>(before ? formFrom(before) : EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => { setF((old) => ({ ...old, [k]: e.target.value })); setError(null); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const quantity = parseVoucherQuantity(f.quantity), value = parseVoucherValue(f.value_inr);
    if (!f.brand.trim()) return setError("Type the brand, such as Taj or Marriott.");
    if (!quantity.ok) return setError(quantity.error);
    if (!value.ok) return setError(value.error);
    const text = (s: string) => s.trim() || null;
    setBusy(true);
    const failed = await saveCertificate(before?.id ?? null, {
      brand: f.brand.trim(), title: text(f.title), voucher_type: f.voucher_type, quantity: quantity.value ?? 1, value_inr: value.value,
      expires_on: f.expires_on || null, card_id: f.card_id || null, granted_by: text(f.granted_by), code: text(f.code), status: f.status, notes: text(f.notes),
      updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (failed) return setError(failed);
    await onDone(`${f.brand.trim()} saved.`);
  };
  const remove = async () => {
    if (!before || !window.confirm(`Remove this ${before.brand} certificate? This can’t be undone.`)) return;
    setBusy(true);
    const failed = await removeCertificate(before.id);
    setBusy(false);
    if (failed) return setError(failed);
    await onDone(`${before.brand} removed.`);
  };

  return <>
    <h2 className="top">{before ? "Edit certificate" : "Add certificate"}</h2>
    <form className="form" onSubmit={submit}>
      <div className="two">
        <label className="f">Brand<input autoFocus value={f.brand} placeholder="Taj" onChange={set("brand")} /></label>
        <label className="f">Kind<select value={f.voucher_type} onChange={set("voucher_type")}>
          {(Object.keys(VOUCHER_TYPE_LABELS) as PerkVoucherRow["voucher_type"][]).map((t) => <option key={t} value={t}>{VOUCHER_TYPE_LABELS[t]}</option>)}</select></label>
      </div>
      <label className="f">What it gives you<input value={f.title} placeholder="1 free night" onChange={set("title")} /></label>
      <div className="two">
        <label className="f">How many<input inputMode="numeric" value={f.quantity} onChange={set("quantity")} /></label>
        <label className="f">Worth about, ₹<input inputMode="numeric" value={f.value_inr} onChange={set("value_inr")} /></label>
      </div>
      <div className="two">
        <label className="f">Expires<input type="date" value={f.expires_on} onChange={set("expires_on")} /></label>
        <label className="f">Status<select value={f.status} onChange={set("status")}><option value="unused">To use</option><option value="used">Used</option><option value="archived">Archived</option></select></label>
      </div>
      <label className="f">From card<select value={f.card_id} onChange={set("card_id")}><option value="">None</option>
        {data.cards.map((c) => <option key={c.id} value={c.id}>{cardLabel(c)} ••{c.last4}</option>)}</select></label>
      <div className="two">
        <label className="f">How you got it<input value={f.granted_by} placeholder="Card milestone" onChange={set("granted_by")} /></label>
        <label className="f">Code<input value={f.code} autoComplete="off" onChange={set("code")} /></label>
      </div>
      <label className="f">Notes<textarea rows={2} value={f.notes} onChange={set("notes")} /></label>
      {error && <p role="alert" className="alert">{error}</p>}
      <div className="acts"><button className="btn" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        {before && <button type="button" className="link danger" disabled={busy} onClick={remove}>Remove</button>}</div>
    </form>
  </>;
}
