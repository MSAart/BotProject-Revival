insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('purchase-evidence', 'purchase-evidence', false, 5242880, array['image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.purchase_transaction_evidence (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.purchase_transactions(id) on delete cascade,
  whatsapp_message_id text not null unique,
  storage_path text not null unique,
  original_mime_type text not null check (original_mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  compressed_size_bytes integer not null check (compressed_size_bytes > 0),
  created_at timestamptz not null default now()
);

create index if not exists purchase_transaction_evidence_transaction_idx
  on public.purchase_transaction_evidence (transaction_id, created_at desc);

alter table public.purchase_transaction_evidence enable row level security;