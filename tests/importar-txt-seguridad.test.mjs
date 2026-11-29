import { simularSesionVerificada } from './sesion-pruebas.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { crearPersistencia } from '../js/persistencia-mvp.js';
import { prepararRegistro } from '../js/modelos-mvp.js';

const perfil = { id: 'productor-qa', establecimientoId: 'campo-qa', autenticacionMvp: true };
const primero = { id: 'solo-sufijo', caravanaVisual: '00001234', codigoRFID: '999000000001234', version: 1 };
const exacto = { id: 'rfid-exacto', caravanaVisual: '00000077', codigoRFID: '858000000001234', version: 1 };
const textoLinea = (codigo, fecha = '28112026', hora = '120001', guia = '00123') =>
  `[|${codigo}|${fecha}|${hora}|${guia}|.|.|.|.|.|.|.|.|.|.|]`;

function memoria() {
  const mapa = new Map();
  return { getItem: clave => mapa.get(clave) ?? null, setItem: (clave, valor) => mapa.set(clave, String(valor)) };
}

function entorno({ localStorage = memoria(), sessionStorage = memoria() } = {}) {

  const p = crearPersistencia({ storage: localStorage, establecimientoId: perfil.establecimientoId, validarRegistro: prepararRegistro });
  const elementos = new Map();
  function elemento(id) {
    if (!elementos.has(id)) elementos.set(id, {
      innerHTML: '', textContent: '', classList: { add() {}, remove() {} }, appendChild() {}
    });
    return elementos.get(id);
  }
  const api = {
    escritor: true, listar: p.listar, guardar: p.guardarColeccion,
    estadoIdentificaciones: () => ({ conflictos: new Set(Object.keys(p.estado().conflictos)
      .map(clave => JSON.parse(clave)).filter(([entidad]) => entidad === 'animales').map(([, id]) => id)) })
  };
  const c = vm.createContext({
    document: { addEventListener() {}, getElementById: elemento, createElement: () => ({}) },
    window: { RuralDataMvp: api }, localStorage, sessionStorage, crypto: webcrypto, confirm: () => true
  });
  for (const archivo of ['storage', 'importar-txt']) {
    vm.runInContext(readFileSync(new URL(`../js/${archivo}.js`, import.meta.url), 'utf8'), c);
  }
  simularSesionVerificada(c, perfil);
  return {
    c, p, api, elemento, localStorage, sessionStorage,
    analizar(lineas) {
      const contenido = lineas.join('\r\n');
      c.analizarContenidoTxtImportado(contenido, 'sintetico.txt', c.generarFirmaArchivoTxt(contenido));
      return this.resultado();
    },
    resultado: () => vm.runInContext('resultadoImportacionTxt', c)
  };
}

test('Subir TXT prioriza RFID exacto, resuelve una caravana visual exacta y distingue dos RFIDs con el mismo sufijo', () => {
  const e = entorno();
  for (const animal of [primero, exacto]) e.p.recibir('animales', animal);
  const r = e.analizar([textoLinea(exacto.codigoRFID), textoLinea(primero.codigoRFID), textoLinea(exacto.caravanaVisual)]);
  assert.deepEqual(Array.from(r.encontrados, fila => fila.animal.id), [exacto.id, primero.id]);
  assert.equal(r.duplicados[0].numeroLinea, 3);
  assert.match(r.duplicados[0].motivo, /mismo animal/);
  assert.equal(r.conflictos.length, 0);
  assert.equal(e.p.estado().pendientes.length, 0);
  const porVisual = e.analizar([textoLinea(exacto.caravanaVisual)]);
  assert.equal(porVisual.encontrados[0].animal.id, exacto.id);
});

test('Subir TXT bloquea sufijos ambiguos, coincidencias exactas contradictorias y RFIDs completos distintos', () => {
  const e = entorno();
  for (const animal of [primero, exacto, { id: 'visual-conflictiva', caravanaVisual: exacto.codigoRFID, version: 1 },
    { id: 'rfid-distinto', caravanaVisual: '00005678', codigoRFID: '999000000005678', version: 1 }]) e.p.recibir('animales', animal);
  const antes = e.p.listar('animales');
  const r = e.analizar([
    textoLinea('A0000000858000000001234'),
    textoLinea(exacto.codigoRFID),
    textoLinea('858000000005678')
  ]);
  assert.deepEqual(Array.from(r.conflictos, fila => fila.numeroLinea), [1, 2, 3]);
  assert.match(r.conflictos[2].motivo, /RFID completo es distinto/);
  assert.equal(r.encontrados.length + r.noRegistrados.length, 0);
  e.c.ingresarTodosLosAnimalesTxt();
  assert.deepEqual(e.p.listar('animales'), antes);
  assert.match(e.elemento('listaIncidenciasImportarTxt').innerHTML, /Línea 1[\s\S]+Línea 2[\s\S]+Línea 3/);
});

test('Subir TXT bloquea ambas altas cuando dos identificadores distintos comparten caravana abreviada', () => {
  const e = entorno();
  const r = e.analizar([textoLinea(primero.codigoRFID), textoLinea(exacto.codigoRFID), textoLinea(primero.codigoRFID)]);
  assert.equal(r.noRegistrados.length, 0);
  assert.equal(r.conflictos.length, 2);
  assert.equal(r.duplicados.length, 1);
  assert.match(r.conflictos[0].motivo, /identificadores distintos/);
  assert.equal(e.p.listar('animales').length, 0);
});

test('Subir TXT admite un sufijo abreviado único con el prefijo interno y muestra un conflicto real de sincronización', () => {
  const e = entorno();
  e.p.recibir('animales', exacto);
  assert.equal(e.analizar([textoLinea('A0000000858000000001234')]).encontrados[0].animal.id, exacto.id);
  const op = e.p.cambiar('animales', { ...exacto, categoria: 'Vaca' });
  e.p.conflicto(op.id, { ...exacto, version: 2 }, 'conflicto sintético');
  const r = e.analizar([textoLinea(exacto.codigoRFID)]);
  assert.equal(r.encontrados.length + r.noRegistrados.length, 0);
  assert.match(r.conflictos[0].motivo, /sin conciliar/);
  assert.equal(e.p.estado().pendientes.length, 1);
});

test('Subir TXT valida calendario y hora en los límites y en los años bisiestos', () => {
  const e = entorno();
  for (const [fecha, hora] of [['29022000', '000000'], ['29022024', '235959'], ['01010001', '010203']]) {
    const r = e.c.parsearLineaTxtImportada(textoLinea(exacto.codigoRFID, fecha, hora), 1);
    assert.equal(r.motivo, '');
  }
  for (const fecha of ['31022026', '29022026', '29021900', '31042026', '32012026', '00012026', '01132026', '01010000', '010A2026']) {
    assert.match(e.c.parsearLineaTxtImportada(textoLinea(exacto.codigoRFID, fecha), 1).motivo, /Fecha inválida/, fecha);
  }
  for (const hora of ['240000', '126000', '125960', '1200', '12A000']) {
    assert.match(e.c.parsearLineaTxtImportada(textoLinea(exacto.codigoRFID, '28112026', hora), 1).motivo, /Hora inválida/, hora);
  }
});

test('Subir TXT valida encuadre, separadores, identificador y campos obligatorios', () => {
  const e = entorno();
  const linea = textoLinea(exacto.codigoRFID);
  for (const invalida of [linea.slice(0, -1), linea.slice(1), linea.replace('[|', '['), linea.replaceAll('|', ';'), '00001234|28112026|120001']) {
    assert.match(e.c.parsearLineaTxtImportada(invalida, 1).motivo, /Estructura inválida/, invalida);
  }
  assert.match(e.c.parsearLineaTxtImportada(textoLinea('RFID-basura-00001234'), 1).motivo, /Identificador inválido/);
  assert.match(e.c.parsearLineaTxtImportada(textoLinea(exacto.codigoRFID, '28112026', '120001', ''), 1).motivo, /Falta el campo de guía/);
  assert.equal(e.c.parsearLineaTxtImportada('00001234|28112026|120001|SIN_GUIA', 1).motivo, '');
});

test('Subir TXT anticipa errores de un archivo mixto y guarda solo las altas válidas con ceros iniciales', () => {
  const e = entorno();
  const r = e.analizar([
    textoLinea('000000000000002'), textoLinea('00000003'), '', textoLinea('00000003'),
    textoLinea('00000004', '31022026'), textoLinea('00000005', '28112026', '240000')
  ]);
  assert.deepEqual(Array.from(r.invalidos, fila => fila.numeroLinea), [5, 6]);
  assert.equal(r.duplicados[0].numeroLinea, 4);
  assert.match(e.elemento('mensajeImportarTxt').innerHTML, /válidas: 2/);
  assert.match(e.elemento('vistaPreviaImportarTxt').value, /Línea 5[\s\S]+Fecha inválida/);
  assert.equal(e.p.listar('animales').length, 0);

  e.c.agregarAnimalIndividualTxt(r.noRegistrados[1].id);
  assert.equal(e.p.listar('animales').length, 1);
  e.c.ingresarTodosLosAnimalesTxt();
  assert.deepEqual(e.p.listar('animales').map(animal => [animal.caravanaVisual, animal.codigoRFID]),
    [['00000003', ''], ['00000002', '000000000000002']]);
  assert.match(e.elemento('mensajeImportarTxt').innerHTML, /Animales ingresados: 1[\s\S]+Inválidas: 2[\s\S]+Duplicadas: 1/);
  assert.equal(e.p.estado().pendientes.length, 2);
});

test('Subir TXT admite lecturas de un animal en carencia y conserva el tratamiento y el bloqueo posterior', () => {
  const e = entorno();
  e.p.recibir('animales', exacto);
  const tratamiento = { id: 'tratamiento-qa', animalId: exacto.id, tieneCarencia: true, diasCarencia: 15,
    fechaLiberacion: '2099-12-31', version: 1 };
  e.p.recibir('sanidad', tratamiento);
  const r = e.analizar([textoLinea(exacto.codigoRFID), textoLinea('00000002')]);
  assert.equal(r.enCarencia[0].animal.id, exacto.id);
  assert.equal(r.encontrados[0].estado, 'En carencia');
  assert.equal(r.conflictos.length + r.invalidos.length, 0);
  e.c.ingresarTodosLosAnimalesTxt();
  assert.equal(e.p.listar('animales').length, 2);
  assert.deepEqual(e.p.listar('sanidad'), [tratamiento]);
  assert.equal(e.c.obtenerBloqueosSanitariosMvp(e.p.listar('animales'), false)[exacto.id].fechaLiberacion, '2099-12-31');
  assert.ok(e.p.estado().pendientes.every(op => op.entidad === 'animales'));
});

test('Subir TXT revalida la identificación al confirmar un alta y conserva la lectura si falla el guardado', () => {
  const e = entorno();
  const r = e.analizar([textoLinea(exacto.codigoRFID), textoLinea('00000002')]);
  e.p.recibir('animales', primero);
  e.c.agregarAnimalIndividualTxt(r.noRegistrados[0].id);
  assert.equal(r.conflictos.length, 1);
  assert.deepEqual(e.p.listar('animales'), [primero]);
  const guardar = e.api.guardar;
  e.api.guardar = () => { throw new Error('Falla sintética'); };
  e.c.ingresarTodosLosAnimalesTxt();
  assert.equal(r.noRegistrados[0].estado, 'Alta no guardada');
  assert.match(e.elemento('listaIncidenciasImportarTxt').innerHTML, /No se pudo guardar/);
  e.api.guardar = guardar;
  e.c.ingresarTodosLosAnimalesTxt();
  assert.equal(r.noRegistrados.length, 0);
  assert.equal(e.p.listar('animales').length, 2);
});

test('Subir TXT conserva las altas y su cola al recargar y reprocesa sin duplicar', () => {
  const e = entorno();
  const linea = textoLinea('000000000000002');
  e.analizar([linea, linea]);
  e.c.ingresarTodosLosAnimalesTxt();
  const recarga = entorno(e);
  assert.deepEqual(recarga.p.listar('animales'), e.p.listar('animales'));
  assert.deepEqual(recarga.p.estado().pendientes, e.p.estado().pendientes);
  assert.equal(recarga.c.obtenerArchivosProcesadosTxt().length, 1);
  const r = recarga.analizar([linea, linea]);
  assert.equal(r.encontrados.length, 1);
  assert.equal(r.duplicados.length, 1);
  assert.equal(r.noRegistrados.length, 0);
  recarga.c.ingresarTodosLosAnimalesTxt();
  assert.equal(recarga.p.listar('animales').length, 1);
  assert.equal(recarga.p.estado().pendientes.length, 1);
  assert.equal(recarga.c.obtenerArchivosProcesadosTxt().length, 1);
});
