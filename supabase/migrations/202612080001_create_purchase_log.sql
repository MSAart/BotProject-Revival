create table if not exists public.purchase_transactions (
  id uuid primary key default gen_random_uuid(),
  whatsapp_message_id text not null unique,
  sender_phone text not null,
  buyer_name text not null,
  transaction_number integer not null check (transaction_number > 0),
  raw_message text not null,
  created_at timestamptz not null default now()
);

create index if not exists purchase_transactions_sender_created_idx
  on public.purchase_transactions (sender_phone, created_at desc);

create table if not exists public.purchase_items (
  id bigint generated always as identity primary key,
  transaction_id uuid not null references public.purchase_transactions(id) on delete cascade,
  item_number integer not null check (item_number > 0),
  name text not null,
  mutation text not null,
  trait text not null,
  income_per_second numeric(30, 6) not null check (income_per_second >= 0),
  purchase_price bigint not null check (purchase_price >= 0),
  unique (transaction_id, item_number)
);

alter table public.purchase_transactions enable row level security;
alter table public.purchase_items enable row level security;

create or replace function public.record_purchase_transaction(
  p_whatsapp_message_id text,
  p_sender_phone text,
  p_buyer_name text,
  p_transaction_number integer,
  p_raw_message text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transaction_id uuid;
begin
  insert into public.purchase_transactions (
    whatsapp_message_id,
    sender_phone,
    buyer_name,
    transaction_number,
    raw_message
  ) values (
    p_whatsapp_message_id,
    p_sender_phone,
    p_buyer_name,
    p_transaction_number,
    p_raw_message
  )
  on conflict (whatsapp_message_id) do nothing
  returning id into v_transaction_id;

  if v_transaction_id is null then
    select id into v_transaction_id
    from public.purchase_transactions
    where whatsapp_message_id = p_whatsapp_message_id;

    return jsonb_build_object('id', v_transaction_id, 'duplicate', true);
  end if;

  insert into public.purchase_items (
    transaction_id,
    item_number,
    name,
    mutation,
    trait,
    income_per_second,
    purchase_price
  )
  select
    v_transaction_id,
    item.ordinality::integer,
    item.value->>'name',
    item.value->>'mutation',
    item.value->>'trait',
    (item.value->>'income_per_second')::numeric,
    (item.value->>'purchase_price')::bigint
  from jsonb_array_elements(p_items) with ordinality as item(value, ordinality);

  return jsonb_build_object('id', v_transaction_id, 'duplicate', false);
end;
$$;

revoke all on function public.record_purchase_transaction(text, text, text, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_purchase_transaction(text, text, text, integer, text, jsonb) to service_role;