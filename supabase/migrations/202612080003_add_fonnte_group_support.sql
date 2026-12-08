alter table public.purchase_transactions
  add column if not exists group_id text;

create index if not exists purchase_transactions_group_sender_created_idx
  on public.purchase_transactions (group_id, sender_phone, created_at desc);

drop function if exists public.record_purchase_transaction(text, text, text, integer, text, jsonb);

create function public.record_purchase_transaction(
  p_whatsapp_message_id text,
  p_sender_phone text,
  p_buyer_name text,
  p_transaction_number integer,
  p_raw_message text,
  p_items jsonb,
  p_group_id text default null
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
    raw_message,
    group_id
  ) values (
    p_whatsapp_message_id,
    p_sender_phone,
    p_buyer_name,
    p_transaction_number,
    p_raw_message,
    p_group_id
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

revoke all on function public.record_purchase_transaction(text, text, text, integer, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_purchase_transaction(text, text, text, integer, text, jsonb, text) to service_role;