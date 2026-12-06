# Validación de RuralData 1.0 antes del piloto

## Acta de producción del 6 de diciembre de 2026

Vercel muestra `e39b626` de `mvp/ruraldata-1-persistencia` como el despliegue activo y listo en Production. Marcos confirmó que `erickmarck/ruraldata` quedó en la versión 7, con integridad y checksums verificados y con los cinco animales históricos y el establecimiento original conservados. El alcance actual es de pruebas personales no comerciales, con Vercel Hobby y Turso Free.

### Recorrido realizado por Marcos con datos sintéticos

| Función | Resultado informado |
| --- | --- |
| Registro y sesión | Dos cuentas de prueba registradas. La primera inició en Las Toscas con inventario vacío. El acceso funcionó en computadora y celular y la interfaz mostró los datos separados por cuenta. |
| Animales | Altas manuales de `12345678` y `87654321`, alta con conexión interrumpida de `11223344` y alta por TXT de `00112233`. Marcos confirmó la persistencia del primer animal en Turso y vio los cuatro desde el celular. |
| Pesajes y Sanidad | Para `12345678`, pesaje de 450 kg del 06/12/2026, ingresado en computadora y recuperado en celular. Tratamiento ficticio de vacunación del 06/12/2026, con 15 días de carencia y liberación el 21/12/2026, recuperado en otro dispositivo. |
| Aptitud y Pre-TXT | `12345678` quedó NO APTO y `87654321`, APTO según los controles internos. Pre-TXT mantuvo visible al bloqueado con el motivo y la fecha. La descarga se habilitó después de retirarlo expresamente. |
| Lotes | El lote Prueba MVP bloqueó la incorporación en carencia y exportó al animal apto. Se observó temporalmente el aviso de aptitud no verificable. |
| Exportación general e importación TXT | La descarga abarcó los dos animales registrados en ese momento, incluido el de carencia, con las caravanas originales y una misma fecha y hora. La reimportación reconoció ambos sin duplicarlos. Una segunda importación permitió confirmar el alta de `00112233`, conservó sus ceros y preservó el tratamiento previo. |
| Interrupción de red | Con el formulario ya abierto, el celular guardó `11223344` en modo avión y dejó un pendiente. El menú pidió inicio de sesión. Tras reconectar y autenticarse, el pendiente volvió a cero y el animal apareció en computadora. |

En la revisión de solo lectura se observó el alta `00112233`, la carencia hasta el 21/12 y el estado «Datos sincronizados. Pendientes: 0» junto al enlace «Iniciar sesión». Pasaron 7 regresiones locales puntuales, con 0 fallos y sin migraciones. Cubren rechazo de API sin sesión, propiedades de la cookie, cierre, separación de colas, vencimiento sanitario en Lotes y dos casos de importación. [API](../tests/auth-api.test.mjs) · [Sesiones](../tests/sesiones-seguras.test.mjs) · [Lotes](../tests/lotes-embarque-seguridad.test.mjs) · [Importación TXT](../tests/importar-txt-seguridad.test.mjs)

### Observaciones y prioridad

| Observación | Causa y seguimiento |
| --- | --- |
| «Iniciar sesión» junto a datos sincronizados | Corrección menor. La barra agrega el enlace en todas las vistas privadas, independientemente del estado que obtiene de la sesión. [Barra de sincronización](../js/integracion-mvp.js#L155) |
| Filtros y pestañas con estilo nativo | Corrección menor. Las clases `.sanidad-tabs` y `.sanidad-tab` de las cuatro pantallas carecen de reglas en la hoja compartida. Se pueden unificar después del cierre de seguridad. [Ejemplo de filtros](../pages/listar-animales.html#L108) |
| «Clima: Sin conexión» | Corrección menor. La interfaz usa un literal fijo para clima. Ese indicador no mide la red ni la sincronización. [Indicador de clima](../js/auth.js#L342) |
| Una advertencia de Vercel | Seguimiento postergable. Durante la instalación, npm reportó `Unknown env config "cache-dir"` y advirtió sobre una próxima versión mayor. El build terminó correctamente. La procedencia de esa opción en el entorno de compilación queda sin confirmar. [Despliegue](https://vercel.com/marck1990s-projects/rural-data/bCZydWeafZ87FW8hjsbLkZiv6HHS) |
| Aptitud no verificable en Lotes | Bloqueo preventivo esperado si falta una verificación vigente. La lectura de Sanidad vence a los 60 segundos desde su inicio. El plazo es compatible con lo observado. También cuentan la ausencia de una confirmación reciente y las operaciones pendientes o en conflicto. Si el aviso reaparece con el animal apto, confirmar una lectura de Sanidad exitosa y vigente y revisar el lote sin pendientes antes de tratarlo como regresión. [Vigencia](../js/sincronizador-mvp.js#L64) · [Control de Lotes](../js/lotes-embarque.js#L679) |
| Ficha parcial de `00112233` | Alta mínima prevista al importar una lectura visual. La caravana conserva sus ceros, el RFID queda vacío, categoría y sexo quedan «Sin definir» y el resto de la ficha se completa a partir de datos del productor. Queda pendiente cotejar esos campos en la ficha existente de la cuenta de prueba. [Alta desde TXT](../js/importar-txt.js#L369) |

### Control mínimo antes del cierre técnico

1. En un perfil limpio, enviar únicamente `GET` sin sesión a `/api/sesion`, `/api/animales`, `/api/pesajes`, `/api/sanidad` y `/api/test-db`. Esperar `401`, `Cache-Control: no-store` y ninguna información de cuentas o inventarios en la respuesta. [Regresión de API](../tests/auth-api.test.mjs#L26)
2. Usar dos perfiles separados con las cuentas sintéticas A y B ya autenticadas y sin colas por sincronizar. Revisar por `GET` la identidad de la sesión y las listas de animales, pesajes y Sanidad. Confirmar que A ve sus registros y B solo ve los suyos, o listas vacías según el inventario de B. Si se comprueba el rechazo de un ámbito explícito, limitar la consulta al otro establecimiento sintético autorizado y esperar `403` sin registros. Registrar la ruta, el estado, la cabecera de caché y el resultado de pertenencia. [Control de ámbito](../server/auth.js#L58) · [Regresiones de productores](../tests/productores.test.mjs)
3. Verificar únicamente los atributos `Secure`, `HttpOnly`, `SameSite=Strict` y `Path=/` de la cookie de sesión. Revisar el HTML y los recursos públicos cargados para detectar una exposición de credenciales o datos privados. El acta conserva los atributos y el resultado, sin valores de cookies, tokens, correos, cuerpos completos ni archivos HAR. [Cookie de sesión](../server/auth.js#L36)
4. Reutilizar las regresiones aisladas de escritura cruzada, cierre normal y offline y conservación de colas. La comprobación en Production se limita a lecturas con sesiones existentes. Si falta una sesión o se quiere verificar cierre y reingreso en el HTTPS publicado, coordinarlo aparte con las mismas cuentas. El inicio de sesión registra intentos en la base. [Regresiones de productores](../tests/productores.test.mjs) · [Regresiones de sesiones](../tests/sesiones-seguras.test.mjs)

El cierre técnico queda sujeto al resultado de los controles de API, sesión y exposición de datos. Homologación SNIG, instalación PWA, sincronización de los módulos que hoy se guardan por navegador y habilitación comercial requieren validaciones aparte.

### Resultados del control de seguridad en producción

Las comprobaciones se efectuaron en `https://rural-data.vercel.app`, sobre el despliegue `e39b626`. Se usaron consultas `GET` y el cierre normal de sesión desde la interfaz.

| Control | Resultado en producción |
| --- | --- |
| Acceso sin sesión | `/api/sesion`, `/api/animales`, `/api/pesajes`, `/api/sanidad` y `/api/test-db` devolvieron `401`, `Cache-Control: no-store` y únicamente el error. |
| Cuenta sintética A | Una sesión ya abierta devolvió por API los 4 animales previstos, 1 pesaje y 1 tratamiento. El pesaje y el tratamiento referencian al animal sintético esperado de esa cuenta. |
| Cuenta sintética B | En una ventana de Chrome separada, `/api/sesion` confirmó la segunda cuenta con un establecimiento asignado. `/api/animales`, `/api/pesajes` y `/api/sanidad` devolvieron listas vacías, de acuerdo con su inventario. Los 4 animales, el pesaje y el tratamiento observados en A quedaron fuera de todas las respuestas de B. |
| Cookie de sesión | En Chrome, `__Host-ruraldata` tenía `Secure`, `HttpOnly`, `SameSite=Strict` y `Path=/`. Se verificaron solo los atributos. |
| Recursos públicos | Las 37 respuestas de texto del frontend coincidieron con `e39b626` tras normalizar saltos de línea. La revisión incluyó HTML, JavaScript, CSS, el manifiesto y el service worker. No se detectaron marcadores de credenciales ni datos de prueba en esas respuestas. |
| Acceso después del cierre | Con cero operaciones pendientes, se cerró la sesión B mediante «Salir». El panel se ocultó y Chrome volvió al ingreso. En el mismo perfil, los `GET` de sesión, animales, pesajes, Sanidad y diagnóstico devolvieron `401` con solo la respuesta de error. |

Las 7 regresiones locales ya aprobadas respaldan el rechazo sin sesión, las propiedades de la cookie, el cierre del cliente, la separación de pendientes y los casos funcionales descritos más arriba. La suite local anterior de productores cubre el rechazo de escrituras y referencias cruzadas. El cierre normal expiró la sesión del navegador. La revisión en producción se realizó sin escrituras de prueba ni cambios en los datos. [Regresiones de sesiones](../tests/sesiones-seguras.test.mjs) · [Regresión de productores](../tests/productores.test.mjs#L53)

El control de seguridad en producción quedó completado para las dos cuentas sintéticas. Los resultados no muestran bloqueantes de seguridad para el cierre técnico del MVP dentro del alcance verificado.

### Respaldo del trabajo en Git

Tras la autorización, incorporar en un commit operativo separado `docs/actualizacion-turso-ruraldata.md`, `scripts/migraciones-turso.mjs`, `tests/migraciones-turso.test.mjs` y `tests/migraciones-turso-destino.test.mjs`. Incluir este acta en un commit de documentación. Mantener los respaldos, tokens y auxiliares de ejecución locales fuera de Git. Integrar el MVP a `main` mediante un PR revisado cuando termine el control de seguridad y esté autorizada la publicación que podría disparar Vercel. El despliegue activo ya sirve el MVP validado. [Despliegues desde Git](https://vercel.com/docs/git)

## Alcance comprobable

La rama del MVP incluye una interfaz web, una API Node.js y un cliente libSQL para Turso. Animales, pesajes y Sanidad se sincronizan. Lotes, reproducción y el historial TXT se conservan en el navegador. La exportación general sigue el formato interno probado con Subir TXT. La aceptación del archivo por el SNIG requiere validación externa.

### Laboratorio local

- Usar Node.js 24 y datos sintéticos. La selección local previa a los ensayos de migración excluyó las pruebas que aplican migraciones. La suite completa requiere un entorno descartable autorizado para SQLite y libSQL.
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

## Cobertura local que requiere un esquema migrado

Estos 20 casos quedaron fuera de la primera ejecución local. Se completaron posteriormente en un entorno descartable, como parte de las 133 pruebas locales aprobadas informadas antes de actualizar Turso. Esta cobertura es local. El acta del 6 de diciembre registra por separado la evidencia en Production.

- **Migraciones (7).** Conservación de campos, IDs y relaciones. Rechazo de huérfanos y admisión de integrantes sin animal registrado. Contenido, IDs y referencias TXT. Detección de duplicados. Conflicto de edición y baja lógica. Detección de una migración alterada. Reversión de una migración fallida. [Suite](../tests/migraciones.test.mjs)
- **libSQL local (1).** Handlers sobre un archivo sintético con el cliente libSQL. [Suite](../tests/libsql-local.test.mjs)
- **API y autenticación (3).** Persistencia del inicio y cierre de sesión y del límite de acceso. Rechazo de un origen o establecimiento inválido. IDs, versiones, bajas y pertenencia de animales y pesajes. [Suite](../tests/auth-api.test.mjs)
- **Productores (6).** Alta de dos productores y establecimientos. Filtrado y rechazo de accesos cruzados. Manejo de cuentas históricas ambiguas y cambio de hash. Ámbito autenticado en las tablas productivas. Separación de la caché de los módulos originales. Conservación de pendientes cuando cambia la cookie y recuperación al reautenticar. [Suite](../tests/productores.test.mjs)
- **Sincronización (1).** Recarga, ediciones offline, sesión vencida y reautenticación con el mismo ID. [Suite](../tests/sincronizacion.test.mjs)
- **Sanidad entre dispositivos (1).** IDs, recibos, conflictos y bajas con separación entre productores. [Suite](../tests/sanidad-sincronizacion.test.mjs)
- **Compatibilidad histórica (1).** Conservación de correo y hash e inicio de sesión sin alterar IDs. [Suite](../tests/integral-original.test.mjs)

## Autorizaciones pendientes

Hace falta autorización separada para provisionar el entorno HTTPS, configurar sus secretos, revisar o aplicar cambios de esquema remoto, importar respaldos y conectar un proveedor de correo. La validación comercial requiere completar el piloto, disponer de un procedimiento probado de recuperación y respaldo, y fijar el alcance de soporte para los módulos que aún guardan datos por navegador.
