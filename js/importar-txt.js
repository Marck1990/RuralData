// Importación de TXT de caravaneo para RuralData.
// Lee líneas del tipo:
// [|RFID_COMPLETO|DDMMAAAA|HHMMSS|NRO_GUIA|.|.|.|.|.|.|.|.|.|.|]
//
// También permite:
// - detectar si el mismo TXT ya fue procesado antes
// - detectar caravanas duplicadas dentro del mismo TXT
// - ingresar todos los animales no registrados
// - ingresar manualmente uno por uno
// - eliminar animales de la importación

function crearResultadoImportacionTxt() {
  return { lineas: [], encontrados: [], noRegistrados: [], enCarencia: [], duplicados: [], invalidos: [], conflictos: [] };
}

const CARAVANA_CON_PREFIJO_TXT = /^A00000008580000\d{8}$/i;
let resultadoImportacionTxt = crearResultadoImportacionTxt();

document.addEventListener("DOMContentLoaded", function () {
  inicializarImportarTxt();
  inicializarDatosCabeceraImportarTxt();
});

function inicializarImportarTxt() {
  const btnProcesar = document.getElementById("btnProcesarTxtImportado");
  const archivo = document.getElementById("archivoTxtImportado");
  const btnTabEncontrados = document.getElementById("btnTabEncontradosImportar");
  const btnTabNoRegistrados = document.getElementById("btnTabNoRegistradosImportar");

  const btnNoIngresar = document.getElementById("btnNoIngresarAnimalesTxt");
  const btnIngresarTodos = document.getElementById("btnIngresarTodosAnimalesTxt");
  const btnIngresarManual = document.getElementById("btnIngresarManualAnimalesTxt");

  if (btnProcesar) {
    btnProcesar.addEventListener("click", procesarArchivoTxtImportado);
  }
  archivo?.addEventListener("change", function () {
    resultadoImportacionTxt = crearResultadoImportacionTxt();
    mostrarResultadosImportacionTxt();
    controlarPanelDecisionImportarTxt();
    mostrarMensajeImportarTxt("", "info");
  });

  if (btnTabEncontrados) {
    btnTabEncontrados.addEventListener("click", function () {
      cambiarTabImportarTxt("encontrados");
    });
  }

  if (btnTabNoRegistrados) {
    btnTabNoRegistrados.addEventListener("click", function () {
      cambiarTabImportarTxt("noRegistrados");
    });
  }

  if (btnNoIngresar) {
    btnNoIngresar.addEventListener("click", ocultarPanelDecisionImportarTxt);
  }

  if (btnIngresarTodos) {
    btnIngresarTodos.addEventListener("click", ingresarTodosLosAnimalesTxt);
  }

  if (btnIngresarManual) {
    btnIngresarManual.addEventListener("click", activarIngresoManualTxt);
  }

  mostrarResultadosImportacionTxt();
  controlarPanelDecisionImportarTxt();
}

// Procesa el archivo seleccionado.
function procesarArchivoTxtImportado() {
  const inputArchivo = document.getElementById("archivoTxtImportado");

  if (!inputArchivo || !inputArchivo.files || inputArchivo.files.length === 0) {
    mostrarMensajeImportarTxt("Debe seleccionar un archivo TXT.", "warning");
    return;
  }

  const archivo = inputArchivo.files[0];

  if (!archivo.name.toLowerCase().endsWith(".txt")) {
    mostrarMensajeImportarTxt("El archivo debe ser .txt.", "danger");
    return;
  }

  const lector = new FileReader();

  lector.onload = function (evento) {
    if (inputArchivo.files[0] !== archivo) return;
    const contenido = evento.target.result;
    const firmaArchivo = generarFirmaArchivoTxt(contenido);

    if (archivoYaFueProcesadoTxt(firmaArchivo)) {
      const confirmar = confirm(
        "Este TXT parece que ya fue procesado antes en este establecimiento. ¿Querés procesarlo nuevamente?"
      );

      if (!confirmar) {
        mostrarMensajeImportarTxt(
          "Importación cancelada para evitar duplicar datos.",
          "warning"
        );

        return;
      }
    }

    analizarContenidoTxtImportado(contenido, archivo.name, firmaArchivo);
  };

  lector.onerror = function () {
    if (inputArchivo.files[0] === archivo) mostrarMensajeImportarTxt("No se pudo leer el archivo.", "danger");
  };

  lector.readAsText(archivo);
}

// Analiza el contenido completo del TXT.
function analizarContenidoTxtImportado(contenido, nombreArchivo, firmaArchivo) {
  resultadoImportacionTxt = crearResultadoImportacionTxt();
  const resultado = resultadoImportacionTxt;
  const lineas = contenido.split(/\r?\n/);
  const carenciasActivas = obtenerCarenciasActivasImportarTxt();
  const animales = obtenerAnimales();
  const conflictosLocales = window.RuralDataMvp?.estadoIdentificaciones?.()?.conflictos;
  const codigosLeidos = new Set();
  const animalesEncontrados = new Set();
  const altasPorCaravana = new Map();

  for (let i = 0; i < lineas.length; i++) {
    const lineaOriginal = lineas[i].trim();

    if (lineaOriginal.length === 0) continue;

    const registro = parsearLineaTxtImportada(lineaOriginal, i + 1);
    resultado.lineas.push(registro);
    if (registro.motivo) {
      resultado.invalidos.push(registro);
      continue;
    }

    const codigo = normalizarTextoImportarTxt(registro.codigoCompleto);
    if (codigosLeidos.has(codigo)) {
      clasificarIncidenciaImportarTxt(registro, "duplicados", "Duplicado en TXT", "El identificador ya aparece en una lectura anterior.");
      continue;
    }
    codigosLeidos.add(codigo);

    const { animal, motivo } = resolverIdentificacionImportarTxt(registro, animales, conflictosLocales);
    if (motivo) {
      clasificarIncidenciaImportarTxt(registro, "conflictos", "Identificación en conflicto", motivo);
    } else if (animal) {
      const clave = obtenerClaveAnimalImportarTxt(animal);
      if (animalesEncontrados.has(clave)) {
        clasificarIncidenciaImportarTxt(registro, "duplicados", "Duplicado en TXT", "Otra lectura de este archivo identifica al mismo animal.");
      } else {
        animalesEncontrados.add(clave);
        moverRegistroAEncontrados(registro, animal, carenciasActivas);
      }
    } else {
      const caravana = registro.caravanaOchoDigitos;
      if (!altasPorCaravana.has(caravana)) altasPorCaravana.set(caravana, []);
      altasPorCaravana.get(caravana).push(registro);
    }
  }

  for (const registros of altasPorCaravana.values()) {
    if (registros.length === 1) {
      registros[0].estado = "No registrado";
      resultado.noRegistrados.push(registros[0]);
    } else {
      for (const registro of registros) {
        clasificarIncidenciaImportarTxt(registro, "conflictos", "Identificación en conflicto",
          "El TXT contiene identificadores distintos con los mismos últimos ocho dígitos. Revisá las lecturas antes de importar.");
      }
    }
  }

  guardarArchivoProcesadoTxt(nombreArchivo, firmaArchivo, resultado.lineas.length);
  mostrarResultadosImportacionTxt();
  controlarPanelDecisionImportarTxt();

  const validas = resultado.encontrados.length + resultado.noRegistrados.length;
  const incidencias = resumirIncidenciasImportarTxt();
  mostrarMensajeImportarTxt(
    `Líneas válidas: ${validas} (${resultado.encontrados.length} de animales registrados, ${resultado.noRegistrados.length} disponibles para alta).` + incidencias,
    incidencias || !validas ? "warning" : "success"
  );
}

// Parsea una línea del TXT.
function parsearLineaTxtImportada(lineaOriginal, numeroLinea) {
  let linea = lineaOriginal.trim();
  if (linea.startsWith("[|") && linea.endsWith("|]")) {
    linea = linea.slice(2, -2);
  } else if (linea.startsWith("|") && linea.endsWith("|")) {
    linea = linea.slice(1, -1);
  }

  const partes = linea.split("|");
  const estructuraValida = partes.length >= 4 && !/[\[\]]/.test(linea) && !linea.startsWith("|");
  const campos = estructuraValida ? partes.slice(0, 4).map(campo => campo.trim()) : [];
  const [codigoCompleto = "", fechaTxt = "", horaTxt = "", numeroGuia = ""] = campos;
  let motivo = "";
  if (!estructuraValida) {
    motivo = "Estructura inválida. Separá identificador, fecha, hora y guía con | y revisá el cierre de la línea.";
  } else if (!/^\d{8,}$/.test(codigoCompleto) && !CARAVANA_CON_PREFIJO_TXT.test(codigoCompleto)) {
    motivo = "Identificador inválido. Revisá el código de la lectura y sus ceros iniciales.";
  } else if (!esFechaLecturaValidaImportarTxt(fechaTxt)) {
    motivo = "Fecha inválida. Ingresá una fecha real en formato DDMMYYYY.";
  } else if (!/^(?:[01]\d|2[0-3])[0-5]\d[0-5]\d$/.test(horaTxt)) {
    motivo = "Hora inválida. Ingresá una hora real en formato HHMMSS.";
  } else if (!numeroGuia) {
    motivo = "Falta el campo de guía de la lectura.";
  }

  return {
    id: crypto.randomUUID(),
    numeroLinea: numeroLinea,
    lineaOriginal: lineaOriginal,
    codigoCompleto: codigoCompleto,
    caravanaOchoDigitos: obtenerUltimosOchoDigitosImportarTxt(codigoCompleto),
    fechaLectura: fechaTxt,
    horaLectura: horaTxt,
    numeroGuia: numeroGuia,
    fechaFormateada: formatearFechaImportadaTxt(fechaTxt),
    horaFormateada: formatearHoraImportadaTxt(horaTxt),
    estado: motivo ? "Formato inválido" : "Procesado",
    motivo,
    encontrado: false,
    animal: null,
    carencia: null
  };
}

function esFechaLecturaValidaImportarTxt(valor) {
  if (!/^\d{8}$/.test(valor)) return false;
  const dia = Number(valor.slice(0, 2));
  const mes = Number(valor.slice(2, 4));
  const anio = Number(valor.slice(4));
  const fecha = new Date(0);
  fecha.setUTCFullYear(anio, mes - 1, dia);
  return anio > 0 && fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

function clasificarIncidenciaImportarTxt(registro, grupo, estado, motivo) {
  registro.estado = estado;
  registro.motivo = motivo;
  resultadoImportacionTxt[grupo].push(registro);
}

function resumirIncidenciasImportarTxt() {
  const resultado = resultadoImportacionTxt;
  const cuentas = [];
  if (resultado.invalidos.length) cuentas.push(`Inválidas: ${resultado.invalidos.length}.`);
  if (resultado.duplicados.length) cuentas.push(`Duplicadas: ${resultado.duplicados.length}.`);
  if (resultado.conflictos.length) cuentas.push(`Con conflicto de identificación: ${resultado.conflictos.length}.`);
  return cuentas.length ? " " + cuentas.join(" ") : "";
}

// Muestra u oculta la pregunta de ingreso al registro.
function controlarPanelDecisionImportarTxt() {
  const panel = document.getElementById("panelDecisionImportarTxt");

  if (!panel) return;

  if (resultadoImportacionTxt.noRegistrados.length > 0) {
    panel.classList.remove("d-none");
  } else {
    panel.classList.add("d-none");
  }
}

// Oculta el panel de decisión.
function ocultarPanelDecisionImportarTxt() {
  const panel = document.getElementById("panelDecisionImportarTxt");

  if (!panel) return;

  panel.classList.add("d-none");

  mostrarMensajeImportarTxt(
    "No se ingresaron animales al registro. El TXT quedó solo como consulta.",
    "info"
  );
}

// Activa ingreso manual.
function activarIngresoManualTxt() {
  cambiarTabImportarTxt("noRegistrados");

  const tabNoRegistrados = document.getElementById("tabNoRegistradosImportar");

  if (tabNoRegistrados) {
    tabNoRegistrados.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  mostrarMensajeImportarTxt(
    "Ingreso manual activado. Usá los botones Agregar o Eliminar en cada animal no registrado.",
    "info"
  );
}

// Ingresa todos los animales no registrados al registro de RuralData.
function ingresarTodosLosAnimalesTxt() {
  if (resultadoImportacionTxt.noRegistrados.length === 0) {
    mostrarMensajeImportarTxt("No hay animales no registrados para ingresar.", "info");
    return;
  }

  const confirmar = confirm(
    "¿Seguro que querés ingresar todos los animales no registrados al registro de RuralData?"
  );

  if (!confirmar) return;

  let cantidadAgregados = 0;
  const copiaNoRegistrados = resultadoImportacionTxt.noRegistrados.slice();

  for (const registro of copiaNoRegistrados) {
    if (agregarAnimalImportadoAlRegistro(registro)) cantidadAgregados++;
  }

  mostrarResultadosImportacionTxt();
  controlarPanelDecisionImportarTxt();

  const cantidadOmitidos = copiaNoRegistrados.length - cantidadAgregados;
  const incidencias = resumirIncidenciasImportarTxt();
  mostrarMensajeImportarTxt(
    `Animales ingresados: ${cantidadAgregados}. Altas no realizadas: ${cantidadOmitidos}.` + incidencias,
    cantidadOmitidos || incidencias ? "warning" : "success"
  );
}

// Agrega un animal individual desde el TXT.
function agregarAnimalIndividualTxt(idRegistro) {
  const registro = buscarRegistroNoRegistradoPorId(idRegistro);

  if (!registro) {
    mostrarMensajeImportarTxt("No se encontró el animal en la importación.", "warning");
    return;
  }

  const agregado = agregarAnimalImportadoAlRegistro(registro);
  mostrarResultadosImportacionTxt();
  controlarPanelDecisionImportarTxt();

  if (!agregado) {
    mostrarMensajeImportarTxt(
      registro.motivo || "Este animal ya figura en el registro. No se generó un alta.",
      "warning"
    );

    return;
  }

  mostrarMensajeImportarTxt(
    "Animal " + registro.caravanaOchoDigitos + " agregado al registro de RuralData.",
    "success"
  );
}

// Agrega el animal importado al arreglo real de animales.
function agregarAnimalImportadoAlRegistro(registro) {
  const animales = obtenerAnimales();
  const conflictosLocales = window.RuralDataMvp?.estadoIdentificaciones?.()?.conflictos;
  const { animal, motivo } = resolverIdentificacionImportarTxt(registro, animales, conflictosLocales);
  if (motivo) {
    quitarRegistroNoRegistradoDeMemoria(registro.id);
    clasificarIncidenciaImportarTxt(registro, "conflictos", "Identificación en conflicto", motivo);
    return false;
  }
  if (animal) {
    const clave = obtenerClaveAnimalImportarTxt(animal);
    if (resultadoImportacionTxt.encontrados.some(({ animal }) => obtenerClaveAnimalImportarTxt(animal) === clave)) {
      quitarRegistroNoRegistradoDeMemoria(registro.id);
      clasificarIncidenciaImportarTxt(registro, "duplicados", "Duplicado en TXT", "Otra lectura de este archivo identifica al mismo animal.");
    } else {
      moverRegistroAEncontrados(registro, animal, obtenerCarenciasActivasImportarTxt());
    }
    return false;
  }

  const nuevoAnimal = crearAnimalDesdeRegistroImportado(registro);
  try {
    guardarAnimales([...animales, nuevoAnimal]);
  } catch {
    registro.estado = "Alta no guardada";
    registro.motivo = "No se pudo guardar el animal. Revisá el registro y volvé a intentar.";
    return false;
  }

  moverRegistroAEncontrados(registro, nuevoAnimal);
  return true;
}

// Crea animal con datos mínimos desde el TXT.
function crearAnimalDesdeRegistroImportado(registro) {
  return {
    id: crypto.randomUUID(),

    caravanaVisual: registro.caravanaOchoDigitos || "",
    codigoRFID: registro.codigoCompleto.length > 8 ? registro.codigoCompleto : "",

    categoria: "Sin definir",
    sexo: "Sin definir",
    raza: "",
    fechaNacimiento: "",
    propietario: "",
    campo: "",

    origen: "Importado desde TXT",
    numeroGuiaImportacion: registro.numeroGuia || "",
    fechaLecturaTxt: registro.fechaLectura || "",
    horaLecturaTxt: registro.horaLectura || "",
    fechaRegistro: new Date().toISOString()
  };
}

// Mueve un registro desde no registrados a encontrados.
function moverRegistroAEncontrados(registro, animal, carenciasActivas) {
  quitarRegistroNoRegistradoDeMemoria(registro.id);
  const carencia = carenciasActivas?.[obtenerClaveAnimalImportarTxt(animal)];
  registro.animal = animal;
  registro.encontrado = true;
  registro.estado = carencia ? "En carencia" : "Registrado";
  registro.motivo = "";
  registro.carencia = carencia || null;
  if (carencia) resultadoImportacionTxt.enCarencia.push(registro);
  resultadoImportacionTxt.encontrados.push(registro);
}

// Elimina animal de esta importación.
function eliminarRegistroImportacionTxt(idRegistro) {
  const confirmar = confirm(
    "¿Seguro que querés eliminar este animal de la importación?"
  );

  if (!confirmar) return;

  quitarRegistroNoRegistradoDeMemoria(idRegistro);
  quitarRegistroDeLineasImportadas(idRegistro);

  mostrarResultadosImportacionTxt();
  controlarPanelDecisionImportarTxt();

  mostrarMensajeImportarTxt(
    "Animal eliminado de esta importación.",
    "success"
  );
}

// Busca registro no registrado.
function buscarRegistroNoRegistradoPorId(idRegistro) {
  for (let i = 0; i < resultadoImportacionTxt.noRegistrados.length; i++) {
    if (resultadoImportacionTxt.noRegistrados[i].id === idRegistro) {
      return resultadoImportacionTxt.noRegistrados[i];
    }
  }

  return null;
}

// Quita de no registrados.
function quitarRegistroNoRegistradoDeMemoria(idRegistro) {
  const nuevaLista = [];

  for (let i = 0; i < resultadoImportacionTxt.noRegistrados.length; i++) {
    if (resultadoImportacionTxt.noRegistrados[i].id !== idRegistro) {
      nuevaLista.push(resultadoImportacionTxt.noRegistrados[i]);
    }
  }

  resultadoImportacionTxt.noRegistrados = nuevaLista;
}

// Quita de líneas importadas.
function quitarRegistroDeLineasImportadas(idRegistro) {
  const nuevasLineas = [];

  for (let i = 0; i < resultadoImportacionTxt.lineas.length; i++) {
    if (resultadoImportacionTxt.lineas[i].id !== idRegistro) {
      nuevasLineas.push(resultadoImportacionTxt.lineas[i]);
    }
  }

  resultadoImportacionTxt.lineas = nuevasLineas;
}

// Resuelve coincidencias exactas antes de buscar por los últimos ocho dígitos.
function resolverIdentificacionImportarTxt(registro, animales, conflictosLocales) {
  const codigo = normalizarTextoImportarTxt(registro.codigoCompleto);
  const exactos = animales.filter(animal =>
    [animal.codigoRFID, animal.caravanaVisual].some(valor => normalizarTextoImportarTxt(valor) === codigo)
  );
  const candidatos = exactos.length ? exactos : animales.filter(animal =>
    [animal.codigoRFID, animal.caravanaVisual].some(valor => obtenerUltimosOchoDigitosImportarTxt(valor) === registro.caravanaOchoDigitos)
  );
  if (candidatos.length > 1) {
    return { motivo: "La lectura coincide con más de un animal. Revisá el RFID y la caravana en el registro antes de volver a procesar el TXT." };
  }
  const [animal] = candidatos;
  if (conflictosLocales?.has(animal?.id)) {
    return { motivo: "El animal tiene una identificación sin conciliar. Resolvé el conflicto en sincronización y volvé a procesar el TXT." };
  }
  // El prefijo del TXT preventivo representa una caravana abreviada.
  // Un RFID numérico completo distinto del registrado requiere revisión.
  if (animal && !exactos.length && /^\d{9,}$/.test(codigo) && /^\d{9,}$/.test(normalizarTextoImportarTxt(animal.codigoRFID))) {
    return { motivo: "El sufijo coincide, pero el RFID completo es distinto al registrado. Revisá ambos códigos antes de importar." };
  }
  return { animal };
}

// Cambia entre pestañas.
function cambiarTabImportarTxt(tab) {
  const btnEncontrados = document.getElementById("btnTabEncontradosImportar");
  const btnNoRegistrados = document.getElementById("btnTabNoRegistradosImportar");

  const tabEncontrados = document.getElementById("tabEncontradosImportar");
  const tabNoRegistrados = document.getElementById("tabNoRegistradosImportar");

  if (!btnEncontrados || !btnNoRegistrados || !tabEncontrados || !tabNoRegistrados) {
    return;
  }

  if (tab === "encontrados") {
    btnEncontrados.classList.add("activo");
    btnNoRegistrados.classList.remove("activo");

    tabEncontrados.classList.remove("d-none");
    tabNoRegistrados.classList.add("d-none");
  }

  if (tab === "noRegistrados") {
    btnNoRegistrados.classList.add("activo");
    btnEncontrados.classList.remove("activo");

    tabNoRegistrados.classList.remove("d-none");
    tabEncontrados.classList.add("d-none");
  }
}

// Muestra todos los resultados procesados.
function mostrarResultadosImportacionTxt() {
  actualizarContadoresImportarTxt();
  mostrarListaEncontradosImportarTxt();
  mostrarListaNoRegistradosImportarTxt();
  mostrarIncidenciasImportarTxt();
  actualizarVistaPreviaImportarTxt();
}

function mostrarIncidenciasImportarTxt() {
  const panel = document.getElementById("incidenciasImportarTxt");
  const lista = document.getElementById("listaIncidenciasImportarTxt");
  if (!panel || !lista) return;

  const incidencias = resultadoImportacionTxt.lineas.filter(registro => registro.motivo);
  panel.hidden = incidencias.length === 0;
  actualizarTextoImportarTxt("totalIncidenciasImportarTxt", incidencias.length);
  lista.innerHTML = incidencias.map(registro => `<li class="mb-2">
    <strong>Línea ${registro.numeroLinea} · ${escaparTextoMvp(registro.estado)}</strong>
    ${registro.codigoCompleto ? `<span>(${escaparTextoMvp(registro.codigoCompleto)})</span>` : ""}
    <div>${escaparTextoMvp(registro.motivo)}</div>
  </li>`).join("");
}

// Actualiza contadores.
function actualizarContadoresImportarTxt() {
  actualizarTextoImportarTxt("totalLineasImportadas", resultadoImportacionTxt.lineas.length);
  actualizarTextoImportarTxt("totalAnimalesEncontradosTxt", resultadoImportacionTxt.encontrados.length);
  actualizarTextoImportarTxt("totalAnimalesNoRegistradosTxt", resultadoImportacionTxt.noRegistrados.length);
  actualizarTextoImportarTxt("totalAnimalesEnCarenciaTxt", resultadoImportacionTxt.enCarencia.length);
}

// Muestra encontrados.
function mostrarListaEncontradosImportarTxt() {
  const contenedor = document.getElementById("listaEncontradosImportarTxt");

  if (!contenedor) return;

  contenedor.innerHTML = "";

  if (resultadoImportacionTxt.encontrados.length === 0) {
    contenedor.innerHTML = `
      <div class="alert alert-info mb-0">
        Todavía no hay animales encontrados.
      </div>
    `;
    return;
  }

  for (let i = 0; i < resultadoImportacionTxt.encontrados.length; i++) {
    const registro = resultadoImportacionTxt.encontrados[i];
    const animal = registro.animal;

    const tieneCarencia = registro.estado === "En carencia";
    const claseEstado = tieneCarencia ? "badge-soft-red" : "badge-soft-green";
    const textoEstado = tieneCarencia ? "En carencia" : "Registrado";

    const item = document.createElement("article");
    item.className = "card";

    item.innerHTML = `
      <div class="card-body">
        <span class="estado-pill ${claseEstado} mb-3">
          ${textoEstado}
        </span>

        <h3 class="h5 mb-2">
          ${escaparTextoMvp(animal.caravanaVisual || registro.caravanaOchoDigitos || "Animal sin caravana")}
        </h3>

        <p class="mb-1">
          RFID TXT: ${escaparTextoMvp(registro.codigoCompleto || "Sin dato")}
        </p>

        <p class="mb-1">
          Caravana 8 dígitos: <strong>${escaparTextoMvp(registro.caravanaOchoDigitos || "Sin dato")}</strong>
        </p>

        <p class="mb-1">
          Fecha lectura: ${escaparTextoMvp(registro.fechaFormateada || "Sin dato")}
        </p>

        <p class="mb-1">
          Hora lectura: ${escaparTextoMvp(registro.horaFormateada || "Sin dato")}
        </p>

        <p class="mb-1">
          Guía: ${escaparTextoMvp(registro.numeroGuia || "Sin dato")}
        </p>

        ${
          tieneCarencia
            ? `
              <p class="mb-1">
                Producto: ${escaparTextoMvp(registro.carencia.producto || "Sin dato")}
              </p>

              <p class="mb-0">
                Liberación sanitaria: <strong>${escaparTextoMvp(formatearFechaImportarTxt(registro.carencia.fechaLiberacion))}</strong>
              </p>
            `
            : `
              <p class="mb-0">
                Sin carencia sanitaria vigente registrada.
              </p>
            `
        }
      </div>
    `;

    contenedor.appendChild(item);
  }
}

// Muestra no registrados con botones Agregar / Eliminar.
function mostrarListaNoRegistradosImportarTxt() {
  const contenedor = document.getElementById("listaNoRegistradosImportarTxt");

  if (!contenedor) return;

  contenedor.innerHTML = "";

  if (resultadoImportacionTxt.noRegistrados.length === 0) {
    contenedor.innerHTML = `
      <div class="alert alert-success mb-0">
        No hay animales no registrados para ingresar.
      </div>
    `;
    return;
  }

  for (let i = 0; i < resultadoImportacionTxt.noRegistrados.length; i++) {
    const registro = resultadoImportacionTxt.noRegistrados[i];

    const item = document.createElement("article");
    item.className = "card";

    item.innerHTML = `
      <div class="card-body">
        <span class="estado-pill badge-soft-yellow mb-3">
          No registrado
        </span>

        <h3 class="h5 mb-2">
          ${escaparTextoMvp(registro.caravanaOchoDigitos || "Sin caravana")}
        </h3>

        <p class="mb-1">
          RFID TXT: ${escaparTextoMvp(registro.codigoCompleto || "Sin dato")}
        </p>

        <p class="mb-1">
          Línea: ${escaparTextoMvp(registro.numeroLinea)}
        </p>

        <p class="mb-1">
          Fecha lectura: ${escaparTextoMvp(registro.fechaFormateada || "Sin dato")}
        </p>

        <p class="mb-1">
          Hora lectura: ${escaparTextoMvp(registro.horaFormateada || "Sin dato")}
        </p>

        <p class="mb-3">
          Guía: ${escaparTextoMvp(registro.numeroGuia || "Sin dato")}
        </p>

        <div class="d-grid gap-2 d-md-flex">
          <button
            type="button"
            class="btn btn-success"
            onclick="agregarAnimalIndividualTxt(${argumentoEventoMvp(registro.id)})"
          >
            Agregar
          </button>

          <button
            type="button"
            class="btn btn-outline-danger"
            onclick="eliminarRegistroImportacionTxt(${argumentoEventoMvp(registro.id)})"
          >
            Eliminar
          </button>
        </div>
      </div>
    `;

    contenedor.appendChild(item);
  }
}

// Actualiza vista previa.
function actualizarVistaPreviaImportarTxt() {
  const textarea = document.getElementById("vistaPreviaImportarTxt");

  if (!textarea) return;

  if (resultadoImportacionTxt.lineas.length === 0) {
    textarea.value = "";
    return;
  }

  const lineas = [];

  for (let i = 0; i < resultadoImportacionTxt.lineas.length; i++) {
    const registro = resultadoImportacionTxt.lineas[i];

    lineas.push(
      "Línea " + registro.numeroLinea +
      " | Caravana: " + (registro.caravanaOchoDigitos || "Sin dato") +
      " | Fecha: " + (registro.fechaFormateada || "Sin dato") +
      " | Hora: " + (registro.horaFormateada || "Sin dato") +
      " | Guía: " + (registro.numeroGuia || "Sin dato") +
      " | Estado: " + registro.estado +
      (registro.motivo ? " | " + registro.motivo : "")
    );
  }

  textarea.value = lineas.join("\n");
}

// Guarda firma de TXT procesado.
function guardarArchivoProcesadoTxt(nombreArchivo, firmaArchivo, cantidadLineas) {
  if (!firmaArchivo) return;

  const historial = obtenerArchivosProcesadosTxt();

  if (archivoYaFueProcesadoTxt(firmaArchivo)) {
    return;
  }

  const registro = {
    id: crypto.randomUUID(),
    nombreArchivo: nombreArchivo || "archivo_txt",
    firmaArchivo: firmaArchivo,
    cantidadLineas: cantidadLineas,
    fechaProcesado: new Date().toISOString()
  };

  historial.unshift(registro);

  guardarArchivosProcesadosTxt(historial);
}

// Verifica si un TXT ya fue procesado.
function archivoYaFueProcesadoTxt(firmaArchivo) {
  const historial = obtenerArchivosProcesadosTxt();

  for (let i = 0; i < historial.length; i++) {
    if (historial[i].firmaArchivo === firmaArchivo) {
      return true;
    }
  }

  return false;
}

// Obtiene historial simple de archivos procesados.
function obtenerArchivosProcesadosTxt() {
  const datos = localStorage.getItem(obtenerClaveArchivosProcesadosTxt());

  return datos ? JSON.parse(datos) : [];
}

// Guarda historial simple de archivos procesados.
function guardarArchivosProcesadosTxt(historial) {
  asegurarEscrituraLocalMvp();
  localStorage.setItem(obtenerClaveArchivosProcesadosTxt(), JSON.stringify(historial));
}

// Clave separada por establecimiento.
function obtenerClaveArchivosProcesadosTxt() {
  return "ruraldata_archivos_txt_procesados_" + obtenerEstablecimientoActivo();
}

// Genera firma simple del contenido del archivo.
function generarFirmaArchivoTxt(contenido) {
  const texto = normalizarContenidoParaFirmaTxt(contenido);

  let hash = 0;

  if (texto.length === 0) {
    return "archivo_vacio";
  }

  for (let i = 0; i < texto.length; i++) {
    const caracter = texto.charCodeAt(i);

    hash = ((hash << 5) - hash) + caracter;
    hash = hash & hash;
  }

  return "txt_" + Math.abs(hash) + "_" + texto.length;
}

// Normaliza el contenido para comparar archivos.
function normalizarContenidoParaFirmaTxt(contenido) {
  if (!contenido) return "";

  return String(contenido)
    .replace(/\r/g, "")
    .trim()
    .toUpperCase();
}

// Obtiene carencias activas agrupadas por animal.
function obtenerCarenciasActivasImportarTxt() {
  const registros = obtenerSanidad();
  const carenciasActivas = Object.create(null);

  for (let i = 0; i < registros.length; i++) {
    const registro = registros[i];

    if (!registro.fechaLiberacion) continue;

    const tieneCarencia = registro.tieneCarencia === true || Number(registro.diasCarencia) > 0;

    if (!tieneCarencia) continue;

    const estado = obtenerEstadoCarenciaImportarTxt(registro.fechaLiberacion);

    if (estado !== "En carencia") continue;

    const claveAnimal = obtenerClaveAnimalDesdeSanidadImportarTxt(registro);

    if (!carenciasActivas[claveAnimal]) {
      carenciasActivas[claveAnimal] = registro;
      continue;
    }

    const fechaGuardada = obtenerFechaDesdeISOImportarTxt(
      carenciasActivas[claveAnimal].fechaLiberacion
    );

    const fechaNueva = obtenerFechaDesdeISOImportarTxt(registro.fechaLiberacion);

    if (fechaNueva > fechaGuardada) {
      carenciasActivas[claveAnimal] = registro;
    }
  }

  return carenciasActivas;
}

// Devuelve clave única del animal.
function obtenerClaveAnimalImportarTxt(animal) {
  if (animal.id) return animal.id;
  if (animal.caravanaVisual) return animal.caravanaVisual;
  if (animal.codigoRFID) return animal.codigoRFID;

  return "animal_sin_id";
}

// Devuelve clave única desde sanidad.
function obtenerClaveAnimalDesdeSanidadImportarTxt(registro) {
  if (registro.animalId) return registro.animalId;
  if (registro.caravanaVisual) return registro.caravanaVisual;
  if (registro.codigoRFID) return registro.codigoRFID;
  if (registro.identificacion) return registro.identificacion;

  return registro.id;
}

// Devuelve En carencia o Liberado.
function obtenerEstadoCarenciaImportarTxt(fechaLiberacion) {
  const hoy = obtenerFechaSinHoraImportarTxt(new Date());
  const fecha = obtenerFechaDesdeISOImportarTxt(fechaLiberacion);

  if (fecha > hoy) {
    return "En carencia";
  }

  return "Liberado";
}

// Obtiene últimos 8 dígitos.
function obtenerUltimosOchoDigitosImportarTxt(valor) {
  if (!valor) return "";

  const soloNumeros = String(valor).replace(/\D/g, "");

  if (soloNumeros.length < 8) {
    return "";
  }

  return soloNumeros.slice(-8);
}

// Normaliza texto.
function normalizarTextoImportarTxt(valor) {
  if (!valor) return "";

  return String(valor).trim().toUpperCase();
}

// Formatea fecha DDMMAAAA a DD/MM/AAAA.
function formatearFechaImportadaTxt(fechaTxt) {
  if (!fechaTxt || fechaTxt.length !== 8) {
    return fechaTxt;
  }

  const dia = fechaTxt.substring(0, 2);
  const mes = fechaTxt.substring(2, 4);
  const anio = fechaTxt.substring(4, 8);

  return dia + "/" + mes + "/" + anio;
}

// Formatea hora HHMMSS a HH:MM:SS.
function formatearHoraImportadaTxt(horaTxt) {
  if (!horaTxt || horaTxt.length !== 6) {
    return horaTxt;
  }

  const hora = horaTxt.substring(0, 2);
  const minutos = horaTxt.substring(2, 4);
  const segundos = horaTxt.substring(4, 6);

  return hora + ":" + minutos + ":" + segundos;
}

// Convierte yyyy-mm-dd a Date local.
function obtenerFechaDesdeISOImportarTxt(fechaISO) {
  const partes = fechaISO.split("-");

  const anio = Number(partes[0]);
  const mes = Number(partes[1]) - 1;
  const dia = Number(partes[2]);

  return new Date(anio, mes, dia);
}

// Quita hora.
function obtenerFechaSinHoraImportarTxt(fecha) {
  return new Date(
    fecha.getFullYear(),
    fecha.getMonth(),
    fecha.getDate()
  );
}

// Formatea yyyy-mm-dd a dd/mm/yyyy.
function formatearFechaImportarTxt(fechaISO) {
  if (!fechaISO) return "Sin dato";

  const partes = fechaISO.split("-");

  if (partes.length !== 3) return fechaISO;

  return partes[2] + "/" + partes[1] + "/" + partes[0];
}

// Muestra mensaje.
function mostrarMensajeImportarTxt(texto, tipo) {
  const mensaje = document.getElementById("mensajeImportarTxt");

  if (!mensaje) return;

  mensaje.innerHTML = texto ? `
    <div class="alert alert-${tipo} mb-0">
      ${escaparTextoMvp(texto)}
    </div>
  ` : "";
}

// Actualiza texto por id.
function actualizarTextoImportarTxt(idElemento, valor) {
  const elemento = document.getElementById(idElemento);

  if (!elemento) return;

  elemento.textContent = valor;
}

// Datos vivos de cabecera.
function inicializarDatosCabeceraImportarTxt() {
  actualizarDatosCabeceraImportarTxt();

  setInterval(function () {
    actualizarDatosCabeceraImportarTxt();
  }, 1000);
}

function actualizarDatosCabeceraImportarTxt() {
  const ahora = new Date();

  actualizarTextoImportarTxt("infoDia", obtenerDiaTextoImportarTxt(ahora));
  actualizarTextoImportarTxt("infoHora", obtenerHoraTextoImportarTxt(ahora));
  actualizarTextoImportarTxt("infoLuna", obtenerFaseLunarImportarTxt(ahora));

  const rotativo = document.getElementById("infoRotativaMobile");

  if (rotativo) {
    rotativo.textContent = "Importar TXT";
  }
}

function obtenerDiaTextoImportarTxt(fecha) {
  const opciones = {
    weekday: "long",
    day: "2-digit",
    month: "long"
  };

  let texto = fecha.toLocaleDateString("es-UY", opciones);

  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function obtenerHoraTextoImportarTxt(fecha) {
  return fecha.toLocaleTimeString("es-UY", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function obtenerFaseLunarImportarTxt(fecha) {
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
