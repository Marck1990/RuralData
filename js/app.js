// Carga los datos principales del dashboard de RuralData.

let datosRotativosCabecera = [];
let indiceDatoRotativo = 0;

alCargarVistaPrivada(function () {
  inicializarMenuLateral();
  inicializarFotoPerfil();
  inicializarDatosVivosCabecera();
  inicializarResumenDashboard();
});

// El menú no depende del lock ni de la disponibilidad de los datos productivos.
function inicializarResumenDashboard() {
  document.addEventListener('ruraldata:datos', refrescarResumenDashboard);
  document.addEventListener('ruraldata:lista', refrescarResumenDashboard);
  window.addEventListener('pageshow', refrescarResumenDashboard);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refrescarResumenDashboard();
  });
  window.addEventListener('storage', event => {
    if (!obtenerSesion()?.autenticacionMvp) return;
    const espacio = obtenerEstablecimientoActivo();
    const claves = [
      obtenerClavePorEstablecimiento(STORAGE_KEYS.sanidad),
      obtenerClavePorEstablecimiento(STORAGE_KEYS.reproduccion),
      'ruraldata_mvp_v1_' + espacio
    ];
    if (claves.includes(event.key)) refrescarResumenDashboard();
  });
  refrescarResumenDashboard();
}

function refrescarResumenDashboard() {
  if (!window.RuralDataMvp || !obtenerSesion()?.autenticacionMvp) return;
  actualizarDashboard();
}

// Actualiza los números, bienvenida y gráficas del inicio.
function actualizarDashboard() {
  const animales = obtenerAnimales();
  const sanidad = obtenerSanidad();
  const reproduccion = obtenerReproduccion();
  const sesion = obtenerSesion();

  mostrarBienvenida(sesion);

  actualizarTexto("totalAnimales", animales.length);
  actualizarTexto("totalSanidad", sanidad.length);
  actualizarTexto("totalPariciones", calcularProximasPariciones(reproduccion));
  actualizarTexto("totalAlertas", calcularAlertasPendientes(sanidad, reproduccion));

  crearGraficaBarras("graficaCategorias", contarPorCampo(animales, "categoria"));
  crearGraficaBarras("graficaControles", contarPorCampo(sanidad, "tipoControl"));
  crearGraficaBarras("graficaReproduccion", contarPorCampo(reproduccion, "estadoReproductivo"));
}

// Muestra el nombre del usuario activo en la cabecera.
function mostrarBienvenida(sesion) {
  const tituloBienvenida = document.getElementById("tituloBienvenida");

  if (!tituloBienvenida || !sesion) return;

  tituloBienvenida.textContent = "Bienvenido, " + sesion.nombre + " a RuralData";
}

// Cambia el texto de un elemento si existe.
function actualizarTexto(idElemento, valor) {
  const elemento = document.getElementById(idElemento);

  if (!elemento) return;

  elemento.textContent = valor;
}

// Inicializa día, hora, luna y dato rotativo en celular.
function inicializarDatosVivosCabecera() {
  actualizarDatosVivosCabecera();
  actualizarDatoRotativoMobile();

  setInterval(function () {
    actualizarDatosVivosCabecera();
  }, 1000);

  setInterval(function () {
    actualizarDatoRotativoMobile();
  }, 3000);
}

// Actualiza los datos visibles de la cabecera.
function actualizarDatosVivosCabecera() {
  const ahora = new Date();

  const diaTexto = obtenerDiaTexto(ahora);
  const horaTexto = obtenerHoraTexto(ahora);
  const lunaTexto = obtenerFaseLunar(ahora);

  actualizarTexto("infoDia", diaTexto);
  actualizarTexto("infoHora", horaTexto);
  actualizarTexto("infoLuna", lunaTexto);

  datosRotativosCabecera = [
    "Día · " + diaTexto,
    "Hora · " + horaTexto,
    "Luna · " + lunaTexto
  ];
}

// Actualiza el dato rotativo solo para celular.
function actualizarDatoRotativoMobile() {
  const contenedor = document.getElementById("infoRotativaMobile");

  if (!contenedor || datosRotativosCabecera.length === 0) return;

  contenedor.classList.remove("animar");

  void contenedor.offsetWidth;

  contenedor.textContent = datosRotativosCabecera[indiceDatoRotativo];
  contenedor.classList.add("animar");

  indiceDatoRotativo++;

  if (indiceDatoRotativo >= datosRotativosCabecera.length) {
    indiceDatoRotativo = 0;
  }
}

// Devuelve el día actual en formato legible.
function obtenerDiaTexto(fecha) {
  const opciones = {
    weekday: "long",
    day: "2-digit",
    month: "long"
  };

  let texto = fecha.toLocaleDateString("es-UY", opciones);

  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

// Devuelve la hora actual.
function obtenerHoraTexto(fecha) {
  return fecha.toLocaleTimeString("es-UY", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

// Calcula una fase lunar aproximada.
function obtenerFaseLunar(fecha) {
  const lunaNuevaReferencia = new Date("2000-01-06T18:14:00Z");
  const cicloLunar = 29.53058867;

  const diferenciaTiempo = fecha.getTime() - lunaNuevaReferencia.getTime();
  const diasPasados = diferenciaTiempo / (1000 * 60 * 60 * 24);

  let fase = (diasPasados % cicloLunar) / cicloLunar;

  if (fase < 0) {
    fase = fase + 1;
  }

  if (fase < 0.03 || fase > 0.97) {
    return "Luna nueva";
  }

  if (fase < 0.22) {
    return "Luna creciente";
  }

  if (fase < 0.28) {
    return "Cuarto creciente";
  }

  if (fase < 0.47) {
    return "Gibosa creciente";
  }

  if (fase < 0.53) {
    return "Luna llena";
  }

  if (fase < 0.72) {
    return "Gibosa menguante";
  }

  if (fase < 0.78) {
    return "Cuarto menguante";
  }

  return "Luna menguante";
}

// Inicializa la carga de foto de perfil.
function inicializarFotoPerfil() {
  const inputFotoPerfil = document.getElementById("inputFotoPerfil");
  const fotoPerfilUsuario = document.getElementById("fotoPerfilUsuario");
  const iconoPerfilUsuario = document.getElementById("iconoPerfilUsuario");
  const sesion = obtenerSesion();

  if (!inputFotoPerfil || !fotoPerfilUsuario || !iconoPerfilUsuario || !sesion) {
    return;
  }

  cargarFotoPerfilGuardada(fotoPerfilUsuario, iconoPerfilUsuario);

  inputFotoPerfil.addEventListener("change", function () {
    const archivo = inputFotoPerfil.files[0];

    if (!archivo) return;

    if (!archivo.type.startsWith("image/")) {
      alert("Debe seleccionar una imagen.");
      inputFotoPerfil.value = "";
      return;
    }

    const lector = new FileReader();

    lector.onload = function (evento) {
      if (obtenerSesion() !== sesion) return;
      const imagenBase64 = evento.target.result;

      guardarFotoPerfil(imagenBase64);
      mostrarFotoPerfil(imagenBase64, fotoPerfilUsuario, iconoPerfilUsuario);
      cerrarMenuLateral();
    };

    lector.readAsDataURL(archivo);
  });
}

// Carga la foto guardada desde localStorage.
function cargarFotoPerfilGuardada(fotoPerfilUsuario, iconoPerfilUsuario) {
  const sesion = obtenerSesion();
  if (!sesion) return;
  const claveFoto = obtenerClaveFotoPerfil(sesion);
  const fotoGuardada = localStorage.getItem(claveFoto);

  if (!fotoGuardada) return;

  mostrarFotoPerfil(fotoGuardada, fotoPerfilUsuario, iconoPerfilUsuario);
}

// Guarda la foto de perfil por usuario.
function guardarFotoPerfil(imagenBase64) {
  const sesion = obtenerSesion();
  if (!sesion) return;
  const claveFoto = obtenerClaveFotoPerfil(sesion);

  localStorage.setItem(claveFoto, imagenBase64);
}

// Muestra la foto y oculta el icono.
function mostrarFotoPerfil(imagenBase64, fotoPerfilUsuario, iconoPerfilUsuario) {
  fotoPerfilUsuario.src = imagenBase64;
  fotoPerfilUsuario.classList.remove("d-none");
  iconoPerfilUsuario.classList.add("d-none");
}

// Devuelve una clave única para cada usuario.
function obtenerClaveFotoPerfil(sesion) {
  return "ruraldata_foto_perfil_" + sesion.id;
}

// Inicializa el menú lateral tipo drawer.
function inicializarMenuLateral() {
  const btnAbrir = document.getElementById("btnAbrirMenuLateral");
  const btnCerrar = document.getElementById("btnCerrarMenuLateral");
  const overlay = document.getElementById("overlayMenuLateral");
  const menu = document.getElementById("menuLateralRural");

  if (!menu || !overlay) return;

  if (btnAbrir) {
    btnAbrir.addEventListener("click", abrirMenuLateral);
  }

  if (btnCerrar) {
    btnCerrar.addEventListener("click", cerrarMenuLateral);
  }

  overlay.addEventListener("click", cerrarMenuLateral);

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      cerrarMenuLateral();
    }
  });

  inicializarGestosMenuLateral();
}

// Abre el menú lateral.
function abrirMenuLateral() {
  const overlay = document.getElementById("overlayMenuLateral");
  const menu = document.getElementById("menuLateralRural");

  if (!overlay || !menu) return;

  menu.classList.add("abierto");
  overlay.classList.add("activo");
  document.body.classList.add("menu-lateral-abierto");
}

// Cierra el menú lateral.
function cerrarMenuLateral() {
  const overlay = document.getElementById("overlayMenuLateral");
  const menu = document.getElementById("menuLateralRural");

  if (!overlay || !menu) return;

  menu.classList.remove("abierto");
  overlay.classList.remove("activo");
  document.body.classList.remove("menu-lateral-abierto");
}

// Permite abrir el menú deslizando desde el borde izquierdo.
function inicializarGestosMenuLateral() {
  let inicioX = 0;
  let inicioY = 0;
  let finX = 0;
  let finY = 0;
  let gestoDesdeBorde = false;

  document.addEventListener("touchstart", function (event) {
    if (!event.touches || event.touches.length === 0) return;

    inicioX = event.touches[0].clientX;
    inicioY = event.touches[0].clientY;
    gestoDesdeBorde = inicioX <= 28;
  });

  document.addEventListener("touchend", function (event) {
    if (!event.changedTouches || event.changedTouches.length === 0) return;

    finX = event.changedTouches[0].clientX;
    finY = event.changedTouches[0].clientY;

    const movimientoX = finX - inicioX;
    const movimientoY = Math.abs(finY - inicioY);

    const menu = document.getElementById("menuLateralRural");

    if (!menu) return;

    const menuAbierto = menu.classList.contains("abierto");

    if (gestoDesdeBorde && movimientoX > 75 && movimientoY < 90) {
      abrirMenuLateral();
    }

    if (menuAbierto && movimientoX < -75 && movimientoY < 90) {
      cerrarMenuLateral();
    }
  });
}

// Cuenta próximas pariciones según fecha estimada.
function calcularProximasPariciones(registros) {
  const hoy = obtenerFechaSinHoraDashboard(new Date());

  let cantidad = 0;

  for (let i = 0; i < registros.length; i++) {
    const registro = registros[i];

    if (!registro.fechaEstimadaParto) continue;

    const fechaParto = obtenerFechaDesdeISODashboard(registro.fechaEstimadaParto);

    if (fechaParto >= hoy) {
      cantidad++;
    }
  }

  return cantidad;
}

// Cuenta alertas por carencias vigentes y pariciones cercanas.
function calcularAlertasPendientes(sanidad, reproduccion) {
  const alertasCarencia = calcularAnimalesEnCarencia(sanidad);
  const alertasPariciones = calcularAlertasPariciones(reproduccion);

  return alertasCarencia + alertasPariciones;
}

// Cuenta animales únicos que siguen en carencia sanitaria.
function calcularAnimalesEnCarencia(sanidad) {
  const animalesEnCarencia = {};

  for (let i = 0; i < sanidad.length; i++) {
    const registro = sanidad[i];

    if (!registro.fechaLiberacion) continue;

    const estado = obtenerEstadoCarenciaDashboard(registro.fechaLiberacion);

    if (estado !== "En carencia") continue;

    const claveAnimal = obtenerClaveAnimalDashboard(registro);

    animalesEnCarencia[claveAnimal] = true;
  }

  return Object.keys(animalesEnCarencia).length;
}

// Devuelve una clave única para contar el animal.
function obtenerClaveAnimalDashboard(registro) {
  if (registro.animalId && registro.animalId.trim() !== "") {
    return registro.animalId;
  }

  if (registro.caravanaVisual && registro.caravanaVisual.trim() !== "") {
    return registro.caravanaVisual;
  }

  if (registro.codigoRFID && registro.codigoRFID.trim() !== "") {
    return registro.codigoRFID;
  }

  if (registro.identificacion && registro.identificacion.trim() !== "") {
    return registro.identificacion;
  }

  return registro.id;
}

// Devuelve En carencia o Liberado para el dashboard.
function obtenerEstadoCarenciaDashboard(fechaLiberacion) {
  const hoy = obtenerFechaSinHoraDashboard(new Date());
  const fecha = obtenerFechaDesdeISODashboard(fechaLiberacion);

  if (fecha > hoy) {
    return "En carencia";
  }

  return "Liberado";
}

// Convierte yyyy-mm-dd a Date local sin problemas de zona horaria.
function obtenerFechaDesdeISODashboard(fechaISO) {
  const partes = fechaISO.split("-");

  const anio = Number(partes[0]);
  const mes = Number(partes[1]) - 1;
  const dia = Number(partes[2]);

  return new Date(anio, mes, dia);
}

// Devuelve una fecha sin hora.
function obtenerFechaSinHoraDashboard(fecha) {
  return new Date(
    fecha.getFullYear(),
    fecha.getMonth(),
    fecha.getDate()
  );
}

// Cuenta pariciones cercanas o vencidas.
function calcularAlertasPariciones(reproduccion) {
  const hoy = obtenerFechaSinHoraDashboard(new Date());

  let alertas = 0;

  for (let i = 0; i < reproduccion.length; i++) {
    const registro = reproduccion[i];

    if (!registro.fechaEstimadaParto) continue;

    const fechaParto = obtenerFechaDesdeISODashboard(registro.fechaEstimadaParto);

    const diferenciaTiempo = fechaParto.getTime() - hoy.getTime();
    const diasRestantes = Math.ceil(diferenciaTiempo / (1000 * 60 * 60 * 24));
    const diasAviso = Number(registro.diasAviso) || 15;

    if (diasRestantes <= diasAviso) {
      alertas++;
    }
  }

  return alertas;
}

// Cuenta registros agrupados por un campo.
function contarPorCampo(lista, campo) {
  const resultado = Object.create(null);

  for (let i = 0; i < lista.length; i++) {
    let valor = String(lista[i][campo] ?? "");

    if (!valor || valor.trim() === "") {
      valor = "Sin dato";
    }

    if (!resultado[valor]) {
      resultado[valor] = 0;
    }

    resultado[valor]++;
  }

  return resultado;
}

// Crea una gráfica simple de barras adaptable al celular.
function crearGraficaBarras(idContenedor, datos) {
  const contenedor = document.getElementById(idContenedor);

  if (!contenedor) return;

  contenedor.innerHTML = "";

  const claves = Object.keys(datos);

  if (claves.length === 0) {
    contenedor.innerHTML = `
      <div class="app-rural-chart-empty">
        Todavía no hay datos para mostrar.
      </div>
    `;
    return;
  }

  let total = 0;

  for (let i = 0; i < claves.length; i++) {
    total += datos[claves[i]];
  }

  for (let i = 0; i < claves.length; i++) {
    const nombre = claves[i];
    const cantidad = datos[nombre];
    const porcentaje = Math.round((cantidad * 100) / total);

    const fila = document.createElement("div");
    fila.className = "app-rural-chart-row";

    const info = document.createElement("div");
    info.className = "app-rural-chart-info";
    const etiqueta = document.createElement("span");
    etiqueta.textContent = nombre;
    const proporcion = document.createElement("span");
    proporcion.textContent = `${cantidad} · ${porcentaje}%`;
    info.appendChild(etiqueta);
    info.appendChild(proporcion);
    const barra = document.createElement("div");
    barra.className = "app-rural-chart-bar";
    const relleno = document.createElement("div");
    relleno.className = "app-rural-chart-fill";
    if (relleno.style) relleno.style.width = porcentaje + "%";
    barra.appendChild(relleno);
    fila.appendChild(info);
    fila.appendChild(barra);
    contenedor.appendChild(fila);
  }
}

// Registro del service worker para funcionamiento PWA.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("service-worker.js")
    .then(function () {
      console.log("Service Worker registrado");
    })
    .catch(function (error) {
      console.log("Error al registrar Service Worker", error);
    });
}
