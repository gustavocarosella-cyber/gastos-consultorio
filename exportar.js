// Exportar a Excel con el mismo formato de la planilla original (DETALLE / GUSTAVO / GABRIEL).
// ExcelJS está en ./lib y se carga recién al descargar.

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const FORMATO = '"$" #,##0.00';
const deISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fechaCorta = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');

let cargado;
function cargarExcel() {
  cargado ??= new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = './lib/exceljs.min.js';
    s.onload = ok;
    s.onerror = () => { cargado = null; mal(new Error('no se pudo cargar la librería de Excel')); };
    document.head.appendChild(s);
  });
  return cargado;
}

function detalleCompleto(g) {
  let t = g.detalle;
  if (g.cuotas_total) t += ` (CUOTA ${g.cuota_nro} DE ${g.cuotas_total})`;
  if (g.monto_usd != null) t += ` [US$ ${g.monto_usd}]`;
  return t;
}

// Una hoja con los gastos de un mes
function hojaMes(wb, nombreHoja, periodo, gastos, mes) {
  const ws = wb.addWorksheet(nombreHoja);
  ws.columns = [{ width: 80 }, { width: 18 }, { width: 18 }, { width: 22 }];
  ws.getCell('A1').value = `GASTOS realizados en ${MESES[periodo.getMonth()]} ${periodo.getFullYear()}`;
  ws.getCell('A1').font = { bold: true, size: 13 };
  if (mes?.cotizacion_usd != null) { ws.getCell('D1').value = `Dólar: ${mes.cotizacion_usd}`; }
  const enc = ws.getRow(2);
  enc.values = ['DETALLE', 'GUSTAVO', 'GABRIEL'];
  enc.font = { bold: true };
  enc.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2F1EF' } }; });

  // sin grupo primero, después cada grupo
  const grupos = new Map();
  for (const g of gastos) { const k = g.grupo || ''; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(g); }
  const claves = [...grupos.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : 0));
  let r = 3;
  for (const k of claves) {
    if (k) { ws.getCell(`A${r}`).value = k; ws.getCell(`A${r}`).font = { bold: true, italic: true }; r++; }
    for (const g of grupos.get(k)) {
      ws.getCell(`A${r}`).value = detalleCompleto(g);
      const c = ws.getCell(g.pagado_por === 'gustavo' ? `B${r}` : `C${r}`);
      c.value = Number(g.monto); c.numFmt = FORMATO;
      r++;
    }
  }
  const fin = r - 1;
  const tot = r;
  ws.getCell(`A${tot}`).value = 'TOTAL';
  for (const col of ['B', 'C']) {
    const c = ws.getCell(`${col}${tot}`);
    c.value = { formula: fin >= 3 ? `SUM(${col}3:${col}${fin})` : '0' }; c.numFmt = FORMATO; c.font = { bold: true };
  }
  ws.getRow(tot).font = { bold: true };
  ws.getCell(`A${tot + 2}`).value = 'TOTAL GASTOS';
  ws.getCell(`B${tot + 2}`).value = { formula: `B${tot}+C${tot}` }; ws.getCell(`B${tot + 2}`).numFmt = FORMATO;
  ws.getCell(`C${tot + 1}`).value = 'TOTAL / 2:';
  ws.getCell(`C${tot + 2}`).value = { formula: `B${tot + 2}/2` }; ws.getCell(`C${tot + 2}`).numFmt = FORMATO;
  ws.getCell(`C${tot + 4}`).value = 'SALDO A PAGAR:';
  ws.getCell(`A${tot + 5}`).value = 'PAGADO POR GUSTAVO';
  ws.getCell(`B${tot + 5}`).value = { formula: `B${tot}` };
  ws.getCell(`C${tot + 5}`).value = { formula: `C${tot + 2}-B${tot + 5}` };
  ws.getCell(`A${tot + 6}`).value = 'PAGADO POR GABRIEL';
  ws.getCell(`B${tot + 6}`).value = { formula: `C${tot}` };
  ws.getCell(`C${tot + 6}`).value = { formula: `C${tot + 2}-B${tot + 6}` };
  for (const a of [`B${tot + 5}`, `C${tot + 5}`, `B${tot + 6}`, `C${tot + 6}`]) ws.getCell(a).numFmt = FORMATO;
  if (mes?.saldado) ws.getCell(`C${tot + 8}`).value = `SALDADO${mes.saldado_en ? ` EL ${fechaCorta(mes.saldado_en)}` : ''}`;
  ws.views = [{ state: 'frozen', ySplit: 2 }];
}

async function bajar(wb, archivo) {
  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = archivo;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const nombreHoja = (p) => `${String(p.getMonth() + 1).padStart(2, '0')}-${p.getFullYear()}`;

export async function excelMes(periodo, gastos, mes) {
  await cargarExcel();
  const wb = new window.ExcelJS.Workbook();
  hojaMes(wb, nombreHoja(periodo), periodo, gastos, mes);
  await bajar(wb, `Gastos consultorio ${nombreHoja(periodo)}.xlsx`);
}

export async function excelTodo(gastos, meses) {
  await cargarExcel();
  const wb = new window.ExcelJS.Workbook();
  const porMes = new Map();
  for (const g of gastos) { if (!porMes.has(g.periodo)) porMes.set(g.periodo, []); porMes.get(g.periodo).push(g); }
  const mm = new Map((meses || []).map((m) => [m.periodo, m]));
  for (const p of [...porMes.keys()].sort()) hojaMes(wb, nombreHoja(deISO(p)), deISO(p), porMes.get(p), mm.get(p));
  await bajar(wb, 'Gastos consultorio - todo.xlsx');
}
