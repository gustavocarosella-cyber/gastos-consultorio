-- =====================================================================
--  v2: Gustavo carga y Gabriel solo ve; comprobantes (archivos y enlaces)
-- =====================================================================

-- 1) Quién puede modificar: columna "editor" (se fija a mano, no la cambia la app)
alter table public.socios add column if not exists editor boolean not null default false;
drop policy if exists elegir_nombre on public.socios;
revoke update on public.socios from authenticated;

create or replace function public.es_editor()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.socios where user_id = auth.uid() and editor)
$$;
revoke execute on function public.es_editor() from public, anon;
grant execute on function public.es_editor() to authenticated;

-- 2) Ver: los dos socios. Cargar, cambiar y borrar: solo el editor.
drop policy if exists socios_todo on public.meses;
drop policy if exists socios_todo on public.gastos;
drop policy if exists socios_ven on public.meses;
drop policy if exists editor_modifica on public.meses;
drop policy if exists socios_ven on public.gastos;
drop policy if exists editor_modifica on public.gastos;
create policy socios_ven on public.meses for select to authenticated using (public.es_socio());
create policy editor_modifica on public.meses for all to authenticated
  using (public.es_editor()) with check (public.es_editor());
create policy socios_ven on public.gastos for select to authenticated using (public.es_socio());
create policy editor_modifica on public.gastos for all to authenticated
  using (public.es_editor()) with check (public.es_editor());

create or replace function public.generar_mes(p_periodo date)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_ant     date;
  v_cot     numeric;
  v_n       integer;
begin
  if not public.es_editor() then raise exception 'sin permiso'; end if;
  if exists (select 1 from public.gastos where periodo = v_periodo) then return 0; end if;
  select max(periodo) into v_ant from public.gastos where periodo < v_periodo;
  if v_ant is null then return 0; end if;
  insert into public.meses (periodo, cotizacion_usd)
    select v_periodo, cotizacion_usd from public.meses where periodo = v_ant
    on conflict (periodo) do nothing;
  select cotizacion_usd into v_cot from public.meses where periodo = v_periodo;
  insert into public.gastos (periodo, detalle, grupo, pagado_por, monto, monto_usd,
                             cuota_nro, cuotas_total, fijo, orden)
  select v_periodo, g.detalle, g.grupo, g.pagado_por,
         case when g.monto_usd is not null and v_cot is not null then round(g.monto_usd * v_cot, 2) else g.monto end,
         g.monto_usd,
         case when g.cuotas_total is not null then g.cuota_nro + 1 end,
         g.cuotas_total, g.fijo, g.orden
    from public.gastos g
   where g.periodo = v_ant
     and (g.fijo or (g.cuotas_total is not null and g.cuota_nro < g.cuotas_total));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- 3) Comprobantes: de un gasto (gasto_id) o del saldado de un mes (periodo).
--    Cada uno es un archivo guardado (ruta) o un enlace (url).
create table if not exists public.adjuntos (
  id         uuid primary key default gen_random_uuid(),
  gasto_id   uuid references public.gastos(id) on delete cascade,
  periodo    date references public.meses(periodo) on delete cascade,
  nombre     text not null,
  ruta       text unique,
  url        text check (url is null or url ~* '^https?://'),
  mime       text not null,
  tamano     bigint not null default 0,
  creado_por uuid default auth.uid() references auth.users(id) on delete set null,
  creado_en  timestamptz not null default now(),
  check (num_nonnulls(gasto_id, periodo) = 1),
  check (ruta is not null or url is not null)
);
create index if not exists adjuntos_gasto_idx on public.adjuntos (gasto_id);
create index if not exists adjuntos_periodo_idx on public.adjuntos (periodo);
alter table public.adjuntos enable row level security;
drop policy if exists socios_ven on public.adjuntos;
drop policy if exists editor_modifica on public.adjuntos;
create policy socios_ven on public.adjuntos for select to authenticated using (public.es_socio());
create policy editor_modifica on public.adjuntos for all to authenticated
  using (public.es_editor()) with check (public.es_editor());
revoke all on public.adjuntos from anon;
grant select, insert, update, delete on public.adjuntos to authenticated;

-- Archivos: bucket privado (PDF, JPG, PNG; hasta 10 MB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 10485760, array['application/pdf','image/jpeg','image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "comprobantes_ver" on storage.objects;
drop policy if exists "comprobantes_subir" on storage.objects;
drop policy if exists "comprobantes_borrar" on storage.objects;
create policy "comprobantes_ver" on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and public.es_socio());
create policy "comprobantes_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'comprobantes' and public.es_editor());
create policy "comprobantes_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'comprobantes' and public.es_editor());
