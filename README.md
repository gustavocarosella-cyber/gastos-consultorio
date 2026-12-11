# Gastos Consultorio — v1

App para llevar mes a mes los gastos comunes del consultorio (Gustavo y Gabriel), quién pagó cada uno y el saldo de fin de mes para quedar mitad y mitad.
Funciona en PC y celular, se instala como app y los datos viven en Supabase, compartidos entre los dos.

## Qué hace

- **Mes a mes:** cada gasto con su detalle, monto y quién lo pagó. Arriba se ve cuánto pagó cada uno, el total y la mitad.
- **Saldo automático:** "Gabriel le paga a Gustavo $ X" (o al revés). Con **Marcar saldado** se guarda la fecha en que se saldó.
- **Armar el mes:** en un mes vacío, un botón copia del mes anterior los gastos que se repiten y las cuotas que siguen (la cuota avanza sola: 3 de 12 pasa a 4 de 12; la última no se copia). Después se corrigen los montos que cambiaron.
- **Dólares:** un gasto puede cargarse en US$. Se usa el "Dólar del mes" para pasarlo a pesos; si se cambia el dólar, se recalculan solos.
- **Grupos:** opcionales, para juntar gastos (por ejemplo "Control de acceso").
- **Historial:** todos los meses con lo que pagó cada uno, el saldo y si está saldado, con totales por año.
- **Buscar:** busca en todos los meses (por ejemplo "internet" o "toner") y suma lo encontrado.
- **Excel:** descarga el mes, o todo (una hoja por mes, con el mismo formato de la planilla original).
- **Filtrar y ordenar:** ver solo lo que pagó Gustavo o Gabriel (con su subtotal) y ordenar por quién pagó, monto o nombre.
- **Comprobantes:** cada gasto y cada saldado pueden llevar archivos PDF, JPG o PNG (arrastrándolos o con "Elegir archivos…") o enlaces.
- **Permisos:** Gustavo carga y modifica todo; Gabriel ve todo (gastos, saldos y comprobantes) pero no puede cambiar nada.

## Seguridad

- Solo pueden entrar usuarios creados a mano en Supabase.
- Además, solo los **dos primeros usuarios** que se crean quedan como socios. Cualquier otro usuario no ve nada.
- Quién puede modificar lo dice la columna `editor` de la tabla `socios` (se cambia a mano en Supabase).
- La clave de `config.js` es pública a propósito: no da acceso a nada sin usuario y contraseña. **Nunca** pongas en la app la *secret key* ni la *service_role key*.

## Puesta en marcha (una sola vez)

### 1. Crear los dos usuarios
En Supabase, proyecto **gastos-consultorio** → **Authentication → Users → Add user → Create new user**: uno con tu email y otro con el de Gabriel, cada uno con su contraseña. Tildá *Auto Confirm User*.

### 2. Cerrar el registro
En **Authentication → Sign In / Providers**, desactivá **"Allow new users to sign up"**.

### 3. Publicar en GitHub Pages
En el repo: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, **Branch: `main` / `(root)`**. Al minuto la app queda en `https://TU-USUARIO.github.io/gastos-consultorio/`.

### 4. Instalarla
- **Windows (Chrome o Edge):** abrí la dirección, entrá, y usá el ícono de instalar de la barra de direcciones.
- **Android (Chrome):** menú ⋮ → **Agregar a pantalla principal / Instalar app**.

La primera vez que cada uno entra, la app pregunta "¿Quién sos?" (Gustavo o Gabriel).

## Estructura

```
index.html            interfaz
styles.css            estilos (claro y oscuro automáticos)
app.js                lógica
exportar.js           descarga a Excel
config.js             URL y clave pública de Supabase
manifest.json, sw.js  instalación como app y funcionamiento sin conexión
icons/                íconos
lib/                  ExcelJS (se carga solo al descargar)
supabase/schema.sql   tablas, seguridad (RLS) y función generar_mes
supabase/v2_*.sql     solo lectura para Gabriel y comprobantes (bucket "comprobantes")
```
