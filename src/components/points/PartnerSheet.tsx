"use client";

// One airline or hotel programme: what he has there, every way in, what it is
// good for and what to watch. Opens over any Points tab.

import type { AwardPrice } from "@/lib/award-prices/book";
import { placeName } from "@/lib/award-prices/places";
import { fmtDate, fmtNum } from "@/lib/format";
import { chainRatio, progGroup, progName } from "@/lib/points/labels";
import { tripOf, type Trip } from "@/lib/points/trip";
import { bestWay, keeps, type Batch, type MapCard, type PlanWallet } from "@/lib/points/wallet";
import type { LoyaltyRow } from "@/lib/perks";
import { balanceOf } from "@/lib/transfer-partners/partner-holdings";
import type { Source } from "@/lib/transfer-partners/cards";
import { MEMBER_RULES, MEMBER_RULES_CHECKED_ON } from "@/lib/transfer-partners/member-rules";
import { PARTNER_GUIDES, PARTNER_GUIDES_CHECKED_ON } from "@/lib/transfer-partners/partner-guides";
import { BRIDGES, PROGRAM_GROUPS, PROGRAMS, type ProgramKey } from "@/lib/transfer-partners/programs";
import { Chevron, Mark, Sheet } from "./ui";

/** The first sentences of a longer note; the rest is one tap away. */
export const firstSentences = (text: string, count: number) => text.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).slice(0, count).join(" ");

/** Trips in the price book this programme pays for: from home first, one per
 *  place, the nicer cabin ahead of the cheaper one. */
export function goodFor(book: AwardPrice[], program: ProgramKey, home: string, most = 4): AwardPrice[] {
  const seen = new Set<string>();
  return book.filter((p) => p.program === program)
    .sort((a, b) => Number(b.place.startsWith(`${home}>`)) - Number(a.place.startsWith(`${home}>`)) || (a.style === b.style ? a.points - b.points : a.style === "luxury" ? -1 : 1))
    .filter((p) => !seen.has(p.place) && seen.add(p.place)).slice(0, most);
}

export default function PartnerSheet({ program, cards, rateChange, accounts, next, family = [], book, home, onClose, onEdit, onAdd, onPlan, onTrip }: {
  program: ProgramKey;
  cards: MapCard[];
  rateChange: boolean;
  /** Saved accounts in this programme, his own and his family's. */
  accounts: LoyaltyRow[];
  next: Batch | undefined;
  family?: PlanWallet["family"];
  book: AwardPrice[];
  home: string;
  onClose: () => void;
  onEdit: (accountId: string) => void;
  onAdd: (program: ProgramKey) => void;
  onPlan: (program: ProgramKey) => void;
  onTrip: (trip: Trip) => void;
}) {
  const p = PROGRAMS[program], group = progGroup(program), guide = PARTNER_GUIDES[program], rules = MEMBER_RULES[program];
  const own = accounts.filter((a) => !a.owner), others = accounts.filter((a) => a.owner);
  const theirs = family.flatMap((f) => (f.next[program] ? [{ owner: f.owner, next: f.next[program]! }] : []));
  const ways = cards.flatMap((c) => {
    const now = bestWay(c.now, program), later = bestWay(c.later, program);
    const direct = c.now.partners.find((x) => x.program === program);
    return now || later ? [{ c, now, later, direct: now && now.hops.length === 1 ? direct : undefined }] : [];
  }).sort((a, b) => (b.now ? keeps(b.now) : 0) - (a.now ? keeps(a.now) : 0));
  const text = (way: typeof ways[number]["now"]) => (way ? chainRatio(way.hops).text : "No");
  const changes = rateChange && ways.some((w) => text(w.now) !== text(w.later));
  const bridges = BRIDGES.filter((b) => b.to === program);
  const trips = goodFor(book, program, home);

  return (
    <Sheet label={p.name} onClose={onClose}>
      <p className="path sm plain"><Mark group={group} />{PROGRAM_GROUPS.find((g) => g.key === group)!.label}</p>
      <h2>{p.name}</h2>
      {[...own, ...others].map((a) => {
        const balance = balanceOf(a);
        return <p key={a.id} className="soft">{balance == null ? `${a.owner ? `${a.owner}’s balance` : "Balance"} not added yet` : <>{a.owner ? `${a.owner} has` : "You have"} <b className="ink">{fmtNum(balance)} {p.unit}</b></>}
          {balance != null && a.source === "manual" && <> (saved manually)</>}
          <button type="button" className="link gap max-sm:min-h-11 max-sm:min-w-11" onClick={() => onEdit(a.id)}>Edit</button></p>;
      })}
      {!own.length && <p className="soft">You haven’t added an account.<button type="button" className="link gap" onClick={() => onAdd(program)}>Add it</button></p>}

      <h3>Ways in</h3>
      {ways.length + bridges.length ? <div className={`ways ${changes ? "" : "one"}`}>
        <span className="h">From</span><span className="h num">{changes ? "Now" : "Ratio"}</span>{changes && <span className="h num">From 1 Jan</span>}
        {ways.map(({ c, now, later, direct }) => {
          const via = (now ?? later)!.hops.slice(0, -1).map((h) => progName(h.program));
          const small = [via.length ? `via ${via.join(", then ")}` : "", direct?.disputed ? `Guides disagree: ${direct.disputed}` : direct?.note ?? ""].filter(Boolean);
          return <Way key={c.product_key} name={c.name} small={small} now={text(now)} later={changes ? text(later) : null} />;
        })}
        {bridges.map((b) => <Way key={b.from} name={`${progName(b.from)} ${PROGRAMS[b.from].unit}`} now={`${b.ratio.from}:${b.ratio.to}`} later={changes ? `${b.ratio.from}:${b.ratio.to}` : null}
          small={b.bonus ? [`plus ${fmtNum(b.bonus.extra)} for every ${fmtNum(b.bonus.per)} moved at once`] : []} />)}
      </div> : null}
      {!ways.length && <p className="soft pad">None of your cards move points here.</p>}

      {trips.length > 0 ? <>
        <h3>Good for</h3>
        {trips.map((t) => (
          <button key={t.kind + t.place} type="button" className="li" onClick={() => onTrip(tripOf(t.kind, t.place))}>
            <span>{placeName(t.place)}<br /><span className="sm soft">{t.kind === "flight" ? [t.detail, t.title].filter(Boolean).join(" on ") : t.title}</span></span>
            <b className="num">{fmtNum(t.points)}<span className="sm soft plain">{t.kind === "hotel" ? " a night" : " a seat"}</span></b>
          </button>
        ))}
      </> : guide?.examples?.length ? <>
        <h3>Good for</h3>
        {guide.examples.slice(0, 3).map((e) => <div key={e.title} className="li"><span>{tidyRoute(e.title)}</span>{e.points != null && <b className="num">{fmtNum(e.points)}</b>}</div>)}
      </> : null}

      <h3>Expiry</h3>
      {next && <p><b>{next.amount != null ? `${fmtNum(next.amount)} of yours expire on ${fmtDate(next.on)}.` : next.about ? `Yours last until about ${fmtDate(next.on)}.` : `Yours show an expiry of ${fmtDate(next.on)}.`}</b>
        {next.amount != null && !next.about && <> From your statement.</>}
        {next.about && <span className="soft"> cardIQ worked that out from your emails, so the real date can be a little later.</span>}</p>}
      {theirs.map((t) => <p key={t.owner}><b>{t.owner}’s show an expiry of {fmtDate(t.next.on)}.</b></p>)}
      {[...own, ...others].map((a) => a.notes?.trim() && <p key={a.id} className="whitespace-pre-line break-words my-2">
        {accounts.length > 1 && <b>{a.owner ? `${a.owner}’s notes` : "Your notes"}<br /></b>}{a.notes}
      </p>)}
      <p>{rules.expiry.text}</p>
      <h3>Family</h3>
      <p>{rules.shareText}</p>
      {rules.bookText && <p>{rules.bookText}</p>}
      {guide && <>
        <h3>Watch out for</h3><p>{firstSentences(guide.watch, 2)}</p>
        <details className="fold bare">
          <summary><span className="link">Read the full notes</span><Chevron /></summary>
          <div className="inside">
            <p><b>{guide.pitch}.</b> {guide.use}</p><p>{guide.watch}</p>
            {trips.length > 0 && guide.examples?.map((e) => <p key={e.title}><b>{tidyRoute(e.title)}{e.points != null && `, ${fmtNum(e.points)}`}.</b> {e.detail}</p>)}
            <p className="soft sm">Checked {fmtDate(PARTNER_GUIDES_CHECKED_ON)}. <Sources list={guide.sources} /></p>
            <p className="soft sm">Expiry and family rules checked {fmtDate(MEMBER_RULES_CHECKED_ON)}. <Sources list={rules.sources} /></p>
          </div>
        </details>
      </>}
      <button type="button" className="btn foot" onClick={() => onPlan(program)}>Plan with {progName(program)}</button>
    </Sheet>
  );
}

const Sources = ({ list }: { list: Source[] }) => (list.length ? <>Sources: {list.map((s, i) => (
  <span key={s.url}>{i > 0 && ", "}<a className="link" href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a></span>
))}</> : <>From travel guides, because the programme’s own page couldn’t be read.</>);

const tidyRoute = (title: string) => title.replace(/ [→↔] /g, " to ").replace(/ · /g, ", ");

const Way = ({ name, small, now, later }: { name: string; small: string[]; now: string; later: string | null }) => <>
  <span>{name}{small.map((s) => <span key={s} className="soft sm"><br />{s}</span>)}</span>
  <b className="num">{now}</b>
  {later != null && <span className={`num ${later === now ? "" : "alert"}`}>{later}</span>}
</>;
