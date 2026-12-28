-- 030: whose airline or hotel account it is, and where its expiry date came from.
--
--   owner              null = the user's own account. A name = a family
--                      member's, so their points are only combined where the
--                      programme allows it.
--   expiry_as_of       the day the saved expiry date was known to be right:
--                      typed that day, or stated in an email of that day.
--   expiry_worked_out  true when cardIQ worked the date out from the
--                      programme's rule and a change it saw in the emails.
--
-- Only adds columns. Existing rows stay the user's own.

alter table loyalty_accounts add column if not exists owner text;
alter table loyalty_accounts add column if not exists expiry_as_of date;
alter table loyalty_accounts add column if not exists expiry_worked_out boolean not null default false;

alter table loyalty_accounts drop constraint if exists loyalty_accounts_owner_check;
alter table loyalty_accounts add constraint loyalty_accounts_owner_check
  check (owner is null or (length(btrim(owner)) between 1 and 40));

-- A date typed by hand was right on the day it was typed.
update loyalty_accounts
   set expiry_as_of = (updated_at at time zone 'Asia/Kolkata')::date
 where points_expire_on is not null and expiry_as_of is null;
