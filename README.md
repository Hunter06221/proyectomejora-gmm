# GMM · Glasstech Maintenance Manager

PWA de gestión de mantenimiento (React + Vite + TypeScript, Supabase) con el sistema de diseño Glasstech.

## Funciones
Activos anidables (árbol activo → componente) · reporte de falla con cámara/galería y severidad Urgente/Informativo · feedback de Mantenimiento · preventivos y órdenes de trabajo · usuarios, roles y asignaciones por activo/área · costos (compras/gastos) por incidencia · MTTR, MTBF, disponibilidad y Pareto con exportación CSV · dashboard con alertas.

## Ejecutar
```bash
npm install
npm run dev          # modo demo (datos locales, 114 activos del inventario)
npm test && npm run build
```

## Supabase (ya conectado)
Proyecto `rhwfkdtbjpahfnwnrelv`: tablas, RLS, bucket `failure-photos` y datos iniciales (12 áreas, 114 activos, asignaciones) aplicados con las migraciones de `supabase/migrations/`. Para recrearlo en otro proyecto: `SUPABASE_ACCESS_TOKEN=… [SUPABASE_PROJECT_REF=…] scripts/setup-supabase.sh` (usa la API de administración; no requiere `psql` ni contraseña de Postgres). `.env` (no versionado) lleva `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`.

**Acceso:** correo corporativo y contraseña; no hay registro público ni Microsoft 365. El administrador crea los usuarios en la pantalla *Usuarios* (función `admin-create-user`) o en Supabase → Authentication → Users → Add user. Al primer ingreso el usuario se enlaza por correo con su perfil precargado. Los correos de los supervisores del seed son provisionales: reemplázalos por los reales.

## Despliegue en Vercel
1. En vercel.com → *Add New → Project* → importa `NicoSchillingD/GMM` y elige la rama `claude/laughing-cray-4zz86p` (o `main` tras fusionarla). Vercel detecta Vite; `vercel.json` ya define build, salida `dist` y reescritura SPA.
2. En *Environment Variables* agrega (Production y Preview):
   - `VITE_SUPABASE_URL` = `https://rhwfkdtbjpahfnwnrelv.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = la clave pública (`sb_publishable_…`) de Supabase → Project Settings → API.
3. *Deploy*. Con la URL resultante (`https://<proyecto>.vercel.app` o tu dominio) ve a Supabase → Authentication → URL Configuration: pon esa URL como **Site URL** y agrégala en **Redirect URLs** (la usa el correo de recuperación de contraseña).
4. Abre la URL en el celular: *Compartir → Agregar a pantalla de inicio* instala la PWA; la cámara requiere HTTPS (Vercel lo da).

## Inventario (repuestos, insumos y herramientas)
Sección *Inventario* (Mantención, Consulta y administradores): búsqueda y filtros por tipo, Lugar, Rack, Nivel y semáforo; ficha de cada ítem con kardex (historial de movimientos), entradas y ajustes por conteo.
- **Ubicación** en 3 campos: Lugar (Taller / Bodega) · Rack · Nivel. Al importar, la *Zona* del Excel se separa así: la primera palabra (Taller/Bodega) es el Lugar y el resto el Rack, quitando la palabra «Rack» inicial (`Taller Rack A` → Taller · A; `Bodega Zona B Rack 3` → Bodega · Zona B Rack 3; `Bodega Zona A "Bancos de Prueba"` → Bodega · Zona A "Bancos de Prueba"). *Estante/Ubicación* → Nivel. Una zona que no empieza con Taller/Bodega queda sin Lugar (se avisa).
- **Carga desde Excel** (plantilla de levantamiento, hoja *Levantamiento*): se lee en el navegador y se muestra una vista previa. Clave = *Código definitivo* (existe → se actualiza; no existe → se crea). Filas sin código definitivo usan el *Código sugerido*, quedan marcadas como provisionales y se importan solo si se marcan. La *Cantidad contada* fija el stock con un movimiento de importación; las celdas vacías no borran datos ya cargados. *Stock mínimo* → umbral Rojo y *Punto de reposición* → umbral Amarillo (solo si vienen).
- **Semáforo**: stock ≤ umbral Rojo → *Cantidad insuficiente*; ≤ umbral Amarillo → *Atención*; sobre él → *Cantidad suficiente*; sin umbrales → *Sin definir*.
- **En cada falla**: subsección *Repuestos / insumos y herramientas utilizadas*. Repuestos e insumos se descuentan del stock; herramientas, instrumentos de medición, EPP y equipos solo se mencionan. Quitar una línea o eliminar la falla devuelve el stock. El valor de lo usado (cantidad × valor unitario) se muestra aparte y **no** se suma a *Costos asociados*.
- **Base de datos**: migración `0012_inventario.sql` (tablas `inventory_items` e `inventory_movements`, trigger de stock, RLS y función `inventario_importar`). Mientras no se aplique, la App funciona igual y la sección avisa que falta la migración.
- **Migración `0013_permisos_tablas.sql`**: da a los usuarios con sesión (rol `authenticated`) los permisos de tabla que algunos proyectos nuevos de Supabase no traen por defecto (si falta, la App responde «permission denied» al ingresar). Lo que cada rol puede hacer lo siguen controlando las políticas RLS. Aplícala siempre al montar un proyecto desde cero.
- **Migración `0014_inventario_pulido.sql`**: vínculo de cada ítem con área y activo (`area_id`, `asset_id`), kardex sin borrados (quitar un repuesto de una falla registra un movimiento inverso con `anula_id`), funciones `inventario_conteo`, `inventario_crear` e `inventario_devolver`, vista `inventario_valor_fallas` (valor de repuestos por falla, aparte de los costos) y bucket `inventory-photos` para las fotos de los ítems. Solo agrega: la versión anterior de la App sigue funcionando.

## Pendiente
- Web Push multiusuario (Edge Function) y cola offline de reportes.
- Seed SQL del inventario para Supabase (la lógica de mapeo está en `src/lib/seed.ts`).
