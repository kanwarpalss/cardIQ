begin;

-- Wallet choices are separate from orders.voucher_draws and import evidence.
alter table public.vouchers
  add column wallet_starred boolean not null default false,
  add column wallet_status text check (wallet_status in ('used', 'unused')),
  add column wallet_notes text check (char_length(wallet_notes) <= 500);

-- Existing owner policies cover the new fields. Saved vouchers and granted
-- certificates use the existing perk_vouchers identity and editable status.
alter table public.perk_vouchers
  add column wallet_starred boolean not null default false,
  add column wallet_reviewed boolean not null default false;

commit;
