// Cuentas independientes de productores y acceso local de la sesión activa.

let cierreRemotoEnCurso;
let verificacionSesion;
let cierreSinMarcador;
const canalSesion = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ruraldata-sesion-v3') : null;

function paginaPublicaSesion() {
  return /\/(login|registro-usuario)\.html$/.test(window.location.pathname);
}

function ocultarVistaPrivada(oculta) {
  document.body.hidden = oculta;
  document.body.inert = oculta;
  if (oculta) document.body.style?.setProperty('display', 'none', 'important');
  else document.body.style?.removeProperty('display');
}

if (document.body && !paginaPublicaSesion()) ocultarVistaPrivada(true);

document.addEventListener("DOMContentLoaded", () => {
  const formLogin = document.getElementById("formLogin");
  const formRegistroUsuario = document.getElementById("formRegistroUsuario");

  if (formLogin) {
    formLogin.addEventListener("submit", iniciarSesion);
    void conBloqueoSesionRemota(finalizarCierreRemoto);
    window.addEventListener("online", () => { void conBloqueoSesionRemota(finalizarCierreRemoto); });
  }

  if (formRegistroUsuario) {
    formRegistroUsuario.addEventListener("submit", registrarUsuario);
  }

  if (!paginaPublicaSesion()) void verificarSesionActual().then(verificada => {
    if (!verificada || !obtenerSesion()) {
      window.location.replace(obtenerRutaLogin());
      return;
    }
    mostrarUsuarioActivo();
    aplicarAnimacionEntradaDashboard();
    document.getElementById("btnCerrarSesion")?.addEventListener("click", cerrarSesion);
    ocultarVistaPrivada(false);
  });
});

function perfilValido(perfil) {
  return perfil?.autenticacionMvp === true &&
    typeof perfil.id === 'string' && perfil.id &&
    typeof perfil.establecimientoId === 'string' && perfil.establecimientoId;
}

function verificarSesionActual() {
  if (obtenerSesion()) return Promise.resolve(true);
  // Una autenticación explícita habilita esta pestaña. Cada documento confirma
  // el ámbito con el servidor antes de usarlo para abrir la caché.
  verificacionSesion ??= (async () => {
    try {
      if (paginaPublicaSesion() || cierrePendiente() || window.opener) return false;
      const contexto = JSON.parse(sessionStorage.getItem(STORAGE_KEYS.sesion) || 'null');
      if (!contexto?.revision?.startsWith('s-') || contexto.revision !== leerRevisionSesion() ||
          window.name !== PREFIJO_PESTANA_SESION + contexto.revision ||
          !perfilValido(contexto)) return false;
      const respuesta = await fetch('/api/sesion', {
        credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000),
        headers:{'X-RuralData-Usuario':contexto.id,'X-RuralData-Establecimiento':contexto.establecimientoId}
      });
      if (!respuesta.ok) {
        if ([401,403].includes(respuesta.status)) cerrarSesionLocal();
        return false;
      }
      const {ok,perfil} = await respuesta.json();
      if (!ok || !perfilValido(perfil) || perfil.id !== contexto.id ||
          perfil.establecimientoId !== contexto.establecimientoId ||
          cierrePendiente() || contexto.revision !== leerRevisionSesion() ||
          window.name !== PREFIJO_PESTANA_SESION + contexto.revision) return false;
      revisionSesion = contexto.revision;
      sesionVerificada = Object.freeze(perfil);
      return true;
    } catch { return false; }
  })();
  return verificacionSesion;
}

function escribirRevisionSesion(revision, duracion) {
  try {
    document.cookie = COOKIE_CONTEXTO_SESION + '=' + (revision || '') +
      '; Path=/; Secure; SameSite=Strict; Max-Age=' + duracion;
    return leerRevisionSesion() === revision;
  } catch { return false; }
}

async function iniciarSesion(event) {
  event.preventDefault();
  const mensaje=document.getElementById('mensajeLogin');
  const boton=document.getElementById('btnIngresarLogin');
  if (boton.disabled) return;
  boton.disabled=true;
  try {
    await conBloqueoSesionRemota(async () => {
      if (!await finalizarCierreRemoto()) throw new Error('La sesión local está cerrada. Conectate para finalizar el cierre anterior e iniciar sesión.');
      const response=await fetch('/api/sesion',{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({email:document.getElementById('usuario').value.trim(),password:document.getElementById('password').value}),
        signal:AbortSignal.timeout(15000)});
      const datos=await response.json();
      if(!response.ok || !datos.ok)throw new Error(datos.error || 'No se pudo iniciar sesión');
      if (cierrePendiente()) throw new Error('Se solicitó cerrar la sesión. Volvé a iniciar sesión.');
      const {perfil} = datos;
      if (!perfilValido(perfil)) throw new Error('El servicio no confirmó la cuenta.');
      const revocada = leerRevisionSesion();
      const revision = 's-' + crypto.randomUUID();
      canalSesion?.postMessage({revocada});
      if (!escribirRevisionSesion(revision, 43200)) {
        cerrarSesionLocal();
        throw new Error('El navegador no pudo habilitar esta sesión. Verificá que permita cookies.');
      }
      sessionStorage.setItem(STORAGE_KEYS.sesion, JSON.stringify({
        id:perfil.id,establecimientoId:perfil.establecimientoId,autenticacionMvp:true,revision
      }));
      window.name = PREFIJO_PESTANA_SESION + revision;
      revisionSesion = revision;
      sesionVerificada = Object.freeze(perfil);
      if (window.opener) window.opener = null;
    });
    document.getElementById('password').value='';
    mostrarTransicionLogin(()=>{window.location.href='index.html';});
  } catch(error) {
    mensaje.textContent=error.message;
  } finally {boton.disabled=false;}
}

function mostrarTransicionLogin(callback) {
  const transicion = document.getElementById("transicionLogin");
  const video = document.getElementById("videoTransicionLogin");

  if (!transicion) {
    callback();
    return;
  }

  transicion.classList.add("activo");

  let yaRedirigio = false;

  function continuar() {
    if (yaRedirigio) return;

    yaRedirigio = true;

    /*
      Marcamos que el dashboard debe entrar con animación.
      Esto se lee al cargar index.html.
    */
    sessionStorage.setItem("ruraldata_animar_dashboard", "true");

    /*
      No apagamos la transición antes de cambiar de página.
      Así evitamos que se vea otra vez el login antes del dashboard.
    */
    callback();
  }

  if (video) {
    video.currentTime = 0;

    const promesaVideo = video.play();

    if (promesaVideo && promesaVideo.catch) {
      promesaVideo.catch(function () {
        setTimeout(continuar, 2500);
      });
    }

    video.onended = function () {
      continuar();
    };

    setTimeout(function () {
      continuar();
    }, 5200);

    return;
  }

  setTimeout(continuar, 2800);
}




async function registrarUsuario(event) {
  event.preventDefault();
  const mensaje=document.getElementById('mensajeRegistroUsuario');
  const boton=document.getElementById('btnRegistrarProductor');
  if (boton.disabled) return;
  boton.disabled=true;
  try {
    const respuesta=await fetch('/api/registro',{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(15000),
      body:JSON.stringify({nombre:document.getElementById('nombreRegistro').value.trim(),
        email:document.getElementById('usuarioRegistro').value.trim(),
        nombreEstablecimiento:document.getElementById('establecimientoRegistro').value.trim(),
        password:document.getElementById('passwordRegistro').value})});
    const datos=await respuesta.json();if(!respuesta.ok || !datos.ok)throw new Error(datos.error || 'No se pudo registrar');
    document.getElementById('passwordRegistro').value='';
    mensaje.textContent='Productor registrado. Ya podés iniciar sesión.';
  }catch(error){mensaje.textContent=error.message;}
  finally{boton.disabled=false;}
}

function mostrarUsuarioActivo() {
  const sesion = obtenerSesion();
  const contenedor = document.getElementById("usuarioActivo");

  if (!sesion?.autenticacionMvp || !contenedor) return;

  const ruta = window.location.pathname;
  const esPaginaInterna = ruta.includes("/pages/");

  if (esPaginaInterna) {
    contenedor.innerHTML = `
    <div class="widget-accion-ruraldata">

      <div class="widget-accion-ruraldata-fijos">

        <div class="widget-accion-ruraldata-dato">
          <span>Día</span>
          <strong id="accionInfoDia">Cargando...</strong>
        </div>

        <div class="widget-accion-ruraldata-dato">
          <span>Clima</span>
          <strong id="accionInfoClima">Sin conexión</strong>
        </div>

      </div>

      <div class="widget-accion-ruraldata-rotativo">
        <span id="accionRotativoTitulo">Hora</span>
        <strong id="accionRotativoValor">--:--</strong>
      </div>

      <span id="accionInfoHora" class="d-none">--:--</span>
      <span id="accionInfoTemp" class="d-none">--°C</span>
      <span id="accionInfoLuna" class="d-none">Calculando...</span>

    </div>
  `;

    inicializarWidgetAccionRuralData();
    return;
  }

  contenedor.innerHTML = `
    <div class="app-rural-user-card">

      <div class="app-rural-user-card-info">
        <strong>${escaparTextoMvp(sesion.nombre || "Productor")}</strong>
        <span>Cuenta del productor</span>
      </div>

      <div class="app-rural-user-card-live">

        <div class="app-rural-live-desktop">

          <article class="app-rural-live-card">
            <i class="bi bi-calendar3"></i>

            <div>
              <span>Día</span>
              <strong id="infoDia">Cargando...</strong>
            </div>
          </article>

          <article class="app-rural-live-card">
            <i class="bi bi-clock"></i>

            <div>
              <span>Hora</span>
              <strong id="infoHora">--:--</strong>
            </div>
          </article>

          <article class="app-rural-live-card">
            <i class="bi bi-moon-stars"></i>

            <div>
              <span>Luna</span>
              <strong id="infoLuna">Calculando...</strong>
            </div>
          </article>

        </div>

        <div class="app-rural-live-mobile">
          <div id="infoRotativaMobile" class="app-rural-live-mobile-card">
            Cargando datos...
          </div>
        </div>

      </div>

    </div>
  `;
}




// Widget compacto para páginas internas de RuralData.
// Queda preparado para conectar clima/temperatura con Capacitor más adelante.

let indiceWidgetAccionRotativo = 0;

function inicializarWidgetAccionRuralData() {
  actualizarWidgetAccionRuralData();
  actualizarRotativoWidgetAccion();

  setInterval(function () {
    actualizarWidgetAccionRuralData();
  }, 1000);

  setInterval(function () {
    indiceWidgetAccionRotativo++;

    if (indiceWidgetAccionRotativo > 2) {
      indiceWidgetAccionRotativo = 0;
    }

    actualizarRotativoWidgetAccion();
  }, 3500);
}

function actualizarWidgetAccionRuralData() {
  const ahora = new Date();

  const dia = obtenerDiaCortoWidgetAccion(ahora);
  const hora = obtenerHoraWidgetAccion(ahora);
  const luna = obtenerFaseLunarWidgetAccion(ahora);

  const clima = "Sin conexión";
  const temperatura = "--°C";

  actualizarTextoWidgetAccion("accionInfoDia", dia);
  actualizarTextoWidgetAccion("accionInfoClima", clima);
  actualizarTextoWidgetAccion("accionInfoHora", hora);
  actualizarTextoWidgetAccion("accionInfoTemp", temperatura);
  actualizarTextoWidgetAccion("accionInfoLuna", luna);
}


function actualizarRotativoWidgetAccion() {
  const titulo = document.getElementById("accionRotativoTitulo");
  const valor = document.getElementById("accionRotativoValor");

  if (!titulo || !valor) return;

  const hora = document.getElementById("accionInfoHora");
  const temp = document.getElementById("accionInfoTemp");
  const luna = document.getElementById("accionInfoLuna");

  const datos = [
    {
      titulo: "Hora",
      valor: hora ? hora.textContent : "--:--"
    },
    {
      titulo: "Temp",
      valor: temp ? temp.textContent : "--°C"
    },
    {
      titulo: "Luna",
      valor: luna ? luna.textContent : "Calculando..."
    }
  ];

  const datoActual = datos[indiceWidgetAccionRotativo];

  titulo.textContent = datoActual.titulo;
  valor.textContent = datoActual.valor;

  valor.classList.remove("animar-widget-accion");

  setTimeout(function () {
    valor.classList.add("animar-widget-accion");
  }, 20);
}

function actualizarTextoWidgetAccion(idElemento, valor) {
  const elemento = document.getElementById(idElemento);

  if (!elemento) return;

  elemento.textContent = valor;
}

function obtenerDiaCortoWidgetAccion(fecha) {
  const dias = ["D", "L", "M", "M", "J", "V", "S"];
  const meses = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "setiembre",
    "octubre",
    "noviembre",
    "diciembre"
  ];

  const diaSemana = dias[fecha.getDay()];
  const diaMes = fecha.getDate();
  const mes = meses[fecha.getMonth()];

  return diaSemana + "/" + diaMes + "/" + mes;
}

function obtenerHoraWidgetAccion(fecha) {
  return fecha.toLocaleTimeString("es-UY", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function obtenerFaseLunarWidgetAccion(fecha) {
  const lunaNuevaReferencia = new Date("2000-01-06T18:14:00Z");
  const cicloLunar = 29.53058867;

  const diferenciaTiempo = fecha.getTime() - lunaNuevaReferencia.getTime();
  const diasPasados = diferenciaTiempo / (1000 * 60 * 60 * 24);

  let fase = (diasPasados % cicloLunar) / cicloLunar;

  if (fase < 0) {
    fase = fase + 1;
  }

  if (fase < 0.03 || fase > 0.97) return "Luna nueva";
  if (fase < 0.22) return "Luna creciente";
  if (fase < 0.28) return "Cuarto creciente";
  if (fase < 0.47) return "Gibosa creciente";
  if (fase < 0.53) return "Luna llena";
  if (fase < 0.72) return "Gibosa menguante";
  if (fase < 0.78) return "Cuarto menguante";

  return "Luna menguante";
}



function cerrarSesion() {
  if (!obtenerSesion()) {
    vencioContextoSesion();
    return;
  }
  const revocada = revisionSesion;
  cerrarSesionLocal();
  ocultarVistaPrivada(true);

  const cierre = 'c-' + crypto.randomUUID();
  const cookieGuardada = escribirRevisionSesion(cierre, 43200);
  try { localStorage.setItem(STORAGE_KEYS.cierreRemoto, cierre); }
  catch { /* La revisión de cierre en la cookie no consume cuota de localStorage. */ }
  if (!cookieGuardada && !leerMarcadorCierre()) cierreSinMarcador = cierre;
  canalSesion?.postMessage({revocada});
  if (cierreSinMarcador) {
    // Mantener la vista cerrada y retener aquí el reintento si ambos soportes fallan.
    void recuperarCierreSinMarcador();
  } else {
    window.location.replace(obtenerRutaLogin());
  }
}

function vencioContextoSesion(event) {
  if (!sesionVerificada || (event?.data?.revocada !== revisionSesion && obtenerSesion())) return;
  cerrarSesionLocal();
  if (!paginaPublicaSesion()) {
    ocultarVistaPrivada(true);
    window.location.replace(obtenerRutaLogin());
  }
}

window.addEventListener?.('storage', vencioContextoSesion);
window.addEventListener?.('focus', vencioContextoSesion);
document.addEventListener('visibilitychange', vencioContextoSesion);
if (canalSesion) canalSesion.onmessage = vencioContextoSesion;

async function recuperarCierreSinMarcador() {
  if (!cierreSinMarcador) return;
  if (await conBloqueoSesionRemota(finalizarCierreRemoto)) window.location.replace(obtenerRutaLogin());
}
window.addEventListener?.('online', recuperarCierreSinMarcador);

function conBloqueoSesionRemota(fn) {
  return navigator.locks ? navigator.locks.request('ruraldata-sesion-remota', {}, fn) : fn();
}

function cierrePendiente() {
  const revision = leerRevisionSesion();
  return leerMarcadorCierre() || (revision?.startsWith('c-') ? revision : cierreSinMarcador);
}

function finalizarCierreRemoto() {
  const cierre = cierrePendiente();
  if (!cierre) return Promise.resolve(true);
  if (!cierreRemotoEnCurso) {
    cierreRemotoEnCurso = fetch('/api/sesion', {
      method:'DELETE',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)
    }).then(response => {
      if (!response.ok && response.status !== 401) return false;
      if (leerMarcadorCierre() === cierre) localStorage.removeItem(STORAGE_KEYS.cierreRemoto);
      if (leerRevisionSesion() === cierre) escribirRevisionSesion(null, 0);
      if (cierreSinMarcador === cierre) cierreSinMarcador = undefined;
      return !cierrePendiente();
    }).catch(() => false).finally(() => { cierreRemotoEnCurso = undefined; });
  }
  return cierreRemotoEnCurso;
}

function obtenerRutaLogin() {
  const estaEnPages = window.location.pathname.includes("/pages/");
  return estaEnPages ? "../login.html" : "login.html";
}

function aplicarAnimacionEntradaDashboard() {
  const debeAnimar = sessionStorage.getItem("ruraldata_animar_dashboard");

  if (debeAnimar !== "true") return;

  sessionStorage.removeItem("ruraldata_animar_dashboard");

  document.body.classList.add("dashboard-entrada-activa");

  setTimeout(function () {
    document.body.classList.remove("dashboard-entrada-activa");
  }, 1400);
}


// Inserta la lengüeta superior de RuralData en pantallas internas.
function insertarLenguetaInternaRuralData() {
  const body = document.body;

  if (!body) return;

  const esLogin = body.classList.contains("login-rural-body");
  const esDashboard = body.classList.contains("app-rural-body");

  if (esLogin || esDashboard) return;

  const yaExiste = document.getElementById("lenguetaInternaRuralData");

  if (yaExiste) return;

  const lengueta = document.createElement("header");
  lengueta.id = "lenguetaInternaRuralData";
  lengueta.className = "lengueta-interna-ruraldata";

  lengueta.innerHTML = `
    <div class="lengueta-interna-ruraldata-acciones">
      <a
        href="../index.html"
        class="lengueta-interna-ruraldata-btn"
        aria-label="Volver al inicio"
      >
        <i class="bi bi-house-door"></i>
      </a>
    </div>

    <div class="lengueta-interna-ruraldata-logo-wrap">
      <img
        src="../assets/img/logo-ruraldata.webp"
        alt="RuralData"
        class="lengueta-interna-ruraldata-logo"
      />
    </div>

    <div class="lengueta-interna-ruraldata-espacio"></div>
  `;

  body.insertBefore(lengueta, body.firstChild);
}



// Inicializa transiciones laterales entre dashboard y pantallas internas.
let transicionRuralDataEnCurso = false;

function inicializarTransicionesRuralData() {
  const body = document.body;

  if (!body) return;

  if (body.classList.contains("login-rural-body")) {
    return;
  }

  aplicarEntradaTransicionRuralData();

  document.addEventListener("click", function (event) {
    const enlace = event.target.closest("a");

    if (!enlace) return;

    if (!enlaceEsNavegacionInternaRuralData(enlace)) {
      return;
    }

    if (transicionRuralDataEnCurso) {
      return;
    }

    event.preventDefault();

    transicionRuralDataEnCurso = true;

    sessionStorage.setItem("ruraldata_transicion_slide", "true");

    animarAccionMenuLateralRuralData(enlace);

    document.body.classList.add("transicion-salida-ruraldata");

    setTimeout(function () {
      window.location.href = enlace.href;
    }, 260);
  });
}

// Aplica animación al entrar a una nueva pantalla.
function aplicarEntradaTransicionRuralData() {
  const debeAnimar = sessionStorage.getItem("ruraldata_transicion_slide");

  if (debeAnimar !== "true") {
    return;
  }

  sessionStorage.removeItem("ruraldata_transicion_slide");

  document.body.classList.add("transicion-entrada-ruraldata");

  setTimeout(function () {
    document.body.classList.remove("transicion-entrada-ruraldata");
  }, 420);
}

// Revisa si el link pertenece a la app y puede tener transición.
function enlaceEsNavegacionInternaRuralData(enlace) {
  const href = enlace.getAttribute("href");

  if (!href) return false;
  if (href === "#") return false;
  if (href.startsWith("#")) return false;
  if (href.startsWith("mailto:")) return false;
  if (href.startsWith("tel:")) return false;
  if (href.startsWith("javascript:")) return false;

  if (enlace.target && enlace.target !== "_self") return false;
  if (enlace.hasAttribute("download")) return false;
  if (enlace.classList.contains("sin-transicion")) return false;

  const urlDestino = new URL(enlace.href, window.location.href);

  if (urlDestino.origin !== window.location.origin) {
    return false;
  }

  if (
    urlDestino.pathname === window.location.pathname &&
    urlDestino.hash !== ""
  ) {
    return false;
  }

  return true;
}



// Anima la acción seleccionada del menú lateral antes de cambiar de pantalla.
function animarAccionMenuLateralRuralData(enlace) {
  if (!enlace) return;

  const menuLateral = enlace.closest("aside");

  if (!menuLateral) return;

  enlace.classList.add("accion-menu-lateral-saliendo");
  menuLateral.classList.add("menu-lateral-en-transicion");
}



document.addEventListener("DOMContentLoaded", function () {
  insertarLenguetaInternaRuralData();
  inicializarTransicionesRuralData();
});
