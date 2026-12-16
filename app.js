// Gastos del consultorio — PWA v1
const VERSION = '10'; // subir junto con ?v= de index.html y CACHE de sw.js
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { excelMes, excelTodo } from './exportar.js';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// ---------------------------------------------------------------- utilidades
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const NOMBRE = { gustavo: 'Gustavo', gabriel: 'Gabriel' };
const pesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numero = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmt = (n) => pesos.format(n || 0);
const fmtUSD = (n) => `US$ ${numero.format(n)}`;

const primerDia = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const sumarMeses = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const deISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const nombreMes = (d) => `${MESES[d.getMonth()]} ${d.getFullYear()}`;
const fechaCorta = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(2, 4)}` : '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const redondear = (n) => Math.round(n * 100) / 100;

// Acepta "485.320,50", "485320,5", "485320.50", "$ 485.320"
function parseMonto(txt) {
  let s = String(txt ?? '').replace(/[^\d.,-]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  else if (/\.\d{3}$/.test(s)) s = s.replace('.', '');
  const n = Number(s);
  return Number.isFinite(n) ? redondear(n) : null;
}
const montoTexto = (n) => (n == null ? '' : Number.isInteger(n) ? numero.format(n) : pesos.format(n).replace(/^\$\s?/, ''));

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2800);
}
function fallo(error, que = 'guardar') {
  console.error(error);
  toast(`No se pudo ${que}: ${error.message || error}`);
}
function abrirDialogo(dlg) {
  return new Promise((resolve) => {
    dlg.returnValue = 'cancelar';
    dlg.addEventListener('close', () => resolve(dlg.returnValue || 'cancelar'), { once: true });
    dlg.showModal();
  });
}

// Saldo de un mes: quién le paga a quién para quedar mitad y mitad
function calcularSaldo(gastos) {
  const t = { gustavo: 0, gabriel: 0 };
  for (const g of gastos) t[g.pagado_por] += Number(g.monto) || 0;
  const total = t.gustavo + t.gabriel;
  const dif = redondear((t.gustavo - t.gabriel) / 2);
  let paga = null, cobra = null;
  if (dif > 0.004) { paga = 'gabriel'; cobra = 'gustavo'; }
  else if (dif < -0.004) { paga = 'gustavo'; cobra = 'gabriel'; }
  return { ...t, total: redondear(total), mitad: redondear(total / 2), monto: Math.abs(dif), paga, cobra };
}

// Trae todas las filas (Supabase devuelve de a 1000)
async function traerTodo(armar) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await armar().range(desde, desde + 999);
    if (error) throw error;
    filas.push(...data);
    if (data.length < 1000) return filas;
  }
}

// ---------------------------------------------------------------- estado
const estado = {
  periodo: primerDia(new Date()),
  tab: 'mes',
  gastos: [],
  mes: null,         // fila de "meses"
  socios: [],
  yo: null,          // { user_id, nombre, editor }
  editor: false,     // puede cargar y modificar (Gustavo); el otro solo ve
  adjuntos: [],      // comprobantes del mes (de los gastos y del saldado)
  filtro: localStorage.getItem('filtro') || 'todos',
  orden: localStorage.getItem('orden') || 'carga',
  todos: null,       // cache de todos los gastos (historial y buscar)
};

// ---------------------------------------------------------------- sesión
function mostrar(vista) {
  for (const v of ['login', 'sin-permiso', 'app']) $(`#vista-${v}`).hidden = v !== vista;
}

$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $('#login-error').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
  if (error) $('#login-error').textContent = 'Email o contraseña incorrectos.';
});

async function salir() { await sb.auth.signOut(); location.reload(); }
$('#btn-salir-2').addEventListener('click', salir);

let iniciado = false;
let adjSaldoAbierto = false; // v10: zona de comprobantes del saldado plegada por defecto
sb.auth.onAuthStateChange((_ev, sesion) => {
  if (!sesion) { iniciado = false; mostrar('login'); return; }
  if (!iniciado) { iniciado = true; setTimeout(entrar, 0); }
});

async function entrar() {
  const { data: { user } } = await sb.auth.getUser();
  const { data, error } = await sb.from('socios').select('user_id, nombre, editor');
  if (error) return fallo(error, 'entrar');
  estado.socios = data;
  estado.yo = data.find((s) => s.user_id === user.id) || null;
  if (!estado.yo || !estado.yo.nombre) { mostrar('sin-permiso'); return; }
  arrancarApp();
}

function arrancarApp() {
  mostrar('app');
  estado.editor = !!estado.yo.editor;
  document.body.classList.toggle('solo-lectura', !estado.editor);
  $('#cotizacion').readOnly = !estado.editor;
  $('#quien-actual').textContent = `${NOMBRE[estado.yo.nombre]}${estado.editor ? '' : ' · solo lectura'}`;
  $('#version').textContent = VERSION;
  marcarSeg($('#seg-filtro'), estado.filtro);
  $('#orden').value = estado.orden;
  mostrarTema();
  cargarMes();
}

// ---------------------------------------------------------------- mes
async function cargarMes() {
  const p = iso(estado.periodo);
  $('#titulo-mes').textContent = nombreMes(estado.periodo);
  adjSaldoAbierto = false;
  const [g, m] = await Promise.all([
    sb.from('gastos').select('*').eq('periodo', p).order('orden').order('creado_en'),
    sb.from('meses').select('*').eq('periodo', p).maybeSingle(),
  ]);
  if (g.error) return fallo(g.error, 'cargar el mes');
  const ids = g.data.map((x) => x.id);
  const [a1, a2] = await Promise.all([
    sb.from('adjuntos').select('*').eq('periodo', p).order('creado_en'),
    ids.length ? sb.from('adjuntos').select('*').in('gasto_id', ids).order('creado_en') : { data: [] },
  ]);
  if (iso(estado.periodo) !== p) return; // cambió de mes mientras cargaba
  estado.gastos = g.data;
  estado.mes = m.data || null;
  estado.adjuntos = [...(a1.data || []), ...(a2.data || [])];
  dibujarMes();
  ajustarCotizacion();
}
const adjDeGasto = (id) => estado.adjuntos.filter((a) => a.gasto_id === id);
const adjDelSaldo = () => estado.adjuntos.filter((a) => a.periodo === iso(estado.periodo));

function dibujarMes() {
  const s = calcularSaldo(estado.gastos);
  $('#r-gustavo').textContent = fmt(s.gustavo);
  $('#r-gabriel').textContent = fmt(s.gabriel);
  $('#r-total').textContent = fmt(s.total);
  $('#r-mitad').textContent = `Mitad: ${fmt(s.mitad)}`;

  const caja = $('#saldo');
  const saldado = estado.mes?.saldado;
  caja.classList.toggle('ok', !!saldado || (!s.paga && estado.gastos.length > 0));
  let txt;
  if (!estado.gastos.length) txt = 'Todavía no hay gastos cargados este mes.';
  else if (!s.paga) txt = '<b>Están a mano.</b> Cada uno pagó la mitad.';
  else if (saldado) txt = `<b>${NOMBRE[s.paga]}</b> le pagó a <b>${NOMBRE[s.cobra]}</b> <b>${fmt(s.monto)}</b>`;
  else txt = `<b>${NOMBRE[s.paga]}</b> le debe a <b>${NOMBRE[s.cobra]}</b> <b>${fmt(s.monto)}</b>`;
  if (saldado) txt += `<small>✔ Saldado${estado.mes.saldado_en ? ` el ${fechaCorta(estado.mes.saldado_en)}` : ''}</small>`;
  $('#saldo-texto').innerHTML = txt;
  const btn = $('#btn-saldado');
  btn.hidden = !estado.gastos.length || !estado.editor;
  btn.textContent = saldado ? 'Deshacer saldado' : 'Marcar saldado';
  const adjS = adjDelSaldo();
  const abierto = estado.editor && adjSaldoAbierto;
  $('#saldo-adj').classList.toggle('cerrado', !abierto);
  $('#saldo-adj').hidden = !estado.gastos.length || (!abierto && !adjS.length);
  const clip = $('#btn-adj-saldo');
  clip.hidden = !estado.gastos.length || !estado.editor;
  clip.classList.toggle('activo', abierto);
  clip.setAttribute('aria-expanded', String(abierto));
  $('#adj-saldo-n').textContent = adjS.length ? ` ${adjS.length}` : '';
  dibujarAdjuntos($('#saldo-adj-zona'), adjS, estado.editor);

  const cot = estado.mes?.cotizacion_usd;
  const inp = $('#cotizacion');
  if (document.activeElement !== inp) inp.value = cot != null ? montoTexto(Number(cot)) : '';
  dibujarInfoDolar();

  const lista = $('#lista');
  $('#filtros').hidden = !estado.gastos.length;
  if (!estado.gastos.length) {
    const ant = nombreMes(sumarMeses(estado.periodo, -1));
    lista.innerHTML = `<div class="vacio">
      <p>No hay gastos en ${esc(nombreMes(estado.periodo))}.</p>
      ${estado.editor ? `<button class="btn primario" id="btn-armar">Armar el mes con los fijos y las cuotas de ${esc(ant)}</button>
      <p class="ayuda">Copia los gastos que se repiten y las cuotas que siguen (la cuota avanza sola). Después corregís los montos que cambiaron.</p>` : ''}
    </div>`;
    $('#btn-armar')?.addEventListener('click', armarMes);
    return;
  }

  // Filtro por quién pagó
  let items = estado.gastos;
  if (estado.filtro !== 'todos') items = items.filter((g) => g.pagado_por === estado.filtro);
  const tot = items.reduce((a, g) => a + Number(g.monto), 0);
  $('#filtro-total').textContent = estado.filtro === 'todos' ? '' : `${items.length} gasto${items.length === 1 ? '' : 's'} · ${fmt(tot)}`;
  if (!items.length) { lista.innerHTML = `<p class="vacio">${NOMBRE[estado.filtro]} no pagó gastos este mes.</p>`; return; }

  // Orden
  const porPagador = (primero) => (a, b) => (a.pagado_por === b.pagado_por ? 0 : a.pagado_por === primero ? -1 : 1);
  const ORDENES = {
    gustavo: porPagador('gustavo'),
    gabriel: porPagador('gabriel'),
    monto: (a, b) => Number(b.monto) - Number(a.monto),
    alfa: (a, b) => a.detalle.localeCompare(b.detalle, 'es'),
  };
  if (estado.orden !== 'carga') {
    const lista2 = [...items].sort((a, b) => ORDENES[estado.orden](a, b) || a.orden - b.orden);
    let html = '', ultimo = null;
    for (const g of lista2) {
      if ((estado.orden === 'gustavo' || estado.orden === 'gabriel') && g.pagado_por !== ultimo) {
        ultimo = g.pagado_por;
        const sub = lista2.filter((x) => x.pagado_por === ultimo).reduce((a, x) => a + Number(x.monto), 0);
        html += `<div class="grupo"><span>Pagó ${NOMBRE[ultimo]}</span><span class="subtotal">${fmt(sub)}</span></div>`;
      }
      html += itemHTML(g);
    }
    lista.innerHTML = html;
    return;
  }

  // Como se cargó: sin grupo primero; después cada grupo en el orden en que aparece
  const grupos = new Map();
  for (const g of items) {
    const k = g.grupo || '';
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(g);
  }
  const claves = [...grupos.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : 0));
  let html = '';
  for (const k of claves) {
    const its = grupos.get(k);
    if (k) {
      const sub = its.reduce((a, g) => a + Number(g.monto), 0);
      html += `<div class="grupo${estado.editor ? ' editable' : ''}" data-grupo="${esc(k)}"${estado.editor ? ' title="Tocá para renombrar o quitar este grupo"' : ''}><span>${esc(k)}${estado.editor ? ' <span class="lapiz">✎</span>' : ''}</span><span class="subtotal">${fmt(sub)}</span></div>`;
    }
    html += its.map(itemHTML).join('');
  }
  lista.innerHTML = html;
}

function itemHTML(g) {
  const chips = [];
  if (g.cuotas_total) chips.push(`<span class="chip ambar">cuota ${g.cuota_nro} de ${g.cuotas_total}</span>`);
  if (g.fijo) chips.push('<span class="chip">todos los meses</span>');
  const nAdj = (estado.adjuntos || []).filter((a) => a.gasto_id === g.id).length;
  if (nAdj) chips.push(`<span class="chip verde" title="Comprobantes adjuntos">📎 ${nAdj}</span>`);
  const usd = g.monto_usd != null ? `<small title="Se suma solo el monto en pesos">${fmtUSD(Number(g.monto_usd))} × ${fmt(redondear(Number(g.monto) / Number(g.monto_usd)))}</small>` : '';
  return `<div class="item" data-id="${g.id}">
    <span class="quien ${g.pagado_por}">${NOMBRE[g.pagado_por]}</span>
    <div class="info"><div class="nombre">${esc(g.detalle)}</div>${chips.length ? `<div class="sub">${chips.join('')}</div>` : ''}</div>
    <div class="monto">${fmt(Number(g.monto))}${usd}</div>
  </div>`;
}

// Tamaño de letra del listado (celular): A− / A+, se recuerda en este equipo
const LETRAS = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5];
function aplicarLetra() {
  const z = Number(localStorage.getItem('letraLista')) || 1;
  for (const id of ['#lista', '#buscar-lista']) $(id).style.zoom = z === 1 ? '' : z;
  $('[data-letra="-1"]').disabled = z <= LETRAS[0];
  $('[data-letra="1"]').disabled = z >= LETRAS.at(-1);
}
for (const b of $$('[data-letra]')) {
  b.addEventListener('click', () => {
    const z = Number(localStorage.getItem('letraLista')) || 1;
    let i = LETRAS.indexOf(z); if (i < 0) i = 2;
    i = Math.max(0, Math.min(LETRAS.length - 1, i + Number(b.dataset.letra)));
    localStorage.setItem('letraLista', String(LETRAS[i]));
    aplicarLetra();
  });
}
aplicarLetra();

// Filtro y orden (se recuerdan en este equipo)
$('#seg-filtro').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  estado.filtro = b.dataset.v; localStorage.setItem('filtro', estado.filtro);
  marcarSeg($('#seg-filtro'), estado.filtro); dibujarMes();
});
$('#orden').addEventListener('change', (e) => { estado.orden = e.target.value; localStorage.setItem('orden', estado.orden); dibujarMes(); });

$('#lista').addEventListener('click', (e) => {
  const gr = e.target.closest('.grupo[data-grupo]');
  if (gr && estado.editor) { abrirGrupos(gr.dataset.grupo); return; }
  const it = e.target.closest('.item');
  if (it) editarGasto(estado.gastos.find((g) => g.id === it.dataset.id));
});

async function armarMes() {
  const b = $('#btn-armar'); b.disabled = true;
  const { data, error } = await sb.rpc('generar_mes', { p_periodo: iso(estado.periodo) });
  if (error) { b.disabled = false; return fallo(error, 'armar el mes'); }
  toast(data ? `Listo: se copiaron ${data} gastos.` : 'No había gastos para copiar del mes anterior.');
  estado.todos = null;
  cargarMes();
}

// Cotización del dólar del mes: recalcula los gastos en dólares
$('#cotizacion').addEventListener('change', async (e) => {
  if (!estado.editor) return;
  const cot = parseMonto(e.target.value);
  const p = iso(estado.periodo);
  const { error } = await sb.from('meses').upsert({ periodo: p, cotizacion_usd: cot, cotizacion_auto: false, cotizacion_cerrada: false, cotizacion_fecha: null, actualizado_en: new Date().toISOString() }, { onConflict: 'periodo' });
  if (error) return fallo(error);
  await recalcularUSD(cot);
  estado.todos = null;
  cargarMes();
});

async function recalcularUSD(cot) {
  if (cot != null) {
    const enUSD = estado.gastos.filter((g) => g.monto_usd != null);
    for (const g of enUSD) {
      const { error: err } = await sb.from('gastos').update({ monto: redondear(g.monto_usd * cot), actualizado_en: new Date().toISOString() }).eq('id', g.id);
      if (err) return fallo(err);
    }
    if (enUSD.length) toast(`Dólar a ${fmt(cot)}: se recalcularon ${enUSD.length} gastos en dólares.`);
  }
}

// ---------------------------------------------------------------- dólar oficial automático
// Dólar oficial (Banco Nación, venta). Mes en curso: el del día. Mes terminado: el del último
// día hábil del mes, y queda fijo. Un mes saldado o con el dólar cargado a mano no se toca.
const API_HOY = 'https://dolarapi.com/v1/dolares/oficial';
const API_HIST = 'https://api.argentinadatos.com/v1/cotizaciones/dolares/oficial';
let cacheHoy = null, cacheHist = null;
async function dolarHoy() {
  if (cacheHoy && Date.now() - cacheHoy.t < 10 * 60000) return cacheHoy.v;
  const r = await fetch(API_HOY, { cache: 'no-store' });
  if (!r.ok) throw new Error(`dólar de hoy: ${r.status}`);
  const d = await r.json();
  const v = { venta: Number(d.venta), fecha: String(d.fechaActualizacion || '').slice(0, 10) || iso(new Date()) };
  cacheHoy = { t: Date.now(), v };
  return v;
}
async function dolarAl(fechaISO) {
  if (!cacheHist) {
    const r = await fetch(API_HIST);
    if (!r.ok) throw new Error(`historial del dólar: ${r.status}`);
    cacheHist = (await r.json()).map((x) => ({ venta: Number(x.venta), fecha: String(x.fecha).slice(0, 10).replace(/\//g, '-') }))
      .filter((x) => x.venta > 0).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  }
  let res = null;
  for (const x of cacheHist) { if (x.fecha <= fechaISO) res = x; else break; }
  return res;
}
const ultimoDia = (p) => new Date(p.getFullYear(), p.getMonth() + 1, 0);

let ajustando = false;
async function ajustarCotizacion() {
  if (!estado.editor || ajustando) return;
  const m = estado.mes;
  if (m?.saldado || m?.cotizacion_auto === false || m?.cotizacion_cerrada) return;
  if (!estado.gastos.some((g) => g.monto_usd != null)) return;
  const p = estado.periodo, pISO = iso(p);
  const terminado = iso(new Date()) > iso(ultimoDia(p));
  ajustando = true;
  try {
    const v = terminado ? await dolarAl(iso(ultimoDia(p))) : await dolarHoy();
    if (!v || !v.venta || iso(estado.periodo) !== pISO) return;
    if (Number(m?.cotizacion_usd) === v.venta && !!m?.cotizacion_cerrada === terminado && m?.cotizacion_fecha === v.fecha) return;
    const { error } = await sb.from('meses').upsert({ periodo: pISO, cotizacion_usd: v.venta, cotizacion_fecha: v.fecha,
      cotizacion_auto: true, cotizacion_cerrada: terminado, actualizado_en: new Date().toISOString() }, { onConflict: 'periodo' });
    if (error) return fallo(error, 'guardar el dólar del mes');
    if (Number(m?.cotizacion_usd) !== v.venta) await recalcularUSD(v.venta);
    estado.todos = null;
    await cargarMes();
  } catch (e) {
    console.warn('dólar oficial', e);
    $('#cot-info').textContent = 'No se pudo consultar el dólar oficial; podés cargarlo a mano.';
  } finally { ajustando = false; }
}

function dibujarInfoDolar() {
  const m = estado.mes, el = $('#cot-info');
  if (!m || m.cotizacion_usd == null) { el.innerHTML = estado.editor ? 'Oficial BNA (venta): se toma solo cuando hay gastos en dólares.' : ''; return; }
  if (m.cotizacion_auto === false) {
    el.innerHTML = `Cargado a mano${estado.editor && !m.saldado ? ' · <button type="button" class="link" id="btn-usar-oficial">usar el oficial</button>' : ''}`;
  } else {
    el.textContent = `Oficial BNA (venta) del ${fechaCorta(m.cotizacion_fecha)}${m.cotizacion_cerrada ? ' · fijo para este mes' : ' · se actualiza hasta fin de mes'}`;
  }
}
$('#cot-info').addEventListener('click', async (e) => {
  if (!e.target.closest('#btn-usar-oficial') || !estado.editor) return;
  const { error } = await sb.from('meses').update({ cotizacion_auto: true, cotizacion_cerrada: false }).eq('periodo', iso(estado.periodo));
  if (error) return fallo(error);
  estado.mes.cotizacion_auto = true; estado.mes.cotizacion_cerrada = false; estado.mes.cotizacion_fecha = null;
  ajustarCotizacion();
});

// Saldado
$('#btn-saldado').addEventListener('click', async () => {
  if (!estado.editor) return;
  const p = iso(estado.periodo);
  let cambios;
  if (estado.mes?.saldado) {
    if (!confirm('¿Quitar la marca de saldado de este mes?')) return;
    cambios = { saldado: false, saldado_en: null };
  } else {
    const dlg = $('#dlg-saldado');
    const s = calcularSaldo(estado.gastos);
    $('#saldado-texto').textContent = s.paga ? `${NOMBRE[s.paga]} le pagó ${fmt(s.monto)} a ${NOMBRE[s.cobra]}.` : 'Están a mano.';
    dlg.querySelector('[name=fecha]').value = iso(new Date());
    if (await abrirDialogo(dlg) !== 'ok') return;
    cambios = { saldado: true, saldado_en: dlg.querySelector('[name=fecha]').value || iso(new Date()) };
  }
  const { error } = await sb.from('meses').upsert({ periodo: p, ...cambios, actualizado_en: new Date().toISOString() }, { onConflict: 'periodo' });
  if (error) return fallo(error);
  estado.todos = null;
  cargarMes();
});

// ---------------------------------------------------------------- diálogo de gasto
const dlg = $('#dlg-gasto');
const form = $('#form-gasto');
let pagador = 'gustavo', moneda = 'ars';

function marcarSeg(cont, v) { for (const b of $$('button', cont)) b.classList.toggle('activo', b.dataset.v === v); }
$('#seg-pagador').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { pagador = b.dataset.v; marcarSeg($('#seg-pagador'), pagador); } });
$('#seg-moneda').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { moneda = b.dataset.v; actualizarMoneda(); } });
form.monto_usd.addEventListener('input', recalcularARS);

function cotizacionMes() { const c = estado.mes?.cotizacion_usd; return c != null ? Number(c) : null; }
function actualizarMoneda() {
  marcarSeg($('#seg-moneda'), moneda);
  const usd = moneda === 'usd';
  $('#lbl-usd').hidden = !usd;
  $('#usd-ayuda').hidden = !usd;
  form.monto.readOnly = usd && cotizacionMes() != null;
  recalcularARS();
}
function recalcularARS() {
  if (moneda !== 'usd') return;
  const cot = cotizacionMes();
  const usd = parseMonto(form.monto_usd.value);
  if (cot == null) {
    $('#usd-ayuda').textContent = 'Este mes no tiene cargado el dólar. Cargalo arriba ("Dólar del mes") o escribí el monto en pesos.';
    return;
  }
  $('#usd-ayuda').textContent = `Se calcula con el dólar del mes: ${fmt(cot)}.`;
  form.monto.value = usd != null ? montoTexto(redondear(usd * cot)) : '';
}

function sugerencias() {
  const fuente = estado.todos || estado.gastos;
  const det = [...new Set(fuente.map((g) => g.detalle))].slice(-300);
  $('#sugerencias-detalle').innerHTML = det.map((d) => `<option value="${esc(d)}">`).join('');
  const gr = [...new Set(fuente.map((g) => g.grupo).filter(Boolean))];
  $('#sugerencias-grupo').innerHTML = gr.map((d) => `<option value="${esc(d)}">`).join('');
}

async function editarGasto(g) {
  const nuevo = !g;
  const ver = !estado.editor;  // Gabriel: solo ve
  $('#dlg-titulo').textContent = ver ? 'Gasto' : nuevo ? `Nuevo gasto — ${nombreMes(estado.periodo)}` : 'Editar gasto';
  $('#btn-borrar').hidden = nuevo || ver;
  $('#btn-guardar').hidden = ver;
  $('#btn-cancelar').textContent = ver ? 'Cerrar' : 'Cancelar';
  $('#campos-gasto').disabled = ver;
  form.reset();
  form.detalle.value = g?.detalle ?? '';
  form.grupo.value = g?.grupo ?? '';
  form.monto.value = g ? montoTexto(Number(g.monto)) : '';
  form.monto_usd.value = g?.monto_usd != null ? montoTexto(Number(g.monto_usd)) : '';
  form.cuota_nro.value = g?.cuota_nro ?? '';
  form.cuotas_total.value = g?.cuotas_total ?? '';
  form.fijo.checked = !!g?.fijo;
  pagador = g?.pagado_por ?? estado.yo.nombre;
  moneda = g?.monto_usd != null ? 'usd' : 'ars';
  marcarSeg($('#seg-pagador'), pagador);
  actualizarMoneda();
  const autor = g && estado.socios.find((s) => s.user_id === g.creado_por);
  $('#dlg-autor').textContent = autor?.nombre ? `Cargado por ${NOMBRE[autor.nombre]}.` : '';
  sugerencias();

  // Comprobantes del gasto (en uno nuevo quedan esperando hasta guardar)
  const zona = $('#gasto-adj-zona');
  estado.pendientes = [];
  zona.destino = nuevo ? { pendiente: true } : { gastoId: g.id };
  const adjG = nuevo ? [] : adjDeGasto(g.id);
  $('#gasto-adj').hidden = ver && !adjG.length;
  refrescarAdj(zona);

  // Al elegir un detalle conocido, completa con lo de la última vez
  form.detalle.onchange = () => {
    if (!nuevo) return;
    const prev = [...(estado.todos || estado.gastos)].reverse().find((x) => x.detalle === form.detalle.value);
    if (!prev) return;
    if (!form.grupo.value) form.grupo.value = prev.grupo ?? '';
    pagador = prev.pagado_por; marcarSeg($('#seg-pagador'), pagador);
    form.fijo.checked = !!prev.fijo;
    if (prev.monto_usd != null) { moneda = 'usd'; form.monto_usd.value = montoTexto(Number(prev.monto_usd)); }
    else if (!form.monto.value && prev.monto != null) form.monto.value = montoTexto(Number(prev.monto));
    actualizarMoneda();
  };

  for (;;) {
    const r = await abrirDialogo(dlg);
    if (r === 'cancelar' || ver) break;
    if (r === 'borrar') {
      const adj = adjDeGasto(g.id);
      if (!confirm(`¿Borrar "${g.detalle}"${adj.length ? ` y sus ${adj.length} comprobantes` : ''}?`)) continue;
      const rutas = adj.map((a) => a.ruta).filter(Boolean);
      if (rutas.length) await sb.storage.from(BUCKET).remove(rutas);
      const { error } = await sb.from('gastos').delete().eq('id', g.id);
      if (error) return fallo(error, 'borrar');
      break;
    }
    // guardar
    const datos = {
      detalle: form.detalle.value.trim(),
      grupo: form.grupo.value.trim() || null,
      pagado_por: pagador,
      fijo: form.fijo.checked,
      cuota_nro: parseInt(form.cuota_nro.value, 10) || null,
      cuotas_total: parseInt(form.cuotas_total.value, 10) || null,
      monto_usd: moneda === 'usd' ? parseMonto(form.monto_usd.value) : null,
      monto: parseMonto(form.monto.value),
      actualizado_en: new Date().toISOString(),
    };
    if (moneda === 'usd' && datos.monto_usd == null) { toast('Falta el monto en dólares.'); continue; }
    if (datos.monto == null) { toast('Falta el monto en pesos.'); continue; }
    if (!datos.detalle) { toast('Falta el detalle.'); continue; }
    if ((datos.cuota_nro == null) !== (datos.cuotas_total == null)) { toast('Completá las dos casillas de cuotas, o ninguna.'); continue; }
    if (datos.cuota_nro && datos.cuota_nro > datos.cuotas_total) { toast('La cuota no puede ser mayor que el total de cuotas.'); continue; }
    if (datos.cuotas_total) datos.fijo = false;
    if (nuevo) {
      datos.periodo = iso(estado.periodo);
      datos.orden = Math.max(0, ...estado.gastos.map((x) => x.orden)) + 1;
      const { data, error } = await sb.from('gastos').insert(datos).select('id').single();
      if (error) return fallo(error);
      const pend = estado.pendientes; estado.pendientes = [];
      const destino = { gastoId: data.id };
      const archivos = pend.filter((x) => x.file).map((x) => x.file);
      if (archivos.length) await subirArchivos(destino, archivos);
      for (const x of pend.filter((y) => y.url)) await guardarEnlace(destino, x.url);
    } else {
      const { error } = await sb.from('gastos').update(datos).eq('id', g.id);
      if (error) return fallo(error);
    }
    break;
  }
  estado.todos = null;
  cargarMes();
}

// ---------------------------------------------------------------- comprobantes
const BUCKET = 'comprobantes';
const TIPOS_OK = ['application/pdf', 'image/jpeg', 'image/png'];
const MAX_BYTES = 10 * 1024 * 1024;
const tamTexto = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const iconoAdj = (a) => (a.url && !a.ruta ? '🔗' : a.mime === 'application/pdf' ? '📄' : '🖼️');
function tipoArchivo(f) {
  if (TIPOS_OK.includes(f.type)) return f.type;
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  return { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }[ext] || null;
}

// Lista de comprobantes + zona para soltar archivos / elegirlos / pegar un enlace
function dibujarAdjuntos(cont, lista, editable) {
  const items = lista.map((a) => `<li>
      <button type="button" class="adj-ver" data-ver="${a.id}" title="${a.ruta || a.file ? 'Ver' : 'Abrir el enlace'}">${iconoAdj(a)} <span>${esc(a.nombre)}</span></button>
      <small>${a.tamano ? tamTexto(a.tamano) : a.ruta || a.file ? '' : 'enlace'}${a.file ? ' · se sube al guardar' : ''}</small>
      ${editable ? `<button type="button" class="adj-quitar" data-quitar="${a.id}" title="Quitar">✕</button>` : ''}
    </li>`).join('');
  cont.innerHTML = `${lista.length ? `<ul class="adj-lista">${items}</ul>` : editable ? '' : '<p class="ayuda izq">Sin comprobantes.</p>'}
    ${editable ? `<div class="adj-soltar" data-soltar>
        <span>Arrastrá acá un PDF, JPG o PNG, o</span>
        <button type="button" class="btn chico" data-elegir>Elegir archivos…</button>
        <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" multiple hidden data-archivo>
      </div>
      <div class="adj-enlace"><input type="url" inputmode="url" placeholder="o pegá un enlace (Drive, Mercado Pago…)" data-enlace autocomplete="off">
        <button type="button" class="btn chico" data-agregar-enlace>Agregar</button></div>` : ''}`;
}

function listaDeZona(cont) {
  const d = cont.destino;
  if (d.pendiente) return estado.pendientes;
  if (d.gastoId) return adjDeGasto(d.gastoId);
  return adjDelSaldo();
}
function refrescarAdj(cont) { dibujarAdjuntos(cont, listaDeZona(cont), estado.editor); }

async function subirArchivos(destino, files) {
  let ok = 0;
  for (const f of files) {
    const mime = tipoArchivo(f);
    if (!mime) { toast(`"${f.name}" no es PDF, JPG ni PNG.`); continue; }
    if (f.size > MAX_BYTES) { toast(`"${f.name}" pesa más de 10 MB.`); continue; }
    if (destino.pendiente) {
      estado.pendientes.push({ id: `p${Date.now()}${Math.random()}`, nombre: f.name, file: f, mime, tamano: f.size });
      ok++; continue;
    }
    if (destino.periodo) {
      const m = await sb.from('meses').upsert({ periodo: destino.periodo }, { onConflict: 'periodo', ignoreDuplicates: true });
      if (m.error) { fallo(m.error, 'guardar el comprobante'); return; }
    }
    const limpio = f.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(-80);
    const ruta = `${destino.gastoId ? `gastos/${destino.gastoId}` : `saldos/${destino.periodo}`}/${crypto.randomUUID()}-${limpio}`;
    const up = await sb.storage.from(BUCKET).upload(ruta, f, { contentType: mime, upsert: false });
    if (up.error) { fallo(up.error, `subir "${f.name}"`); continue; }
    const fila = { nombre: f.name, ruta, mime, tamano: f.size, ...(destino.gastoId ? { gasto_id: destino.gastoId } : { periodo: destino.periodo }) };
    const ins = await sb.from('adjuntos').insert(fila).select('*').single();
    if (ins.error) { await sb.storage.from(BUCKET).remove([ruta]); fallo(ins.error, `guardar "${f.name}"`); continue; }
    estado.adjuntos.push(ins.data); ok++;
  }
  return ok;
}

async function guardarEnlace(destino, url) {
  if (destino.pendiente) { estado.pendientes.push({ id: `p${Date.now()}${Math.random()}`, nombre: url.replace(/^https?:\/\//, '').slice(0, 60), url, mime: 'enlace', tamano: 0 }); return true; }
  if (destino.periodo) await sb.from('meses').upsert({ periodo: destino.periodo }, { onConflict: 'periodo', ignoreDuplicates: true });
  const nombre = url.replace(/^https?:\/\//, '').slice(0, 60);
  const fila = { nombre, url, mime: 'enlace', tamano: 0, ...(destino.gastoId ? { gasto_id: destino.gastoId } : { periodo: destino.periodo }) };
  const ins = await sb.from('adjuntos').insert(fila).select('*').single();
  if (ins.error) { fallo(ins.error, 'agregar el enlace'); return false; }
  estado.adjuntos.push(ins.data);
  return true;
}

async function verAdjunto(a) {
  if (a.file) { window.open(URL.createObjectURL(a.file), '_blank'); return; }
  if (!a.ruta) { window.open(a.url, '_blank', 'noopener'); return; }
  const w = window.open('', '_blank');
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(a.ruta, 600);
  if (error) { w?.close(); return fallo(error, 'abrir el comprobante'); }
  if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}

async function quitarAdjunto(cont, a) {
  if (cont.destino.pendiente) { estado.pendientes = estado.pendientes.filter((x) => x.id !== a.id); refrescarAdj(cont); return; }
  if (!confirm(a.ruta ? `¿Borrar "${a.nombre}"? No se puede deshacer.` : `¿Quitar el enlace "${a.nombre}"?`)) return;
  if (a.ruta) { const r = await sb.storage.from(BUCKET).remove([a.ruta]); if (r.error) return fallo(r.error, 'borrar'); }
  const { error } = await sb.from('adjuntos').delete().eq('id', a.id);
  if (error) return fallo(error, 'borrar');
  estado.adjuntos = estado.adjuntos.filter((x) => x.id !== a.id);
  refrescarAdj(cont);
  if (!cont.destino.pendiente) dibujarListaSola();
}
function dibujarListaSola() { if (!dlg.open) dibujarMes(); }

function activarZonaAdj(cont, soltarEn = cont) {
  const buscar = (id) => listaDeZona(cont).find((x) => String(x.id) === id);
  cont.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-ver],[data-quitar],[data-elegir],[data-agregar-enlace]');
    if (!t) return;
    if (t.dataset.ver) return verAdjunto(buscar(t.dataset.ver));
    if (!estado.editor) return;
    if (t.dataset.quitar) return quitarAdjunto(cont, buscar(t.dataset.quitar));
    if ('elegir' in t.dataset) return cont.querySelector('[data-archivo]').click();
    if ('agregarEnlace' in t.dataset) return agregarEnlaceDesde(cont);
  });
  cont.addEventListener('change', async (e) => {
    if (!e.target.matches('[data-archivo]')) return;
    const files = [...e.target.files]; e.target.value = '';
    await soltarArchivos(cont, files);
  });
  cont.addEventListener('keydown', (e) => {
    if (e.target.matches('[data-enlace]') && e.key === 'Enter') { e.preventDefault(); agregarEnlaceDesde(cont); }
  });
  soltarEn.addEventListener('dragover', (e) => {
    if (!estado.editor || !e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault(); soltarEn.classList.add('encima');
  });
  soltarEn.addEventListener('dragleave', (e) => { if (!soltarEn.contains(e.relatedTarget)) soltarEn.classList.remove('encima'); });
  soltarEn.addEventListener('drop', async (e) => {
    soltarEn.classList.remove('encima');
    if (!estado.editor || !e.dataTransfer?.files?.length) return;
    e.preventDefault(); e.stopPropagation();
    await soltarArchivos(cont, [...e.dataTransfer.files]);
  });
}
async function soltarArchivos(cont, files) {
  if (!files.length) return;
  if (!cont.destino.pendiente) toast(files.length === 1 ? 'Subiendo…' : `Subiendo ${files.length} archivos…`);
  const n = await subirArchivos(cont.destino, files);
  refrescarAdj(cont);
  if (n && !cont.destino.pendiente) { toast(n === 1 ? 'Comprobante guardado.' : `${n} comprobantes guardados.`); dibujarListaSola(); }
}
async function agregarEnlaceDesde(cont) {
  const inp = cont.querySelector('[data-enlace]');
  const url = inp.value.trim();
  if (!url) return;
  if (!/^https?:\/\/\S+$/i.test(url)) return toast('Eso no parece un enlace: tiene que empezar con https://');
  if (await guardarEnlace(cont.destino, url)) { inp.value = ''; refrescarAdj(cont); dibujarListaSola(); }
}
// El navegador no debe abrir el archivo si se suelta fuera de una zona
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

activarZonaAdj($('#gasto-adj-zona'), $('#gasto-adj'));
$('#btn-adj-saldo').addEventListener('click', () => {
  adjSaldoAbierto = !adjSaldoAbierto;
  dibujarMes();
  if (adjSaldoAbierto) $('#saldo-adj').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
$('#saldo-adj-zona').destino = { get periodo() { return iso(estado.periodo); } };
activarZonaAdj($('#saldo-adj-zona'), $('#saldo'));
$('#btn-agregar').addEventListener('click', () => editarGasto(null));

// ---------------------------------------------------------------- grupos
const dlgGrupos = $('#dlg-grupos');
let alcanceGrupos = 'todos';
$('#seg-alcance').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  alcanceGrupos = b.dataset.v; marcarSeg($('#seg-alcance'), alcanceGrupos); dibujarGrupos();
});

async function abrirGrupos(foco) {
  if (!estado.editor) return;
  try { await traerTodos(); } catch (e) { return fallo(e, 'cargar los grupos'); }
  $('#alcance-mes').textContent = `Solo ${nombreMes(estado.periodo)}`;
  alcanceGrupos = 'todos';
  marcarSeg($('#seg-alcance'), alcanceGrupos);
  dlgGrupos.foco = foco || null;
  dibujarGrupos();
  if (!dlgGrupos.open) dlgGrupos.showModal();
  if (foco) dlgGrupos.querySelector(`[data-g="${CSS.escape(foco)}"]`)?.scrollIntoView({ block: 'center' });
}

function gastosDelAlcance() {
  const todos = estado.todos || [];
  return alcanceGrupos === 'mes' ? todos.filter((g) => g.periodo === iso(estado.periodo)) : todos;
}

function dibujarGrupos() {
  const info = new Map();
  for (const g of gastosDelAlcance()) {
    if (!g.grupo) continue;
    const x = info.get(g.grupo) || { n: 0, meses: new Set(), total: 0 };
    x.n++; x.meses.add(g.periodo); x.total += Number(g.monto);
    info.set(g.grupo, x);
  }
  const nombres = [...info.keys()].sort((a, b) => a.localeCompare(b, 'es'));
  $('#grupos-lista').innerHTML = nombres.length ? nombres.map((k) => {
    const x = info.get(k);
    const det = alcanceGrupos === 'mes' ? `${x.n} gasto${x.n === 1 ? '' : 's'} · ${fmt(x.total)}`
      : `${x.n} gasto${x.n === 1 ? '' : 's'} en ${x.meses.size} mes${x.meses.size === 1 ? '' : 'es'}`;
    return `<div class="grupo-fila${k === dlgGrupos.foco ? ' foco' : ''}" data-g="${esc(k)}">
        <div class="info"><div class="nombre">${esc(k)}</div><div class="sub">${det}</div></div>
        <button type="button" class="btn chico" data-renombrar>Renombrar</button>
        <button type="button" class="btn chico peligro" data-quitar-grupo>Quitar</button>
      </div>`;
  }).join('') : `<p class="vacio">No hay grupos ${alcanceGrupos === 'mes' ? 'en este mes' : 'todavía'}.</p>`;
}

$('#grupos-lista').addEventListener('click', async (e) => {
  const fila = e.target.closest('.grupo-fila'); if (!fila) return;
  const viejo = fila.dataset.g;
  const soloMes = alcanceGrupos === 'mes';
  const donde = soloMes ? `en ${nombreMes(estado.periodo)}` : 'en todos los meses';
  let nuevo;
  if (e.target.closest('[data-renombrar]')) {
    const r = prompt(`Nuevo nombre para "${viejo}" (${donde}):`, viejo);
    if (r == null) return;
    nuevo = r.trim().replace(/\s+/g, ' ');
    if (!nuevo || nuevo === viejo) return;
  } else if (e.target.closest('[data-quitar-grupo]')) {
    if (!confirm(`¿Quitar el grupo "${viejo}" ${donde}?\nLos gastos no se borran: pasan a la lista sin grupo.`)) return;
    nuevo = null;
  } else return;
  let q = sb.from('gastos').update({ grupo: nuevo, actualizado_en: new Date().toISOString() }).eq('grupo', viejo);
  if (soloMes) q = q.eq('periodo', iso(estado.periodo));
  const { error } = await q;
  if (error) return fallo(error);
  for (const g of estado.todos || []) if (g.grupo === viejo && (!soloMes || g.periodo === iso(estado.periodo))) g.grupo = nuevo;
  toast(nuevo ? `Grupo renombrado a "${nuevo}".` : `Grupo "${viejo}" quitado.`);
  dlgGrupos.foco = nuevo;
  dibujarGrupos();
  cargarMes();
});

// ---------------------------------------------------------------- historial y búsqueda
async function traerTodos() {
  if (estado.todos) return estado.todos;
  const [gastos, meses] = await Promise.all([
    traerTodo(() => sb.from('gastos').select('id, periodo, detalle, grupo, pagado_por, monto, monto_usd, cuota_nro, cuotas_total, fijo, orden, creado_en').order('periodo').order('orden')),
    traerTodo(() => sb.from('meses').select('*').order('periodo')),
  ]);
  estado.todos = gastos;
  estado.meses = meses;
  return gastos;
}

async function dibujarHistorial() {
  let gastos;
  try { gastos = await traerTodos(); } catch (e) { return fallo(e, 'cargar el historial'); }
  const porMes = new Map();
  for (const g of gastos) {
    if (!porMes.has(g.periodo)) porMes.set(g.periodo, []);
    porMes.get(g.periodo).push(g);
  }
  const meses = new Map(estado.meses.map((m) => [m.periodo, m]));
  const periodos = [...porMes.keys()].sort().reverse();
  let anio = null, html = '';
  const totAnio = {};
  for (const p of periodos) {
    const y = p.slice(0, 4);
    const s = calcularSaldo(porMes.get(p));
    totAnio[y] ??= { g: 0, b: 0 };
    totAnio[y].g += s.gustavo; totAnio[y].b += s.gabriel;
  }
  for (const p of periodos) {
    const y = p.slice(0, 4);
    if (y !== anio) {
      anio = y;
      const t = totAnio[y];
      html += `<tr class="anio"><td>${y}</td><td>${fmt(t.g)}</td><td>${fmt(t.b)}</td><td>${fmt(t.g + t.b)}</td><td></td><td></td></tr>`;
    }
    const s = calcularSaldo(porMes.get(p));
    const m = meses.get(p);
    const saldo = s.paga ? `${NOMBRE[s.paga]} → ${NOMBRE[s.cobra]} ${fmt(s.monto)}` : 'a mano';
    const est = m?.saldado ? `✔ ${m.saldado_en ? fechaCorta(m.saldado_en) : 'saldado'}` : '<span class="chip ambar">a saldar</span>';
    html += `<tr data-p="${p}"><td>${MESES[deISO(p).getMonth()]}</td><td>${fmt(s.gustavo)}</td><td>${fmt(s.gabriel)}</td><td>${fmt(s.total)}</td><td class="chico">${saldo}</td><td class="chico">${est}</td></tr>`;
  }
  $('#tabla-historial tbody').innerHTML = html || '<tr><td colspan="6">Sin datos</td></tr>';
  const pendientes = periodos.filter((p) => !meses.get(p)?.saldado).length;
  const total = gastos.reduce((a, g) => a + Number(g.monto), 0);
  $('#hist-resumen').innerHTML = `
    <div class="dato"><span>Meses cargados</span><strong>${periodos.length}</strong><small class="nota">${pendientes ? `${pendientes} sin saldar` : 'todos saldados'}</small></div>
    <div class="dato"><span>Gastado en total</span><strong>${fmt(total)}</strong><small class="nota">desde ${periodos.length ? nombreMes(deISO(periodos.at(-1))) : '—'}</small></div>`;
}
$('#tabla-historial').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-p]');
  if (!tr) return;
  estado.periodo = deISO(tr.dataset.p);
  cambiarTab('mes');
});

async function dibujarBuscar() {
  let gastos;
  try { gastos = await traerTodos(); } catch (e) { return fallo(e, 'buscar'); }
  const q = normal($('#buscar').value.trim());
  const lista = $('#buscar-lista');
  if (q.length < 2) { lista.innerHTML = '<p class="ayuda">Escribí al menos 2 letras.</p>'; $('#buscar-resumen').innerHTML = ''; return; }
  const palabras = q.split(/\s+/);
  const res = gastos.filter((g) => { const t = normal(`${g.detalle} ${g.grupo ?? ''}`); return palabras.every((w) => t.includes(w)); }).reverse();
  const tot = res.reduce((a, g) => a + Number(g.monto), 0);
  $('#buscar-resumen').innerHTML = `<div class="dato"><span>Encontrados</span><strong>${res.length}</strong></div><div class="dato"><span>Suman</span><strong>${fmt(tot)}</strong></div>`;
  lista.innerHTML = res.slice(0, 300).map((g) => itemHTML(g).replace('<div class="info">', `<div class="info"><div class="sub">${nombreMes(deISO(g.periodo))}</div>`)).join('')
    || '<p class="ayuda">Nada encontrado.</p>';
}
let buscarTimer;
$('#buscar').addEventListener('input', () => { clearTimeout(buscarTimer); buscarTimer = setTimeout(dibujarBuscar, 200); });
$('#buscar-lista').addEventListener('click', (e) => {
  const it = e.target.closest('.item');
  if (!it) return;
  const g = estado.todos.find((x) => x.id === it.dataset.id);
  estado.periodo = deISO(g.periodo);
  cambiarTab('mes');
});

// ---------------------------------------------------------------- navegación
function cambiarTab(tab) {
  estado.tab = tab;
  for (const b of $$('.pestanas button')) b.classList.toggle('activa', b.dataset.tab === tab);
  for (const t of ['mes', 'historial', 'buscar']) $(`#tab-${t}`).hidden = t !== tab;
  $('.nav-mes').style.visibility = tab === 'mes' ? '' : 'hidden';
  if (tab === 'mes') cargarMes();
  if (tab === 'historial') dibujarHistorial();
  if (tab === 'buscar') { dibujarBuscar(); $('#buscar').focus(); }
  window.scrollTo(0, 0);
}
for (const b of $$('.pestanas button')) b.addEventListener('click', () => cambiarTab(b.dataset.tab));
for (const b of $$('[data-mes]')) {
  b.addEventListener('click', () => { estado.periodo = sumarMeses(estado.periodo, Number(b.dataset.mes)); cargarMes(); });
}
document.addEventListener('keydown', (e) => {
  if (estado.tab !== 'mes' || document.querySelector('dialog[open]') || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if (e.key === 'ArrowLeft') { estado.periodo = sumarMeses(estado.periodo, -1); cargarMes(); }
  if (e.key === 'ArrowRight') { estado.periodo = sumarMeses(estado.periodo, 1); cargarMes(); }
});

// Al volver a la app, trae lo que haya cargado el otro
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || $('#vista-app').hidden) return;
  estado.todos = null;
  if (estado.tab === 'mes') cargarMes(); else cambiarTab(estado.tab);
});

// ---------------------------------------------------------------- menú
const menu = $('#menu');
$('#btn-menu').addEventListener('click', (e) => {
  e.stopPropagation();
  menu.hidden = !menu.hidden;
  $('#btn-menu').setAttribute('aria-expanded', String(!menu.hidden));
});
document.addEventListener('click', () => { menu.hidden = true; $('#btn-menu').setAttribute('aria-expanded', 'false'); });

const TEMAS = ['auto', 'claro', 'oscuro'];
const TEMA_TXT = { auto: 'automático', claro: 'claro', oscuro: 'oscuro' };
function mostrarTema() { $('#tema-actual').textContent = TEMA_TXT[localStorage.getItem('tema') || 'auto']; }
function aplicarTema(p) {
  localStorage.setItem('tema', p);
  const oscuro = p === 'oscuro' || (p === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
  mostrarTema();
}

async function descargarMes() {
  try { await excelMes(estado.periodo, estado.gastos, estado.mes); } catch (e) { fallo(e, 'descargar'); }
}
$('#btn-excel-barra').addEventListener('click', () => (estado.tab === 'mes' ? descargarMes() : descargarTodo()));
async function descargarTodo() {
  try {
    toast('Preparando el Excel…');
    const gastos = await traerTodos();
    await excelTodo(gastos, estado.meses);
  } catch (e) { fallo(e, 'descargar'); }
}

menu.addEventListener('click', async (e) => {
  const a = e.target.closest('[data-accion]')?.dataset.accion;
  if (!a) return;
  if (a === 'hoy') { estado.periodo = primerDia(new Date()); cambiarTab('mes'); }
  if (a === 'excel-mes') { if (estado.tab !== 'mes') cambiarTab('mes'); descargarMes(); }
  if (a === 'excel-todo') descargarTodo();
  if (a === 'grupos') abrirGrupos();
  if (a === 'tema') { const t = localStorage.getItem('tema') || 'auto'; aplicarTema(TEMAS[(TEMAS.indexOf(t) + 1) % 3]); }
  if (a === 'salir') salir();
});

// ---------------------------------------------------------------- instalación
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(`./sw.js?v=${VERSION}`).catch((e) => console.warn('SW', e));
}
