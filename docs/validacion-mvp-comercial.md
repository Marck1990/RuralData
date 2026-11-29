# Validación de RuralData 1.0 antes del piloto

## Alcance comprobable

La rama del MVP incluye una interfaz web, una API Node.js y un cliente libSQL para Turso. Animales, pesajes y Sanidad se sincronizan. Lotes, reproducción y el historial TXT se conservan en el navegador. La exportación general sigue el formato interno probado con Subir TXT. La aceptación del archivo por el SNIG requiere validación externa.

### Laboratorio local

- Usar Node.js 24 y datos sintéticos. La selección ejecutada en esta intervención excluye las pruebas que aplican migraciones. La suite completa requiere un entorno descartable autorizado para SQLite y libSQL.
- Inyectar un adaptador en memoria en los handlers o usar una API de prueba en loopback. El acceso, la separación de cuentas y la persistencia entre dos sesiones se pueden ensayar con dos perfiles y cachés independientes. Una API sintética permite comprobar el cliente, la reconciliación y las solicitudes generadas. El entorno HTTPS del piloto debe repetir el recorrido con su propia infraestructura.
- Guardar un animal, un pesaje y un tratamiento desde el primer perfil. Sincronizar, comprobar los IDs y las versiones desde una segunda sesión del mismo productor, y repetir la consulta con un productor de otro establecimiento. Incorporar una interrupción de conexión, un rechazo de validación y un conflicto antes de comprobar Aptitud, Pre-TXT y Lotes.
- Para un ensayo aislado de restauración, crear una base sintética en memoria, copiarla a un directorio temporal exclusivo y reabrir la copia en modo de solo lectura. Ejecutar la comprobación de integridad y comparar IDs, versiones, cantidades y separación por establecimiento. Esta prueba utiliza un esquema sintético y cubre el mecanismo local de copia. El esquema y los respaldos del piloto requieren su propio ensayo.

## Condiciones del entorno piloto

1. Preparar un origen HTTPS propio del piloto y una base separada de la de producción. Usar un token de acceso limitado a la base de ese entorno. Configurar en servidor `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `RURALDATA_REMOTE_ENABLED`, `RURALDATA_SESSION_SECRET` y `RURALDATA_ALLOWED_ORIGIN`. El origen permitido debe coincidir exactamente con el origen HTTPS y el secreto de sesión debe cumplir el mínimo de 32 caracteres.
2. Confirmar el esquema y las versiones aplicadas con el responsable de la base. Revisar IDs sin referencia, duplicados y tratamientos incoherentes antes de habilitar escrituras. Preparar un respaldo verificable y ensayar su restauración en una instancia ajena a producción. Seguir el [procedimiento de migraciones](../migrations/README.md#antes-de-una-migración-remota) con autorización separada.
3. Repetir registro, inicio y cierre de sesión en el origen HTTPS. Verificar las propiedades de la cookie, el rechazo de accesos cruzados y la continuidad entre dos dispositivos. Repasar también iOS y Android con conectividad intermitente y confirmar el soporte de Web Locks del navegador.
4. Acordar cómo se conservan los datos locales de Lotes, reproducción e historial antes de cambiar de equipo o limpiar el navegador. Acordar quién autoriza una rectificación de tratamientos históricos ya confirmados y cómo se conserva la versión original. Una fecha de liberación incoherente debe bloquear el embarque y conservar el tratamiento. El estado Vendido conserva su comportamiento actual hasta que se defina la regla de traspaso.
5. Dar de alta al primer productor en una sesión acompañada. Confirmar su identidad y correo por un canal acordado, verificar que el establecimiento asignado es el correcto y ofrecer un ejercicio de alta y sincronización con datos ficticios antes de habilitar datos reales. Designar a un responsable de soporte y un canal para incidentes de acceso o datos.

## Cierre de sesión y recuperación de cuenta

Cada pestaña necesita un inicio de sesión explícito. Al cargar una pantalla privada, RuralData verifica en línea que la identidad de esa pestaña coincida con la sesión del servidor antes de abrir los datos locales. Una pantalla ya verificada puede guardar cambios mientras no tenga conexión. Para recargarla o abrir otra pantalla privada hace falta volver a verificar la sesión.

El cierre local oculta la información e invalida el acceso de inmediato. Una cookie separada de la cookie de autenticación permite registrar el cierre aunque se haya agotado la cuota de almacenamiento local. La revisión del navegador y los avisos entre pestañas bloquean los contextos anteriores. Si falla la conexión, el navegador reintenta retirar la cookie de autenticación al volver la red o antes de iniciar sesión. Los inventarios y las operaciones pendientes se conservan bajo la cuenta y el establecimiento que los originaron.

Pasaron las 103 pruebas previas que pueden ejecutarse sin migraciones y 10 regresiones de sesión. Antes de un piloto se debe comprobar la actualización en pestañas que ya estén abiertas con una versión anterior y repetir el cierre y reingreso en el origen HTTPS del piloto.

La recuperación automática requiere un proveedor transaccional de correo, dominio remitente verificado y un origen HTTPS de confianza. Antes de habilitarla, diseñar el almacenamiento del hash de un token aleatorio, su vencimiento, el consumo atómico de un solo uso, los límites por cuenta y origen y un mensaje público que no confirme si el correo existe. El cambio de contraseña debe invalidar las sesiones y el registro de soporte debe conservar el evento sin almacenar secretos. La verificación de correo y la recuperación asistida requieren responsables, comprobación de identidad por un canal independiente y un procedimiento aprobado.

## Pruebas pendientes que requieren migraciones

Los siguientes 20 casos quedaron sin ejecutar. Las pruebas usan bases sintéticas descartables y requieren autorización para aplicar las migraciones en ese entorno.

- **Migraciones (7).** Conservación de campos, IDs y relaciones. Rechazo de huérfanos y admisión de integrantes sin animal registrado. Contenido, IDs y referencias TXT. Detección de duplicados. Conflicto de edición y baja lógica. Detección de una migración alterada. Reversión de una migración fallida. [Suite](../tests/migraciones.test.mjs)
- **libSQL local (1).** Handlers sobre un archivo sintético con el cliente libSQL. [Suite](../tests/libsql-local.test.mjs)
- **API y autenticación (3).** Persistencia del inicio y cierre de sesión y del límite de acceso. Rechazo de un origen o establecimiento inválido. IDs, versiones, bajas y pertenencia de animales y pesajes. [Suite](../tests/auth-api.test.mjs)
- **Productores (6).** Alta de dos productores y establecimientos. Filtrado y rechazo de accesos cruzados. Manejo de cuentas históricas ambiguas y cambio de hash. Ámbito autenticado en las tablas productivas. Separación de la caché de los módulos originales. Conservación de pendientes cuando cambia la cookie y recuperación al reautenticar. [Suite](../tests/productores.test.mjs)
- **Sincronización (1).** Recarga, ediciones offline, sesión vencida y reautenticación con el mismo ID. [Suite](../tests/sincronizacion.test.mjs)
- **Sanidad entre dispositivos (1).** IDs, recibos, conflictos y bajas con separación entre productores. [Suite](../tests/sanidad-sincronizacion.test.mjs)
- **Compatibilidad histórica (1).** Conservación de correo y hash e inicio de sesión sin alterar IDs. [Suite](../tests/integral-original.test.mjs)

## Autorizaciones pendientes

Hace falta autorización separada para provisionar el entorno HTTPS, configurar sus secretos, revisar o aplicar cambios de esquema remoto, importar respaldos y conectar un proveedor de correo. La validación comercial requiere completar el piloto, disponer de un procedimiento probado de recuperación y respaldo, y fijar el alcance de soporte para los módulos que aún guardan datos por navegador.
