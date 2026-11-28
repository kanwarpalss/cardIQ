-- Apply a reviewed association plan in ONE transaction. A concurrent receipt,
-- payment edit, rejection or sync invalidates the snapshot rather than allowing
-- partial matches or overwriting a human decision. No schema/data replacement.
create or replace function public.apply_order_workflow(
  p_user_id uuid, p_snapshot jsonb, p_order_changes jsonb,
  p_voucher_changes jsonb, p_dry_run boolean default false
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  table_name text;
  actual_count bigint;
  differs boolean;
  w jsonb;
  p jsonb;
  changed_id uuid;
begin
  if auth.role() is distinct from 'service_role' and (auth.uid() is null or auth.uid() <> p_user_id) then
    raise exception 'This matching plan belongs to a different account.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cardiq-order-workflow:' || p_user_id::text, 0));
  foreach table_name in array array['orders', 'vouchers', 'transactions'] loop
    if pg_catalog.jsonb_typeof(p_snapshot -> table_name) is distinct from 'array' then
      raise exception 'A complete matching snapshot is required.';
    end if;
    -- Deterministic row locks also serialize ordinary Review/payment updates.
    execute pg_catalog.format('select id from public.%I where user_id = $1 order by id for update', table_name) using p_user_id;
    execute pg_catalog.format('select count(*) from public.%I where user_id = $1', table_name) into actual_count using p_user_id;
    if actual_count <> pg_catalog.jsonb_array_length(p_snapshot -> table_name) then
      raise exception 'Order data changed. Refresh the matching preview.';
    end if;
    if (select count(distinct e->>'id') from pg_catalog.jsonb_array_elements(p_snapshot -> table_name) e) <> actual_count then
      raise exception 'A complete matching snapshot with unique IDs is required.';
    end if;
    execute pg_catalog.format(
      'select exists(select 1 from pg_catalog.jsonb_array_elements($2) e left join public.%I t on t.id = (e->>''id'')::uuid and t.user_id = $1 where t.id is null or not (pg_catalog.to_jsonb(t) @> e))', table_name)
      into differs using p_user_id, p_snapshot -> table_name;
    if differs then raise exception 'Order data changed. Refresh the matching preview.'; end if;
  end loop;
  if p_dry_run then return pg_catalog.jsonb_build_object('preview', true); end if;

  for w in select value from pg_catalog.jsonb_array_elements(p_voucher_changes) loop
    p := w->'patch'; changed_id := (w->>'id')::uuid;
    update public.vouchers set txn_id = case when p ? 'txn_id' then (p->>'txn_id')::uuid else txn_id end,
      match_confidence = case when p ? 'match_confidence' then p->>'match_confidence' else match_confidence end, matched_at = pg_catalog.now()
      where id = changed_id and user_id = p_user_id;
    if not found then raise exception 'Voucher changed while matching.'; end if;
  end loop;
  for w in select value from pg_catalog.jsonb_array_elements(p_order_changes) loop
    p := w->'patch'; changed_id := (w->>'id')::uuid;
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
  -- Existing legacy claims aren't silently rewritten. Every newly assigned
  -- charge must be exclusive, and can never also be voucher-purchase funding.
  for w in select value from pg_catalog.jsonb_array_elements(p_order_changes) where value->'patch'->>'txn_id' is not null loop
    if exists(select 1 from public.orders where user_id = p_user_id and txn_id = (w->'patch'->>'txn_id')::uuid and id <> (w->>'id')::uuid and duplicate_of is null)
      or exists(select 1 from public.vouchers where user_id = p_user_id and txn_id = (w->'patch'->>'txn_id')::uuid) then
      raise exception 'A charge already belongs to another order or voucher purchase.';
    end if;
  end loop;
  for w in select value from pg_catalog.jsonb_array_elements(p_voucher_changes) where value->'patch'->>'txn_id' is not null loop
    if exists(select 1 from public.orders where user_id = p_user_id and txn_id = (w->'patch'->>'txn_id')::uuid) then
      raise exception 'A voucher funding charge already belongs to an order.';
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('orders_written', pg_catalog.jsonb_array_length(p_order_changes), 'vouchers_written', pg_catalog.jsonb_array_length(p_voucher_changes));
end;
$$;
revoke all on function public.apply_order_workflow(uuid,jsonb,jsonb,jsonb,boolean) from public, anon;
grant execute on function public.apply_order_workflow(uuid,jsonb,jsonb,jsonb,boolean) to authenticated, service_role;
