-- =====================================================================
--  Gastos del consultorio — esquema de base de datos (v1)
--  Se puede volver a ejecutar sin romper nada.
-- =====================================================================

-- 1) SOCIOS: los dos usuarios que pueden entrar (Gustavo y Gabriel).
--    Se llena solo: los dos primeros usuarios que se crean en Authentication
--    quedan como socios. Un tercer usuario puede existir pero no ve nada.
create table if not exists public.socios (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  nombre   text unique check (nombre in ('gustavo','gabriel')),
  creado_en timestamptz not null default now()
);

create or replace function public.alta_socio()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.socios) < 2 then
    insert into public.socios (user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke execute on function public.alta_socio() from public, anon, authenticated;

drop trigger if exists alta_socio on auth.users;
create trigger alta_socio after insert on auth.users
  for each row execute function public.alta_socio();

create or replace function public.es_socio()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.socios where user_id = auth.uid())
$$;
revoke execute on function public.es_socio() from public, anon;
grant execute on function public.es_socio() to authenticated;

-- 2) MESES: datos del mes (cotización del dólar, saldado)
create table if not exists public.meses (
  periodo         date primary key check (extract(day from periodo) = 1),
  cotizacion_usd  numeric(14,2),
  saldado         boolean not null default false,
  saldado_en      date,
  notas           text,
  actualizado_en  timestamptz not null default now()
);

-- 3) GASTOS: una fila por gasto, con quién lo pagó
create table if not exists public.gastos (
  id            uuid primary key default gen_random_uuid(),
  periodo       date not null check (extract(day from periodo) = 1),
  detalle       text not null,
  grupo         text,
  pagado_por    text not null check (pagado_por in ('gustavo','gabriel')),
  monto         numeric(14,2) not null default 0,     -- en pesos
  monto_usd     numeric(14,2),                        -- si es en dólares: monto = monto_usd x cotización del mes
  cuota_nro     smallint check (cuota_nro > 0),
  cuotas_total  smallint check (cuotas_total > 0),
  fijo          boolean not null default false,       -- se repite todos los meses
  orden         integer not null default 0,
  creado_por    uuid default auth.uid() references auth.users(id) on delete set null,
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index if not exists gastos_periodo_idx on public.gastos (periodo, orden);

-- 4) SEGURIDAD: solo los socios ven y modifican (RLS)
alter table public.socios enable row level security;
alter table public.meses  enable row level security;
alter table public.gastos enable row level security;

drop policy if exists ver_socios on public.socios;
create policy ver_socios on public.socios for select to authenticated using (public.es_socio());
drop policy if exists elegir_nombre on public.socios;
create policy elegir_nombre on public.socios for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists socios_todo on public.meses;
create policy socios_todo on public.meses for all to authenticated
  using (public.es_socio()) with check (public.es_socio());
drop policy if exists socios_todo on public.gastos;
create policy socios_todo on public.gastos for all to authenticated
  using (public.es_socio()) with check (public.es_socio());

revoke all on public.socios, public.meses, public.gastos from anon;
grant select on public.socios to authenticated;
grant update (nombre) on public.socios to authenticated;
grant select, insert, update, delete on public.meses, public.gastos to authenticated;

-- 5) ARMAR UN MES: copia del mes anterior con datos los gastos fijos y las cuotas
--    que siguen (la cuota avanza sola). Si el mes ya tiene gastos, no hace nada.
create or replace function public.generar_mes(p_periodo date)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  v_periodo date := date_trunc('month', p_periodo)::date;
  v_ant     date;
  v_cot     numeric;
  v_n       integer;
begin
  if not public.es_socio() then raise exception 'sin permiso'; end if;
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
revoke execute on function public.generar_mes(date) from public, anon;
grant execute on function public.generar_mes(date) to authenticated;
