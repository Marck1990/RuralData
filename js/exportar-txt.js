import { idValido } from './modelos-mvp.js';

// En el formato largo admitido, la captura conserva 858 y los 12 dígitos del animal.
const RFID_COMPLETO = /^(?:[0-9]{15}|A0000000(8580000[0-9]{8}))$/i;
const CARAVANA_VISUAL = /^[0-9]{8}$/;

export function revisarAnimalesExportacionTxt(animales, conflictos) {
  const vigentes = animales.filter(animal => !animal.eliminado_en);
  const ids = new Map();
  const identificaciones = new Map();
  const identificadoresElectronicos = new Map();
  const registros = vigentes.map(animal => {
    const claves = [...new Set([animal.codigoRFID, animal.caravanaVisual]
      .filter(valor => typeof valor === 'string' && valor.trim())
      .map(valor => valor.trim().toUpperCase()))];
    ids.set(animal.id, (ids.get(animal.id) ?? 0) + 1);
    for (const clave of claves) identificaciones.set(clave, (identificaciones.get(clave) ?? 0) + 1);
    const rfid = typeof animal.codigoRFID === 'string' ? RFID_COMPLETO.exec(animal.codigoRFID) : null;
    const claveRfid = rfid?.[1] ?? rfid?.[0];
    if (claveRfid) {
      identificadoresElectronicos.set(claveRfid, (identificadoresElectronicos.get(claveRfid) ?? 0) + 1);
    }
    return { animal, claves, claveRfid };
  });

  return registros.map(({ animal, claves, claveRfid }) => {
    const { id, codigoRFID, caravanaVisual } = animal;
    let codigo;
    let motivo = '';
    if (!idValido(id)) {
      motivo = 'El registro carece de un identificador interno válido.';
    } else if (ids.get(id) > 1) {
      motivo = 'El registro del animal está duplicado.';
    } else if (conflictos.has(id)) {
      motivo = 'Identificación en conflicto. Resolvé el conflicto desde Sincronizar.';
    } else if (identificadoresElectronicos.get(claveRfid) > 1) {
      motivo = 'El mismo RFID electrónico figura en otro registro del establecimiento. Revisá los códigos con o sin prefijo.';
    } else if (claves.some(clave => identificaciones.get(clave) > 1)) {
      motivo = 'La caravana o el RFID coincide con otro registro del establecimiento.';
    } else if (codigoRFID != null && codigoRFID !== '') {
      if (claveRfid) codigo = codigoRFID;
      else motivo = 'El RFID guardado está incompleto o tiene un formato incompatible.';
    } else if (typeof caravanaVisual === 'string' && CARAVANA_VISUAL.test(caravanaVisual)) {
      codigo = caravanaVisual;
    } else {
      motivo = 'Falta un RFID completo o una caravana visual de exactamente ocho dígitos.';
    }
    return { animal, codigo, motivo };
  });
}

export function prepararArchivoExportacionTxt(revision, instante) {
  if (!revision.length || revision.some(({ motivo }) => motivo)) return null;

  const dosDigitos = valor => String(valor).padStart(2, '0');
  const dia = dosDigitos(instante.getDate());
  const mes = dosDigitos(instante.getMonth() + 1);
  const anio = String(instante.getFullYear()).padStart(4, '0');
  const hora = dosDigitos(instante.getHours());
  const minutos = dosDigitos(instante.getMinutes());
  const segundos = dosDigitos(instante.getSeconds());
  // La exportación del registro no tiene una guía de tránsito asociada.
  const guia = '.';
  const camposAdicionales = Array(10).fill('.').join('|');
  const contenido = revision.map(({ codigo }) =>
    `[|${codigo}|${dia}${mes}${anio}|${hora}${minutos}${segundos}|${guia}|${camposAdicionales}|]`).join('\n') + '\n';
  return {
    contenido,
    nombre: `ruraldata_animales_${anio}-${mes}-${dia}.txt`,
    fechaHora: `${dia}/${mes}/${anio} ${hora}:${minutos}:${segundos}`
  };
}

function iniciarExportacionTxt() {
  const abrir = document.getElementById('btnAbrirExportacionTxt');
  const dialogo = document.getElementById('dialogoExportacionTxt');
  if (!abrir || !dialogo) return;

  const descargar = document.getElementById('btnDescargarExportacionTxt');
  const total = document.getElementById('totalExportacionTxt');
  const validos = document.getElementById('validosExportacionTxt');
  const bloqueados = document.getElementById('bloqueadosExportacionTxt');
  const estado = document.getElementById('estadoExportacionGeneralTxt');
  const motivos = document.getElementById('motivosExportacionTxt');
  const fecha = document.getElementById('fechaExportacionTxt');
  let establecimiento;

  function actualizar() {
    if (!dialogo.open) return;
    let revision;
    let mensaje = 'Iniciá sesión para consultar los animales del establecimiento.';
    try {
      if (establecimiento && obtenerEstablecimientoActivo() === establecimiento) {
        const mvp = window.RuralDataMvp;
        const carga = mvp?.estadoCargaAnimales?.();
        if (carga === 'disponibles') {
          revision = revisarAnimalesExportacionTxt(obtenerAnimales(), mvp.estadoIdentificaciones().conflictos);
        } else if (carga === 'no_disponibles') {
          mensaje = 'El registro de animales no está disponible. Cerrá esta ventana y revisá la sincronización.';
        } else {
          mensaje = 'Cargando los animales del establecimiento…';
        }
      }
    } catch {
      mensaje = 'No se pudo consultar el registro. Revisá la sesión y la sincronización.';
    }

    const errores = revision?.filter(({ motivo }) => motivo) ?? [];
    total.textContent = revision?.length ?? '—';
    validos.textContent = revision ? revision.length - errores.length : '—';
    bloqueados.textContent = revision ? errores.length : '—';
    descargar.disabled = !revision?.length || errores.length > 0;
    motivos.hidden = errores.length === 0;
    motivos.replaceChildren(...errores.map(({ animal, motivo }) => {
      const fila = document.createElement('li');
      const codigo = [animal.caravanaVisual, animal.codigoRFID].filter(Boolean).join(' · ');
      fila.textContent = `${codigo || 'Sin caravana ni RFID'} (${animal.id || 'sin ID'}). ${motivo}`;
      return fila;
    }));

    if (revision) {
      if (!revision.length) mensaje = 'El establecimiento no tiene animales registrados.';
      else if (errores.length) mensaje = 'La descarga está bloqueada hasta que se corrijan las identificaciones indicadas.';
      else mensaje = 'El registro completo está listo para descargar.';
    }
    estado.textContent = mensaje;
    return revision;
  }

  abrir.addEventListener('click', () => {
    try {
      establecimiento = obtenerEstablecimientoActivo();
    } catch {
      establecimiento = null;
    }
    fecha.textContent = '';
    cerrarMenuLateral();
    dialogo.showModal();
    actualizar();
  });
  dialogo.addEventListener('close', () => document.getElementById('btnAbrirMenuLateral')?.focus());
  for (const evento of ['ruraldata:lista', 'ruraldata:datos', 'ruraldata:animales-cargados']) {
    document.addEventListener(evento, actualizar);
  }
  descargar.addEventListener('click', () => {
    const revision = actualizar();
    const archivo = revision && prepararArchivoExportacionTxt(revision, new Date());
    if (!archivo) return;
    const enlace = document.createElement('a');
    const url = URL.createObjectURL(new Blob([archivo.contenido], { type: 'text/plain;charset=utf-8' }));
    enlace.href = url;
    enlace.download = archivo.nombre;
    dialogo.append(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    fecha.textContent = `Fecha y hora de exportación · ${archivo.fechaHora}`;
    estado.textContent = `TXT preparado con ${revision.length} animales.`;
  });
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', iniciarExportacionTxt);
