# Actualización controlada de RuralData 1.0 en Turso

## Cierre de la migración del 4 de diciembre de 2026

Marcos confirmó que el bloque PowerShell completó la migración de `erickmarck/ruraldata`. La salida informada fue `Previa OK`, siete aplicaciones (`001` a `007`), versión final `7` y `Posterior OK`. El control posterior verificó los checksums, la integridad y la conservación de los cinco animales y del establecimiento original.

Se utilizó el respaldo aprobado `ruraldata (2).db` y el plan de 45 sentencias con huella SHA-256 `2f1beb9cb0550da68a35aa119e42f160987134b569e57ea1d438c76f1ebd71b3`. La versión estabilizada de la aplicación es `e39b62603f16f10916f28c1ed0fd69cfb8bd7bf6` en `mvp/ruraldata-1-persistencia`.

El plan queda cerrado. Las secciones de preverificación y aplicación conservan el procedimiento histórico para referencia. La puesta en servicio de Vercel es el siguiente trabajo. El antecedente de Production confirma la presencia de dos variables de Turso sensibles, con el destino de sus valores pendiente de verificar.

## Preverificación

1. Confirmar en Turso el recurso `ruraldata` de `erickmarck` y verificar su endpoint desde el panel. Pausar todas las escrituras a esa base, incluidos clientes externos, antes de tomar el respaldo definitivo. Mantener deshabilitada la persistencia remota de la aplicación durante el cambio.
2. Conservar el respaldo original. Obtener una exportación SQLite vigente de esa misma base, guardarla fuera del repositorio y verificarla en solo lectura. Comprobar también que el export incluye los últimos cambios confirmados antes de la pausa. El hash y los conteos son controles de consistencia y deben acompañar la comprobación de procedencia y vigencia. [Exportación de Turso](https://docs.turso.tech/cli/db/export)
3. Usar Node.js 24 y las dependencias existentes. Proporcionar al proceso `RURALDATA_MIGRATION_URL` y una credencial existente de solo lectura en `RURALDATA_MIGRATION_READ_TOKEN`, mediante el gestor de secretos. Los valores se ingresan por un canal seguro y quedan fuera de los argumentos, el repositorio y los informes.

   ```powershell
   node scripts/migraciones-turso.mjs plan "C:/ruta/respaldo-vigente.db"
   ```

   El modo `plan` abre una transacción de lectura, consulta `sqlite_schema` y, si existe, el registro técnico `ruraldata_migraciones`. Compara las definiciones de tablas, índices y restricciones con el respaldo y las etapas del catálogo generado a partir de los SQL revisados. Devuelve el orden pendiente y una huella del plan. `plan-local` sirve para revisar el respaldo sin conexión y su salida no autoriza un cambio remoto.

   Si solo se dispone de la consola de Turso, esta consulta permite obtener el catálogo sin leer registros del rodeo o cuentas:

   ```sql
   SELECT type, name, tbl_name, sql
   FROM sqlite_schema
   WHERE substr(name, 1, 7) <> 'sqlite_'
   ORDER BY type, name;
   ```

   Si aparece `ruraldata_migraciones`, validar la definición de la tabla y cotejar solo `nombre` y `checksum` con los archivos revisados. Si hay objetos parciales, nombres ocupados, diferencias en restricciones o checksums inesperados, detenerse y revisar el caso antes de generar un plan de aplicación. Los prefijos completos ya presentes se omiten y conservan su historial.

## Secuencia y verificación

Si el catálogo remoto coincide con el esquema base del respaldo, corresponden estas 45 operaciones en orden. El registro técnico de versiones se crea dentro de la primera transacción que lo necesita.

| Versión | Operaciones | Comprobación inmediata |
|---|---:|---|
| `001` | 18 | Columnas funcionales nuevas en Animales, Sanidad, Reproducción e integrantes de Lotes. |
| `002` | 12 | Columnas `version` con valor inicial 1 y `eliminado_en` en las seis tablas de sincronización. |
| `003` | 2 | Tablas `txt_lista` y `txt_archivos`, con claves y restricciones de ámbito. |
| `004` | 6 | Índices de Sanidad, Reproducción, Lotes y TXT, con sus columnas previstas. |
| `005` | 3 | `auth_intentos`, con clave primaria en `clave`, y `ultima_operacion_id` en `animales` y `pesajes`. |
| `006` | 3 | `usuarios.email_normalizado`, su índice único y el índice por establecimiento. Los valores históricos quedan en `NULL` y los correos originales se conservan. |
| `007` | 1 | `sanidad_operaciones`, con clave primaria compuesta por establecimiento y operación, y referencia al establecimiento. |

`005` y `006` contienen los cambios específicos necesarios para registrar usuarios. La rama estabilizada necesita también `007` para sincronizar Sanidad. La secuencia parte del último estado íntegro que confirme el catálogo remoto.

## Aplicación y recuperación

1. Marcos debe aprobar expresamente el destino, el respaldo y la huella del plan antes de iniciar una escritura. Preparar `RURALDATA_MIGRATION_WRITE_TOKEN` con una credencial existente para esa base solo después de esa aprobación.

   ```powershell
   node scripts/migraciones-turso.mjs aplicar "C:/ruta/respaldo-vigente.db" "huella-entregada-por-plan" erickmarck/ruraldata
   ```

2. El ejecutor relee el plan y vuelve a comparar catálogo y registro dentro de cada transacción de escritura. Comprueba conteos contra el respaldo, claves foráneas, IDs nulos o vacíos y grupos de correos históricos equivalentes. Ejecuta el SQL revisado y registra su checksum dentro de la misma transacción. Antes de confirmar, exige el catálogo exacto de esa etapa, los mismos conteos y las mismas comprobaciones de integridad referencial. Después de cada confirmación vuelve a leer el catálogo y el registro antes de avanzar. Las transacciones interactivas de libSQL tienen un límite de tiempo. La ventana sin escrituras reduce contención y facilita el diagnóstico. [Transacciones de libSQL](https://docs.turso.tech/sdk/ts/reference#interactive-transactions)
3. Si una migración falla, revertir la transacción en curso y detenerse. Las versiones confirmadas anteriormente permanecen registradas. Si se pierde la confirmación, dejar la aplicación deshabilitada y volver a leer catálogo y registro antes de decidir qué queda pendiente. Preparar una exportación del estado verificado para cualquier nuevo plan.
4. Para ensayar la recuperación, abrir una copia local independiente del respaldo en modo de solo lectura, validar su SHA-256, `integrity_check`, claves foráneas y conteos, y comprobar que el estado previo puede abrirse. Una restauración de Turso a un punto en el tiempo crea otra base. Si la reversión transaccional resulta insuficiente y se requiere recuperar datos de producción, detenerse y acordar un procedimiento autorizado con el proveedor. El ejecutor carece de un modo de restauración o importación sobre la base existente. [Recuperación de Turso](https://docs.turso.tech/features/point-in-time-recovery)

## Conexión y activación de Vercel

1. Confirmar el plan del equipo de `rural-data` antes del lanzamiento comercial. Vercel reserva Hobby para uso personal o no comercial. [Condiciones de Vercel](https://vercel.com/legal/terms#4-hobby-plan)
2. Confirmar que el par de conexión de Production pertenece a `erickmarck/ruraldata`. Si no se puede acreditar la procedencia de los valores existentes, configurar con autorización el endpoint `libsql://ruraldata-erickmarck.aws-us-east-1.turso.io` en `TURSO_DATABASE_URL` y un token de lectura y escritura dedicado a la aplicación en `TURSO_AUTH_TOKEN`. Guardar el token como **Secret** y mantener las credenciales del ejecutor fuera de Vercel. [Variables Secret de Vercel](https://vercel.com/docs/environment-variables/sensitive-environment-variables)
3. Cargar en **Production** un `RURALDATA_SESSION_SECRET` aleatorio de al menos 32 caracteres como **Secret** y `RURALDATA_ALLOWED_ORIGIN=https://rural-data.vercel.app`, sin barra final. Configurar `RURALDATA_REMOTE_ENABLED=true` al autorizar la publicación. El nuevo despliegue tomará las variables de Production. [Variables de entorno de Vercel](https://vercel.com/docs/environment-variables)
4. En **Deployments**, verificar un Preview `Ready` de `e39b626` en `mvp/ruraldata-1-persistencia` o crearlo por SHA si falta. Con autorización, seleccionar **Promote to Production** en ese despliegue. Registrar el despliegue anterior y comprobar que el nuevo sirve `rural-data.vercel.app` con el SHA esperado. Verificar alta, sesión, persistencia desde una segunda sesión y aislamiento con un recorrido autorizado. Si falla, revisar los logs y usar el despliegue anterior para recuperar la publicación cuando corresponda. [Desplegar por referencia Git](https://vercel.com/docs/git#creating-a-deployment-from-a-git-reference) · [Promover a Production](https://vercel.com/docs/deployments/promoting-a-deployment#promote-a-deployment-from-preview-to-production)

## Retiro de credenciales de migración

Si los tokens de migración se emitieron con fecha de vencimiento, dejar de usarlos y permitir que expiren. Turso documenta una invalidación para todos los tokens emitidos para la base. Esa operación también alcanza una credencial de aplicación emitida directamente para `ruraldata`. Si los temporales no vencen y es necesario revocarlos, coordinar la rotación con autorización, identificar los clientes afectados y emitir el reemplazo de Production después de invalidar los anteriores. [Expiración de tokens](https://docs.turso.tech/cli/db/tokens/create) · [Alcance de la invalidación](https://docs.turso.tech/cli/db/tokens/invalidate)
