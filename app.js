// Gastos del consultorio — PWA v1
const VERSION = '1'; // subir junto con ?v= de index.html y CACHE de sw.js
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
const OTRO = { gustavo: 'gabriel', gabriel: 'gustavo' };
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
  yo: null,          // { user_id, nombre }
  todos: null,       // cache de todos los gastos (historial y buscar)
};

// ---------------------------------------------------------------- sesión
function mostrar(vista) {
  for (const v of ['login', 'quien', 'sin-permiso', 'app']) $(`#vista-${v}`).hidden = v !== vista;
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
sb.auth.onAuthStateChange((_ev, sesion) => {
  if (!sesion) { iniciado = false; mostrar('login'); return; }
  if (!iniciado) { iniciado = true; setTimeout(entrar, 0); }
});

async function entrar() {
  const { data: { user } } = await sb.auth.getUser();
  const { data, error } = await sb.from('socios').select('user_id, nombre');
  if (error) return fallo(error, 'entrar');
  estado.socios = data;
  estado.yo = data.find((s) => s.user_id === user.id) || null;
  if (!estado.yo) { mostrar('sin-permiso'); return; }
  if (!estado.yo.nombre) { mostrar('quien'); return; }
  arrancarApp();
}

for (const b of $$('[data-quien]')) {
  b.addEventListener('click', async () => {
    const nombre = b.dataset.quien;
    const otro = estado.socios.find((s) => s.nombre === nombre && s.user_id !== estado.yo.user_id);
    if (otro) { $('#quien-error').textContent = `${NOMBRE[nombre]} ya está elegido por el otro usuario.`; return; }
    const { error } = await sb.from('socios').update({ nombre }).eq('user_id', estado.yo.user_id);
    if (error) { $('#quien-error').textContent = error.message; return; }
    estado.yo.nombre = nombre;
    arrancarApp();
  });
}

function arrancarApp() {
  mostrar('app');
  $('#quien-actual').textContent = NOMBRE[estado.yo.nombre];
  mostrarTema();
  cargarMes();
}

// ---------------------------------------------------------------- mes
async function cargarMes() {
  const p = iso(estado.periodo);
  $('#titulo-mes').textContent = nombreMes(estado.periodo);
  const [g, m] = await Promise.all([
    sb.from('gastos').select('*').eq('periodo', p).order('orden').order('creado_en'),
    sb.from('meses').select('*').eq('periodo', p).maybeSingle(),
  ]);
  if (g.error) return fallo(g.error, 'cargar el mes');
  if (iso(estado.periodo) !== p) return; // cambió de mes mientras cargaba
  estado.gastos = g.data;
  estado.mes = m.data || null;
  dibujarMes();
}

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
  else txt = `<b>${NOMBRE[s.paga]}</b> le paga a <b>${NOMBRE[s.cobra]}</b> <b>${fmt(s.monto)}</b>`;
  if (saldado) txt += `<small>✔ Saldado${estado.mes.saldado_en ? ` el ${fechaCorta(estado.mes.saldado_en)}` : ''}</small>`;
  $('#saldo-texto').innerHTML = txt;
  const btn = $('#btn-saldado');
  btn.hidden = !estado.gastos.length;
  btn.textContent = saldado ? 'Deshacer saldado' : 'Marcar saldado';

  const cot = estado.mes?.cotizacion_usd;
  const inp = $('#cotizacion');
  if (document.activeElement !== inp) inp.value = cot != null ? montoTexto(Number(cot)) : '';

  const lista = $('#lista');
  if (!estado.gastos.length) {
    const ant = nombreMes(sumarMeses(estado.periodo, -1));
    lista.innerHTML = `<div class="vacio">
      <p>No hay gastos en ${esc(nombreMes(estado.periodo))}.</p>
      <button class="btn primario" id="btn-armar">Armar el mes con los fijos y las cuotas de ${esc(ant)}</button>
      <p class="ayuda">Copia los gastos que se repiten y las cuotas que siguen (la cuota avanza sola). Después corregís los montos que cambiaron.</p>
    </div>`;
    $('#btn-armar').addEventListener('click', armarMes);
    return;
  }

  // Sin grupo primero; después cada grupo en el orden en que aparece
  const grupos = new Map();
  for (const g of estado.gastos) {
    const k = g.grupo || '';
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(g);
  }
  const claves = [...grupos.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : 0));
  let html = '';
  for (const k of claves) {
    const items = grupos.get(k);
    if (k) {
      const sub = items.reduce((a, g) => a + Number(g.monto), 0);
      html += `<div class="grupo"><span>${esc(k)}</span><span class="subtotal">${fmt(sub)}</span></div>`;
    }
    html += items.map(itemHTML).join('');
  }
  lista.innerHTML = html;
}

function itemHTML(g) {
  const chips = [];
  if (g.cuotas_total) chips.push(`<span class="chip ambar">cuota ${g.cuota_nro} de ${g.cuotas_total}</span>`);
  if (g.fijo) chips.push('<span class="chip">todos los meses</span>');
  const usd = g.monto_usd != null ? `<small>${fmtUSD(Number(g.monto_usd))}</small>` : '';
  return `<div class="item" data-id="${g.id}">
    <span class="quien ${g.pagado_por}">${NOMBRE[g.pagado_por]}</span>
    <div class="info"><div class="nombre">${esc(g.detalle)}</div>${chips.length ? `<div class="sub">${chips.join('')}</div>` : ''}</div>
    <div class="monto">${fmt(Number(g.monto))}${usd}</div>
  </div>`;
}

$('#lista').addEventListener('click', (e) => {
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
  const cot = parseMonto(e.target.value);
  const p = iso(estado.periodo);
  const { error } = await sb.from('meses').upsert({ periodo: p, cotizacion_usd: cot, actualizado_en: new Date().toISOString() }, { onConflict: 'periodo' });
  if (error) return fallo(error);
  if (cot != null) {
    const enUSD = estado.gastos.filter((g) => g.monto_usd != null);
    for (const g of enUSD) {
      const { error: err } = await sb.from('gastos').update({ monto: redondear(g.monto_usd * cot), actualizado_en: new Date().toISOString() }).eq('id', g.id);
      if (err) return fallo(err);
    }
    if (enUSD.length) toast(`Dólar a ${fmt(cot)}: se recalcularon ${enUSD.length} gastos en dólares.`);
  }
  estado.todos = null;
  cargarMes();
});

// Saldado
$('#btn-saldado').addEventListener('click', async () => {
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
  $('#dlg-titulo').textContent = nuevo ? `Nuevo gasto — ${nombreMes(estado.periodo)}` : 'Editar gasto';
  $('#btn-borrar').hidden = nuevo;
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
    if (r === 'cancelar') return;
    if (r === 'borrar') {
      if (!confirm(`¿Borrar "${g.detalle}"?`)) continue;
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
    let error;
    if (nuevo) {
      datos.periodo = iso(estado.periodo);
      datos.orden = Math.max(0, ...estado.gastos.map((x) => x.orden)) + 1;
      ({ error } = await sb.from('gastos').insert(datos));
    } else {
      ({ error } = await sb.from('gastos').update(datos).eq('id', g.id));
    }
    if (error) return fallo(error);
    break;
  }
  estado.todos = null;
  cargarMes();
}
$('#btn-agregar').addEventListener('click', () => editarGasto(null));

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
  if (a === 'tema') { const t = localStorage.getItem('tema') || 'auto'; aplicarTema(TEMAS[(TEMAS.indexOf(t) + 1) % 3]); }
  if (a === 'quien') {
    const nuevo = OTRO[estado.yo.nombre];
    if (!confirm(`¿Cambiar a ${NOMBRE[nuevo]}? Solo cambia quién aparece por defecto al cargar un gasto.`)) return;
    const otro = estado.socios.find((s) => s.nombre === nuevo && s.user_id !== estado.yo.user_id);
    if (otro) return toast(`${NOMBRE[nuevo]} ya es el otro usuario.`);
    const { error } = await sb.from('socios').update({ nombre: nuevo }).eq('user_id', estado.yo.user_id);
    if (error) return fallo(error);
    estado.yo.nombre = nuevo; $('#quien-actual').textContent = NOMBRE[nuevo];
  }
  if (a === 'salir') salir();
});

// ---------------------------------------------------------------- instalación
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(`./sw.js?v=${VERSION}`).catch((e) => console.warn('SW', e));
}
