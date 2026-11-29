import { simularSesionVerificada } from './sesion-pruebas.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { prepararArchivoExportacionTxt, revisarAnimalesExportacionTxt } from '../js/exportar-txt.js';
import { espacioProductor } from '../js/identidad-mvp.js';
import { crearPersistencia } from '../js/persistencia-mvp.js';
import { crearSincronizador } from '../js/sincronizador-mvp.js';

const instante = new Date(2026, 10, 28, 5, 6, 7);
const perfil = { id: 'productor-qa', establecimientoId: 'campo-qa', autenticacionMvp: true };
const rfid = { id: 'rfid', caravanaVisual: '00910001', codigoRFID: '000000000910001', version: 1 };
const visual = { id: 'visual', caravanaVisual: '00000342', version: 1 };
const prefijado = { id: 'prefijado', codigoRFID: 'A0000000858000000000999', version: 1 };
const rfidNumerico = { id: 'rfid-numerico', codigoRFID: '858000000001234', version: 1 };
const rfidConPrefijo = { id: 'rfid-con-prefijo', codigoRFID: 'A0000000858000000001234', version: 1 };
const revisar = (animales, conflictos = new Set()) => revisarAnimalesExportacionTxt(animales, conflictos);
const preparar = revision => prepararArchivoExportacionTxt(revision, instante);
const lineas = archivo => archivo.contenido.trimEnd().split('\n');
const campos = linea => linea.slice(2, -2).split('|');

function memoria() {
  const datos = new Map();
  return { getItem: clave => datos.get(clave) ?? null, setItem: (clave, valor) => datos.set(clave, String(valor)) };
}

function cargarCache(storage, sesion) {
  return crearPersistencia({ storage, establecimientoId: espacioProductor(sesion) });
}

test('exportación general conserva RFID completo, caravanas visuales exactas y ceros sin agregar prefijos', () => {
  const archivo = preparar(revisar([rfid, visual, prefijado]));
  assert.deepEqual(lineas(archivo).map(linea => campos(linea)[0]),
    ['000000000910001', '00000342', 'A0000000858000000000999']);
});

test('exportación general usa un solo instante, punto como guía y 14 campos delimitados en texto UTF-8', async () => {
  const archivo = preparar(revisar([{ ...rfid, numeroGuiaImportacion: 'GUIA-ANTERIOR' }, visual]));
  assert.equal(archivo.fechaHora, '28/11/2026 05:06:07');
  assert.equal(archivo.nombre, 'ruraldata_animales_2026-11-28.txt');
  assert.ok(archivo.contenido.endsWith('\n'));
  for (const linea of lineas(archivo)) {
    assert.match(linea, /^\[\|.+\|\]$/);
    assert.deepEqual(campos(linea).slice(1), ['28112026', '050607', ...Array(11).fill('.')]);
  }
  const blob = new Blob([archivo.contenido], { type: 'text/plain;charset=utf-8' });
  assert.equal(await blob.text(), archivo.contenido);
});

test('exportación general incluye un animal en carencia y deja intactos los registros y la cola', () => {
  const cache = cargarCache(memoria(), perfil);
  cache.recibir('animales', rfid);
  cache.recibir('animales', visual);
  cache.recibir('sanidad', { id: 'control', animalId: rfid.id, tieneCarencia: true, diasCarencia: 5,
    fechaLiberacion: '2099-12-31', version: 1 });
  const antes = cache.estado();
  const archivo = preparar(revisar(cache.listar('animales')));
  assert.equal(lineas(archivo).length, 2);
  assert.ok(archivo.contenido.includes(rfid.codigoRFID));
  assert.deepEqual(cache.estado(), antes);
});

test('exportación general bloquea el archivo completo y explica cada identificación incompatible', () => {
  const revision = revisar([rfid, visual,
    { id: 'sin-datos' },
    { id: 'corta', caravanaVisual: '0001234' },
    { id: 'rfid-incompleto', caravanaVisual: '00000090', codigoRFID: '910000001' },
    { id: 'numerica', caravanaVisual: 12345678 },
    { id: 'sucia', caravanaVisual: '00000091', codigoRFID: '858000000091234\n|.' }]);
  assert.equal(revision.length, 7);
  assert.equal(revision.filter(fila => !fila.motivo).length, 2);
  assert.deepEqual(revision.filter(fila => fila.motivo).map(fila => fila.animal.id),
    ['sin-datos', 'corta', 'rfid-incompleto', 'numerica', 'sucia']);
  assert.match(revision[2].motivo, /Falta un RFID/);
  assert.match(revision[4].motivo, /RFID guardado está incompleto/);
  assert.equal(preparar(revision), null);
});

test('exportación general bloquea identificaciones en conflicto aunque tengan un RFID válido', () => {
  const cache = cargarCache(memoria(), perfil);
  cache.recibir('animales', rfid);
  const op = cache.cambiar('animales', { ...rfid, caravanaVisual: '00123456' });
  cache.conflicto(op.id, { ...rfid, version: 2 }, 'Versión sintética');
  const conflictos = new Set(Object.keys(cache.estado().conflictos).map(clave => JSON.parse(clave)[1]));
  const revision = revisar(cache.listar('animales'), conflictos);
  assert.match(revision[0].motivo, /Identificación en conflicto/);
  assert.equal(preparar(revision), null);
  assert.equal(cache.estado().pendientes[0].id, op.id);
});

test('exportación general detecta duplicados de ID e identificaciones repetidas o cruzadas entre campos', () => {
  const repetido = revisar([visual, { ...visual, caravanaVisual: '99000001' }]);
  assert.ok(repetido.every(fila => fila.motivo.includes('duplicado')));
  const colisiones = revisar([rfid, { id: 'cruzado', caravanaVisual: rfid.codigoRFID, codigoRFID: prefijado.codigoRFID },
    { ...prefijado, codigoRFID: prefijado.codigoRFID.toLowerCase() }, visual]);
  assert.equal(colisiones.filter(fila => fila.motivo).length, 3);
  assert.equal(preparar(repetido), null);
  assert.equal(preparar(colisiones), null);
  assert.ok(preparar(revisar([{ ...rfid, caravanaVisual: rfid.codigoRFID }])));
});

test('exportación general bloquea ambos registros cuando un RFID existe en forma numérica y con prefijo', () => {
  const cache = cargarCache(memoria(), perfil);
  const conPrefijo = { ...rfidConPrefijo, codigoRFID: rfidConPrefijo.codigoRFID.toLowerCase() };
  for (const animal of [rfidNumerico, conPrefijo, visual]) cache.recibir('animales', animal);
  const antes = cache.estado();
  const revision = revisar(cache.listar('animales'));
  assert.deepEqual(revision.filter(({ motivo }) => motivo).map(({ animal }) => animal.id),
    [rfidNumerico.id, conPrefijo.id]);
  for (const fila of revision.slice(0, 2)) assert.match(fila.motivo, /mismo RFID electrónico/);
  assert.equal(revision[2].motivo, '');
  assert.equal(preparar(revision), null);
  assert.deepEqual(cache.estado(), antes);
  assert.deepEqual(cache.listar('animales'), [rfidNumerico, conPrefijo, visual]);
});

test('exportación general distingue RFIDs con el mismo sufijo y conserva aparte la caravana visual', () => {
  const otroRfid = { id: 'otro-rfid', codigoRFID: '858000100001234', version: 1 };
  const soloVisual = { id: 'caravana-del-mismo-sufijo', caravanaVisual: '00001234', version: 1 };
  const archivo = preparar(revisar([rfidConPrefijo, otroRfid, soloVisual]));
  assert.deepEqual(lineas(archivo).map(linea => campos(linea)[0]),
    [rfidConPrefijo.codigoRFID, otroRfid.codigoRFID, soloVisual.caravanaVisual]);
});

test('exportación general distingue un RFID incompatible de una equivalencia entre formas reconocidas', () => {
  const incompleto = { id: 'incompleto', codigoRFID: '85800000001234', version: 1 };
  const otroPrefijo = { id: 'otro-prefijo', codigoRFID: 'A1000000858000000001234', version: 1 };
  const revision = revisar([rfidNumerico, incompleto, otroPrefijo]);
  assert.equal(revision[0].motivo, '');
  for (const fila of revision.slice(1)) assert.match(fila.motivo, /RFID guardado está incompleto/);
  assert.equal(preparar(revision), null);
});

test('exportación general admite ambos registros al corregir la duplicación y conserva la carencia', () => {
  const cache = cargarCache(memoria(), perfil);
  cache.recibir('animales', rfidNumerico);
  cache.recibir('animales', rfidConPrefijo);
  const tratamiento = { id: 'control-equivalencia', animalId: rfidConPrefijo.id, tieneCarencia: true,
    diasCarencia: 5, fechaLiberacion: '2099-12-31', version: 1 };
  cache.recibir('sanidad', tratamiento);
  assert.equal(preparar(revisar(cache.listar('animales'))), null);

  const corregido = { ...rfidNumerico, codigoRFID: '858000100001234', version: 2 };
  cache.recibir('animales', corregido);
  const antes = cache.estado();
  const archivo = preparar(revisar(cache.listar('animales')));
  assert.deepEqual(lineas(archivo).map(linea => campos(linea)[0]), [corregido.codigoRFID, rfidConPrefijo.codigoRFID]);
  assert.deepEqual(cache.estado(), antes);
  assert.deepEqual(cache.listar('sanidad'), [tratamiento]);
});

test('RFIDs equivalentes en dos establecimientos permanecen aislados en la exportación general', () => {
  const storage = memoria();
  const actual = cargarCache(storage, perfil);
  const otro = cargarCache(storage, { ...perfil, establecimientoId: 'otro-campo' });
  actual.recibir('animales', rfidNumerico);
  otro.recibir('animales', rfidConPrefijo);
  for (const [cache, animal] of [[actual, rfidNumerico], [otro, rfidConPrefijo]]) {
    assert.deepEqual(lineas(preparar(revisar(cache.listar('animales')))).map(linea => campos(linea)[0]),
      [animal.codigoRFID]);
  }
});

test('exportación general excluye bajas y no prepara archivos vacíos', () => {
  const baja = { ...rfid, eliminado_en: '2026-11-27T12:00:00Z' };
  assert.equal(preparar(revisar([])), null);
  assert.equal(preparar(revisar([baja])), null);
  assert.deepEqual(lineas(preparar(revisar([baja, visual]))).map(linea => campos(linea)[0]), [visual.caravanaVisual]);
});

test('exportación general respeta el ámbito de productor y establecimiento del almacenamiento usado por Inicio', () => {
  const storage = memoria();
  const sessionStorage = memoria();
  const actual = cargarCache(storage, perfil);
  cargarCache(storage, { ...perfil, establecimientoId: 'otro-campo' }).recibir('animales', visual);
  cargarCache(storage, { ...perfil, id: 'otro-productor' }).recibir('animales', prefijado);
  actual.recibir('animales', rfid);

  const c = vm.createContext({ localStorage: storage, sessionStorage, window: { RuralDataMvp: { listar: actual.listar } } });
  vm.runInContext(readFileSync(new URL('../js/storage.js', import.meta.url), 'utf8'), c);
  simularSesionVerificada(c, perfil);
  assert.equal(c.obtenerEstablecimientoActivo(), espacioProductor(perfil));
  const archivo = preparar(revisar(c.obtenerAnimales()));
  assert.deepEqual(lineas(archivo).map(linea => campos(linea)[0]), [rfid.codigoRFID]);
});

test('Subir TXT puede analizar y reconocer todo el archivo general sin generar altas duplicadas', () => {
  const animales = [rfid, visual, prefijado];
  const archivo = preparar(revisar(animales));
  const c = vm.createContext({
    document: { addEventListener() {}, getElementById() { return null; } },
    window: { RuralDataMvp: { estadoIdentificaciones: () => ({ conflictos: new Set() }) } },
    obtenerAnimales: () => animales, obtenerSanidad: () => [], alCargarVistaPrivada() {}, crypto
  });
  vm.runInContext(readFileSync(new URL('../js/importar-txt.js', import.meta.url), 'utf8'), c);
  c.analizarContenidoTxtImportado(archivo.contenido, archivo.nombre, '');
  const resultado = vm.runInContext('resultadoImportacionTxt', c);
  assert.deepEqual(Array.from(resultado.encontrados, fila => fila.animal.id), ['rfid', 'visual', 'prefijado']);
  assert.deepEqual([resultado.invalidos.length, resultado.duplicados.length, resultado.conflictos.length, resultado.noRegistrados.length],
    [0, 0, 0, 0]);
  assert.ok(resultado.lineas.every(fila => fila.numeroGuia === '.'));
});

test('la carga del inventario espera la lista completa de animales e ignora el resultado sanitario posterior', async () => {
  const cache = cargarCache(memoria(), perfil);
  let liberarAnimales;
  const animales = new Promise(resolver => { liberarAnimales = resolver; });
  let liberarSanidad;
  const sanidad = new Promise(resolver => { liberarSanidad = resolver; });
  let avisos = 0;
  const sync = crearSincronizador({ persistencia: cache, identidad: perfil, alCargarAnimales: () => avisos++,
    fetcher: async ruta => {
      if (ruta === '/api/sesion') return Response.json({ ok: true, perfil });
      if (ruta === '/api/animales') return animales;
      if (ruta === '/api/pesajes') return Response.json({ ok: true, pesajes: [] });
      return sanidad;
    } });
  assert.equal(sync.estadoCargaAnimales(), 'pendiente');
  const proceso = sync.sincronizar();
  assert.equal(sync.estadoCargaAnimales(), 'cargando');
  assert.equal(avisos, 0);
  liberarAnimales(Response.json({ ok: true, animales: [rfid, visual] }));
  await new Promise(resolver => setImmediate(resolver));
  assert.equal(sync.estadoCargaAnimales(), 'disponibles');
  assert.equal(avisos, 1);
  assert.equal(sync.sanidadVerificada(), false);
  liberarSanidad(Response.json({ ok: false }, { status: 503 }));
  await proceso;
  assert.equal(sync.estadoCargaAnimales(), 'disponibles');
  assert.equal(lineas(preparar(revisar(cache.listar('animales')))).length, 2);
});

test('una descarga incompleta de animales deja el inventario indisponible incluso si hay caché previa', async () => {
  const cache = cargarCache(memoria(), perfil);
  cache.recibir('animales', visual);
  const sync = crearSincronizador({ persistencia: cache, identidad: perfil, fetcher: async ruta => ruta === '/api/sesion'
    ? Response.json({ ok: true, perfil })
    : Response.json({ ok: true, animales: [rfid, { ...visual, version: null }] }) });
  await sync.sincronizar();
  assert.equal(sync.estadoCargaAnimales(), 'no_disponibles');
  assert.equal(cache.listar('animales').length, 2);
});
