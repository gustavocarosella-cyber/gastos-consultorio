-- v3: cotización del dólar oficial automática
--  cotizacion_auto = true  → la app la toma sola (dólar oficial BNA, venta): la del día mientras
--                            el mes está en curso, y la del último día hábil cuando el mes terminó.
--  cotizacion_auto = false → cargada a mano (no se toca).
--  cotizacion_cerrada = true → ya se congeló con la del último día hábil del mes.
alter table public.meses add column if not exists cotizacion_auto boolean not null default true;
alter table public.meses add column if not exists cotizacion_fecha date;
alter table public.meses add column if not exists cotizacion_cerrada boolean not null default false;
-- Los meses importados de la planilla conservan su cotización tal cual
update public.meses set cotizacion_auto = false where periodo < '2026-12-01';
