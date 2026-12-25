begin;

-- Amount and day as printed on a balanced statement paired by the existing
-- statement reconciler. Keep the original alert data for the Spend ledger.
alter table public.transactions
  add column statement_amount_inr numeric(12,2),
  add column statement_txn_on date,
  add constraint transactions_statement_spend_pair check (
    (statement_amount_inr is null and statement_txn_on is null) or
    (statement_amount_inr is not null and statement_amount_inr between 0.01 and 9999999999.99 and statement_txn_on is not null)
  );

alter table public.orders add column match_reviewed_at timestamptz;

create table public.card_year_overrides (
  card_id uuid not null references public.cards(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  year_start date not null,
  year_end date not null check (year_end - year_start between 364 and 365),
  purchases_inr numeric(12,2) not null check (purchases_inr between 0 and 9999999999.99),
  refunds_inr numeric(12,2) not null check (refunds_inr between 0 and 9999999999.99),
  primary key (card_id, year_start, year_end)
);

create index card_year_overrides_user_idx on public.card_year_overrides (user_id);
alter table public.card_year_overrides enable row level security;
create policy card_year_overrides_own on public.card_year_overrides
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid()) and exists (
      select 1 from public.cards c
      where c.id = card_year_overrides.card_id and c.user_id = (select auth.uid())
    )
  );
grant select, insert, update, delete on public.card_year_overrides to authenticated;

create table public.notification_decisions (
  user_id uuid not null references auth.users(id) on delete cascade,
  notice_key text not null check (notice_key ~ '^[a-f0-9]{64}$'),
  decision text not null check (decision in ('dismissed', 'resolved')),
  primary key (user_id, notice_key)
);

alter table public.notification_decisions enable row level security;
create policy notification_decisions_own on public.notification_decisions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.notification_decisions to authenticated;

commit;
