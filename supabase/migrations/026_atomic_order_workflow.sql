-- Apply a reviewed association plan in ONE transaction. A concurrent receipt,
-- payment edit, rejection or sync invalidates the snapshot rather than allowing
-- partial matches or overwriting a human decision. No schema/data replacement.
-- No persistent write triggers. Only this RPC takes short table write locks.
-- NOWAIT on table AND row locks refuses contention instead of waiting/deadlocking.
-- Reads remain available; a busy ledger is retried with a fresh preview.
create or replace function public.apply_order_workflow(
  p_user_id uuid, p_snapshot jsonb, p_order_changes jsonb,
  p_voucher_changes jsonb, p_dry_run boolean default false
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  table_name text;
  actual_count bigint;
  differs boolean;
  write_change jsonb;
  p jsonb;
  changed_id uuid;
  required_keys text[];
begin
  if p_user_id is null or (current_user <> 'service_role' and (auth.uid() is null or auth.uid() <> p_user_id)) then
    raise exception 'This matching plan belongs to a different account.';
  end if;
  if pg_catalog.jsonb_typeof(p_order_changes) is distinct from 'array' or pg_catalog.jsonb_typeof(p_voucher_changes) is distinct from 'array' then
    raise exception 'Matching changes must be arrays.';
  end if;
  lock table public.orders,public.vouchers,public.transactions in share row exclusive mode nowait;
  foreach table_name in array array['orders', 'vouchers', 'transactions'] loop
    if pg_catalog.jsonb_typeof(p_snapshot -> table_name) is distinct from 'array' then
      raise exception 'A complete matching snapshot is required.';
    end if;
    -- Deterministic row locks also serialize ordinary Review/payment updates.
    execute pg_catalog.format('select id from public.%I where user_id = $1 order by id for update nowait', table_name) using p_user_id;
    execute pg_catalog.format('select count(*) from public.%I where user_id = $1', table_name) into actual_count using p_user_id;
    if actual_count <> pg_catalog.jsonb_array_length(p_snapshot -> table_name) then
      raise exception 'Order data changed. Refresh the matching preview.';
    end if;
    if (select count(distinct e->>'id') from pg_catalog.jsonb_array_elements(p_snapshot -> table_name) e) <> actual_count then
      raise exception 'A complete matching snapshot with unique IDs is required.';
    end if;
    required_keys := case table_name
      when 'orders' then array['id','source','kind','gmail_message_id','merchant_name','order_ref','total_amount','card_paid_amount','voucher_paid_amount','voucher_brand_key','payment_evidence','order_at','items','txn_id','review_status','match_confidence','duplicate_of','voucher_draws']
      when 'vouchers' then array['id','gmail_message_id','brand_key','face_value','purchased_at','txn_id','match_confidence']
      else array['id','amount_inr','txn_at','merchant','txn_type'] end;
    if exists(select 1 from pg_catalog.jsonb_array_elements(p_snapshot -> table_name) e where not (e ?& required_keys)) then
      raise exception 'A complete matching snapshot with all evidence fields is required.';
    end if;
    execute pg_catalog.format(
      'select exists(select 1 from pg_catalog.jsonb_array_elements($2) e left join public.%I t on t.id = (e->>''id'')::uuid and t.user_id = $1 where t.id is null or exists(select 1 from pg_catalog.jsonb_each(e) f where pg_catalog.to_jsonb(t)->f.key is distinct from f.value))', table_name)
      into differs using p_user_id, p_snapshot -> table_name;
    if differs then raise exception 'Order data changed. Refresh the matching preview.'; end if;
  end loop;
  if p_dry_run then return pg_catalog.jsonb_build_object('preview', true); end if;

  for write_change in select value from pg_catalog.jsonb_array_elements(p_voucher_changes) loop
    p := write_change->'patch'; changed_id := (write_change->>'id')::uuid;
    update public.vouchers set txn_id = case when p ? 'txn_id' then (p->>'txn_id')::uuid else txn_id end,
      match_confidence = case when p ? 'match_confidence' then p->>'match_confidence' else match_confidence end, matched_at = pg_catalog.now()
      where id = changed_id and user_id = p_user_id;
    if not found then raise exception 'Voucher changed while matching.'; end if;
  end loop;
  for write_change in select value from pg_catalog.jsonb_array_elements(p_order_changes) loop
    p := write_change->'patch'; changed_id := (write_change->>'id')::uuid;
    if exists(select 1 from public.orders o where o.id=changed_id and o.user_id=p_user_id and o.review_status='rejected'
      and ((p ? 'review_status' and p->>'review_status' is distinct from 'rejected') or p->>'txn_id' is not null)) then
      raise exception 'A rejected order cannot be matched automatically.';
    end if;
    if exists(select 1 from public.orders o where o.id=changed_id and o.user_id=p_user_id and o.payment_evidence='manual'
      and ((p ? 'card_paid_amount' and (p->>'card_paid_amount')::numeric is distinct from o.card_paid_amount)
        or (p ? 'voucher_paid_amount' and (p->>'voucher_paid_amount')::numeric is distinct from o.voucher_paid_amount)
        or (p ? 'voucher_brand_key' and p->>'voucher_brand_key' is distinct from o.voucher_brand_key)
        or (p ? 'payment_evidence' and p->>'payment_evidence' is distinct from o.payment_evidence))) then
      raise exception 'Manual payment evidence cannot be replaced automatically.';
    end if;
    update public.orders set
      txn_id = case when p ? 'txn_id' then (p->>'txn_id')::uuid else txn_id end,
      match_confidence = case when p ? 'match_confidence' then p->>'match_confidence' else match_confidence end,
      review_status = case when p ? 'review_status' then p->>'review_status' else review_status end,
      duplicate_of = case when p ? 'duplicate_of' then (p->>'duplicate_of')::uuid else duplicate_of end,
      card_paid_amount = case when p ? 'card_paid_amount' then (p->>'card_paid_amount')::numeric else card_paid_amount end,
      voucher_paid_amount = case when p ? 'voucher_paid_amount' then (p->>'voucher_paid_amount')::numeric else voucher_paid_amount end,
      voucher_brand_key = case when p ? 'voucher_brand_key' then p->>'voucher_brand_key' else voucher_brand_key end,
      payment_evidence = case when p ? 'payment_evidence' then p->>'payment_evidence' else payment_evidence end,
      voucher_draws = case when p ? 'voucher_draws' then p->'voucher_draws' else voucher_draws end,
      matched_at = case when p ? 'txn_id' then case when p->>'txn_id' is null then null else pg_catalog.now() end else matched_at end
      where id = changed_id and user_id = p_user_id;
    if not found then raise exception 'Order changed while matching.'; end if;
  end loop;
  -- References must belong to this account, including JSON voucher allocations.
  -- Check the resulting rows: a patch cannot evade validation by omitting txn_id.
  if exists(select 1 from public.orders o join pg_catalog.jsonb_array_elements(p_order_changes) w on o.id=(w->>'id')::uuid
    where o.user_id=p_user_id and o.duplicate_of is not null and
      (o.duplicate_of=o.id or not exists(select 1 from public.orders d where d.id=o.duplicate_of and d.user_id=p_user_id))) then
    raise exception 'Duplicate reference belongs to a different account or is invalid.';
  end if;
  if exists(select 1 from public.orders o join pg_catalog.jsonb_array_elements(p_order_changes) w on o.id=(w->>'id')::uuid
    where o.user_id=p_user_id and o.txn_id is not null and (w->'patch' ?| array['txn_id','card_paid_amount']) and not exists(
      select 1 from public.transactions t where t.id=o.txn_id and t.user_id=p_user_id
      and t.txn_type=case when o.kind='refund' then 'credit' else 'debit' end
      and t.amount_inr>0 and t.amount_inr<'Infinity'::numeric
      and (case when o.kind='refund' then o.total_amount else coalesce(o.card_paid_amount,o.total_amount) end)>0
      and abs(t.amount_inr-(case when o.kind='refund' then o.total_amount else coalesce(o.card_paid_amount,o.total_amount) end))<=0.75
      and abs(extract(epoch from t.txn_at-o.order_at))<=432000)) then
    raise exception 'Order charge ownership, amount, date or payment type is incompatible.';
  end if;
  if exists(select 1 from public.vouchers v join pg_catalog.jsonb_array_elements(p_voucher_changes) w on v.id=(w->>'id')::uuid
    where v.user_id=p_user_id and v.txn_id is not null and not exists(select 1 from public.transactions t
      where t.id=v.txn_id and t.user_id=p_user_id and t.txn_type='debit' and t.amount_inr>0 and t.amount_inr<'Infinity'::numeric)) then
    raise exception 'Voucher funding charge ownership or payment type is incompatible.';
  end if;
  if exists(select 1 from public.orders o join pg_catalog.jsonb_array_elements(p_order_changes) w on o.id=(w->>'id')::uuid
    where o.user_id=p_user_id and w->'patch' ? 'voucher_draws' and pg_catalog.jsonb_typeof(o.voucher_draws) is distinct from 'array') then
    raise exception 'Voucher draws must be an array.';
  end if;
  if exists(select 1 from public.orders o join pg_catalog.jsonb_array_elements(p_order_changes) w on o.id=(w->>'id')::uuid
    cross join lateral pg_catalog.jsonb_array_elements(coalesce(o.voucher_draws,'[]'::jsonb)) d
    where o.user_id=p_user_id and (not (d ?& array['voucherId','amount'])
      or pg_catalog.jsonb_typeof(d->'amount') is distinct from 'number'
      or not ((d->>'amount')::numeric>0 and (d->>'amount')::numeric<'Infinity'::numeric and (d->>'amount')::numeric=round((d->>'amount')::numeric,2))
      or not exists(select 1 from public.vouchers v where v.user_id=p_user_id and v.id=(d->>'voucherId')::uuid
        and (d->>'cardTxnId')::uuid is not distinct from v.txn_id))) then
    raise exception 'Voucher draw ownership, funding or amount is invalid.';
  end if;
  if exists(select 1 from public.orders o join pg_catalog.jsonb_array_elements(p_order_changes) w on o.id=(w->>'id')::uuid
    where o.user_id=p_user_id and (select coalesce(sum((d->>'amount')::numeric),0) from pg_catalog.jsonb_array_elements(coalesce(o.voucher_draws,'[]'::jsonb)) d)
      > coalesce(o.voucher_paid_amount,o.total_amount,0)) then
    raise exception 'Voucher draws exceed the order payment.';
  end if;
  if exists(select 1 from public.vouchers v join (
      select (d->>'voucherId')::uuid id,sum((d->>'amount')::numeric) drawn
      from public.orders o cross join lateral pg_catalog.jsonb_array_elements(coalesce(o.voucher_draws,'[]'::jsonb)) d
      where o.user_id=p_user_id and o.duplicate_of is null group by (d->>'voucherId')::uuid
    ) usage on usage.id=v.id where v.user_id=p_user_id and usage.drawn>v.face_value) then
    raise exception 'Voucher balance would be overdrawn.';
  end if;
  -- Existing legacy claims aren't silently rewritten. Every newly assigned
  -- charge must be exclusive, and can never also be voucher-purchase funding.
  for write_change in select value from pg_catalog.jsonb_array_elements(p_order_changes) where value->'patch'->>'txn_id' is not null loop
    if exists(select 1 from public.orders where user_id = p_user_id and txn_id = (write_change->'patch'->>'txn_id')::uuid and id <> (write_change->>'id')::uuid and duplicate_of is null)
      or exists(select 1 from public.vouchers where user_id = p_user_id and txn_id = (write_change->'patch'->>'txn_id')::uuid) then
      raise exception 'A charge already belongs to another order or voucher purchase.';
    end if;
  end loop;
  for write_change in select value from pg_catalog.jsonb_array_elements(p_voucher_changes) where value->'patch'->>'txn_id' is not null loop
    if exists(select 1 from public.orders where user_id = p_user_id and txn_id = (write_change->'patch'->>'txn_id')::uuid) then
      raise exception 'A voucher funding charge already belongs to an order.';
    end if;
    if exists(select 1 from public.vouchers v join public.vouchers other on other.txn_id=v.txn_id and other.gmail_message_id<>v.gmail_message_id
      where v.id=(write_change->>'id')::uuid and v.user_id=p_user_id and other.user_id=p_user_id) then
      raise exception 'Separate voucher purchases cannot share a funding charge.';
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('orders_written', pg_catalog.jsonb_array_length(p_order_changes), 'vouchers_written', pg_catalog.jsonb_array_length(p_voucher_changes));
end;
$$;
revoke all on function public.apply_order_workflow(uuid,jsonb,jsonb,jsonb,boolean) from public, anon;
grant execute on function public.apply_order_workflow(uuid,jsonb,jsonb,jsonb,boolean) to authenticated, service_role;
