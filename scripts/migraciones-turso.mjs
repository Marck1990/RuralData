import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';

const destino = 'erickmarck/ruraldata';
const host = 'ruraldata-erickmarck.aws-us-east-1.turso.io';
const directorio = new URL('../migrations/', import.meta.url);
const base = new URL('../tests/fixtures/esquema-original.sql', import.meta.url);
const tablaRegistro = 'ruraldata_migraciones';
const crearRegistro = `CREATE TABLE ruraldata_migraciones (
  nombre TEXT NOT NULL PRIMARY KEY,
  checksum TEXT NOT NULL,
  aplicada_en TEXT NOT NULL
)`;
const consultaCatalogo = `SELECT type, name, tbl_name, sql
  FROM sqlite_schema WHERE substr(name,1,7) <> 'sqlite_' ORDER BY type, name`;
const tablasProtegidas = ['animales','animales_lotes_embarque','establecimientos','lotes_embarque',
  'pesajes','reproduccion','sanidad','usuarios'];
const consultaControles = `SELECT
  ${tablasProtegidas.map(t => `(SELECT count(*) FROM ${t}) AS ${t}`).join(',\n  ')},
  (SELECT count(*) FROM pragma_foreign_key_check) AS infracciones_fk,
  (SELECT count(*) FROM (
    SELECT 1 FROM usuarios GROUP BY lower(trim(email)) HAVING count(*) > 1
  )) AS grupos_correo_duplicado,
  (${tablasProtegidas.map(t => `(SELECT count(*) FROM ${t} WHERE id IS NULL OR trim(id) = '')`).join(' + ')}) AS ids_invalidos`;

const revisadas = {
  '001_campos_funcionales.sql': '99b897c1717837c34945ab14c5ee573e14969c5405e805c3e724e114b8c6f6c6',
  '002_sincronizacion.sql': '0396815b3cb0865b98cadedd0b5338b95731c0d47c6fe83e84a6fe9308149714',
  '003_txt.sql': 'e8afa32df1a9b69e913a1ba8526bf40f887b5c3133c1cde75b2a0f870a38fd75',
  '004_indices.sql': 'cc523864fb63cf2efda4a8b40379bf8280709d2e8300480d0904d6da878dcdac',
  '005_autenticacion_idempotencia.sql': '310dc83e71ef7f435118371fb1875bb2e0819cee69ecbef5af80025ac715cb49',
  '006_productores_independientes.sql': '8379445234321f422d550336402eb3a0be767ed8afa0b9e895bca462c1f88ae5',
  '007_operaciones_sanidad.sql': 'c079705a91027366000e21717180b41546dfd856c0273deee92409cdd6858324'
};

class ErrorMigracion extends Error {}
const exigir = (condicion, mensaje) => {
  if (!condicion) throw new ErrorMigracion(mensaje);
};
const sha = valor => createHash('sha256').update(valor).digest('hex');
const sello = valor => sha(JSON.stringify(valor));
const normalizarSql = sql => sql?.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|[a-z0-9_]+|\S/gi)
  ?.map(token => /^['"]/.test(token) ? token : token.toLowerCase()).join(' ') ?? null;
const ordenar = (a, b) => a === b ? 0 : a < b ? -1 : 1;
const normalizarCatalogo = filas => filas.map(({ type, name, tbl_name, sql }) =>
  ({ type, name, tabla: tbl_name, sql: normalizarSql(sql) }))
  .sort((a, b) => ordenar(a.type, b.type) || ordenar(a.name, b.name));

export function modeloRevisado() {
  const nombres = readdirSync(directorio).filter(n => n.endsWith('.sql')).sort();
  exigir(nombres.join(',') === Object.keys(revisadas).join(','), 'La lista de migraciones difiere de la revisada.');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(base, 'utf8'));
    const catalogo = () => normalizarCatalogo(db.prepare(consultaCatalogo).all());
    const estados = [catalogo()];
    const migraciones = nombres.map(nombre => {
      const sql = readFileSync(new URL(nombre, directorio), 'utf8').replace(/\r\n/g, '\n');
      const checksum = sha(sql);
      exigir(checksum === revisadas[nombre], `El archivo ${nombre} cambió. Revisalo antes de continuar.`);
      const sentencias = sql.replace(/^\s*--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
      db.exec(sql);
      estados.push(catalogo());
      return { nombre, checksum, checksumCrLf: sha(sql.replace(/\n/g, '\r\n')), sentencias };
    });
    db.exec(crearRegistro);
    return { estados, migraciones, registro: catalogo().find(r => r.name === tablaRegistro) };
  } finally { db.close(); }
}

function identificarCatalogo(filas, modelo) {
  const catalogo = normalizarCatalogo(filas);
  const registro = catalogo.find(r => r.name === tablaRegistro);
  exigir(!registro || sello(registro) === sello(modelo.registro), 'La definición del registro de versiones no coincide.');
  const objetos = catalogo.filter(r => r.name !== tablaRegistro);
  const version = modelo.estados.findIndex(esperado => sello(esperado) === sello(objetos));
  exigir(version >= 0, 'El catálogo tiene diferencias o migraciones parciales. Revisá los objetos antes de aplicar SQL.');
  return { version, objetos, tieneRegistro: Boolean(registro) };
}

async function leerEstado(tx, modelo) {
  const { rows } = await tx.execute(consultaCatalogo);
  const estado = identificarCatalogo(rows, modelo);
  const registro = estado.tieneRegistro
    ? (await tx.execute(`SELECT nombre, checksum FROM ${tablaRegistro} ORDER BY nombre`)).rows
      .map(({ nombre, checksum }) => ({ nombre, checksum }))
    : [];
  for (const { nombre, checksum } of registro) {
    const archivo = modelo.migraciones.slice(0, estado.version).find(m => m.nombre === nombre);
    exigir(archivo && [archivo.checksum, archivo.checksumCrLf].includes(checksum),
      'El registro de versiones y el catálogo no concuerdan con los archivos revisados.');
  }
  return { ...estado, registro };
}

async function leerRemoto(client, modelo) {
  const tx = await client.transaction('read');
  try { return await leerEstado(tx, modelo); }
  finally { tx.close(); }
}

async function huellaArchivo(ruta) {
  const hash = createHash('sha256');
  for await (const bloque of createReadStream(ruta)) hash.update(bloque);
  return hash.digest('hex');
}

export async function leerRespaldo(ruta, modelo, compararDatos = false) {
  const exportacionCompleta = () => !['-wal','-shm','-journal'].some(s => existsSync(ruta+s));
  exigir(statSync(ruta).isFile() && exportacionCompleta(),
    'Hace falta una exportación SQLite completa, sin archivos auxiliares pendientes.');
  const huella = await huellaArchivo(ruta);
  const uri = pathToFileURL(ruta);
  uri.searchParams.set('mode', 'ro');
  uri.searchParams.set('immutable', '1');
  const db = new DatabaseSync(uri, { readOnly:true, allowExtension:false });
  try {
    const filas = db.prepare('PRAGMA integrity_check').all();
    exigir(filas.length === 1 && filas[0].integrity_check === 'ok', 'El respaldo no pasó integrity_check.');
    exigir(db.prepare('SELECT count(*) AS n FROM pragma_foreign_key_check').get().n === 0,
      'El respaldo contiene infracciones de claves foráneas.');
    const estado = identificarCatalogo(db.prepare(consultaCatalogo).all(), modelo);
    const controles = compararDatos ? db.prepare(consultaControles).get() : undefined;
    exigir(await huellaArchivo(ruta) === huella && exportacionCompleta(), 'El respaldo cambió mientras se verificaba.');
    return { ...estado, huella, controles };
  } finally { db.close(); }
}

function pendientes(modelo, estado) {
  return modelo.migraciones.slice(estado.version).map(({ nombre, checksum, sentencias }) =>
    ({ archivo:nombre, checksum, operaciones:sentencias.length }));
}

export async function prepararPlan(client, modelo, respaldo) {
  const estado = await leerRemoto(client, modelo);
  exigir(sello(estado.objetos) === sello(respaldo.objetos), 'El esquema remoto difiere del respaldo. Prepará y verificá una exportación vigente para este estado.');
  const detalle = { destino, version:estado.version, respaldo:respaldo.huella,
    estado:sello(estado), pendientes:pendientes(modelo, estado) };
  return { detalle, huella:sello(detalle), estado };
}

function validarControles(control) {
  exigir(control.infracciones_fk === 0, 'Se detectaron infracciones de claves foráneas.');
  exigir(control.grupos_correo_duplicado === 0, 'Se detectaron grupos de correos históricos equivalentes.');
  exigir(control.ids_invalidos === 0, 'Se detectaron identificadores nulos o vacíos.');
}

export async function aplicarPlan(client, modelo, respaldo, huellaAutorizada, notificar = () => {}) {
  const plan = await prepararPlan(client, modelo, respaldo);
  exigir(huellaAutorizada === plan.huella, 'El plan cambió o su huella no coincide con la autorizada.');
  validarControles(respaldo.controles);
  let esperado = plan.estado;
  for (const migracion of modelo.migraciones.slice(esperado.version)) {
    const tx = await client.transaction('write');
    let confirmarEnCurso = false;
    try {
      const antes = await leerEstado(tx, modelo);
      exigir(sello(antes) === sello(esperado), 'El catálogo o el registro cambió después del plan.');
      const [controlAntes] = (await tx.execute(consultaControles)).rows;
      validarControles(controlAntes);
      exigir(tablasProtegidas.every(t => controlAntes[t] === respaldo.controles[t]),
        'Los conteos remotos difieren del respaldo verificado.');
      await tx.batch([
        ...(!antes.tieneRegistro ? [crearRegistro] : []),
        ...migracion.sentencias,
        { sql:`INSERT INTO ${tablaRegistro}(nombre,checksum,aplicada_en) VALUES (?,?,?)`,
          args:[migracion.nombre,migracion.checksum,new Date().toISOString()] }
      ]);
      const despues = await leerEstado(tx, modelo);
      const [controlDespues] = (await tx.execute(consultaControles)).rows;
      validarControles(controlDespues);
      const anotadas = [...antes.registro, { nombre:migracion.nombre, checksum:migracion.checksum }];
      exigir(despues.version === antes.version+1 && sello(despues.registro) === sello(anotadas) &&
        tablasProtegidas.every(t => controlAntes[t] === controlDespues[t]),
        'El esquema o los conteos posteriores no coinciden con lo previsto.');
      confirmarEnCurso = true;
      await tx.commit();
      esperado = despues;
    } catch (error) {
      const reintentar = 'Consultá el catálogo y el registro antes de cualquier reintento.';
      if (confirmarEnCurso) throw new ErrorMigracion(`Resultado de confirmación incierto en ${migracion.nombre}. ${reintentar}`);
      try { await tx.rollback(); }
      catch { throw new ErrorMigracion(`No se confirmó la reversión de ${migracion.nombre}. ${reintentar}`); }
      const motivo = error instanceof ErrorMigracion ? error.message : 'Turso rechazó una operación.';
      throw new ErrorMigracion(`Se revirtió ${migracion.nombre}. ${motivo}`);
    } finally { tx.close(); }
    exigir(sello(await leerRemoto(client, modelo)) === sello(esperado),
      `La verificación posterior a ${migracion.nombre} no coincide. Mantené el acceso deshabilitado y releé el registro.`);
    notificar({ aplicada:migracion.nombre });
  }
  return { version:esperado.version, aplicaciones:plan.detalle.pendientes.length };
}

export function validarDestino(valor) {
  let url;
  try { url = new URL(valor); }
  catch { throw new ErrorMigracion('Hace falta el endpoint verificado de la base ruraldata.'); }
  exigir(['https:','libsql:'].includes(url.protocol) && url.host === host &&
    ['', '/'].includes(url.pathname) && !url.username && !url.password && !url.search && !url.hash,
    'El destino no coincide con la base autorizada.');
  return `https://${host}`;
}

async function main([modo, ruta, huella, confirmacion, ...resto]) {
  const aplicar = modo === 'aplicar';
  exigir(['plan-local','plan','aplicar'].includes(modo) && ruta && resto.length === 0 &&
    (aplicar ? /^[a-f0-9]{64}$/.test(huella ?? '') && confirmacion === destino : !huella && !confirmacion),
    'Uso: plan-local|plan <respaldo.db> o aplicar <respaldo.db> <huella> erickmarck/ruraldata.');
  const modelo = modeloRevisado();
  const respaldo = await leerRespaldo(ruta, modelo, aplicar);
  if (modo === 'plan-local') {
    console.log(JSON.stringify({ modo, version:respaldo.version, respaldo:respaldo.huella,
      pendientes:pendientes(modelo, respaldo) }, null, 2));
    return;
  }
  const url = validarDestino(process.env.RURALDATA_MIGRATION_URL);
  const authToken = process.env[aplicar ? 'RURALDATA_MIGRATION_WRITE_TOKEN' : 'RURALDATA_MIGRATION_READ_TOKEN'];
  exigir(authToken, 'Hace falta una credencial existente para el modo seleccionado.');
  const client = createClient({ url, authToken });
  try {
    if (aplicar) console.log(JSON.stringify(await aplicarPlan(client, modelo, respaldo, huella,
      avance => console.log(JSON.stringify(avance)))));
    else {
      const plan = await prepararPlan(client, modelo, respaldo);
      console.log(JSON.stringify({ ...plan.detalle, huella:plan.huella }, null, 2));
    }
  } finally { client.close(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await main(process.argv.slice(2)); }
  catch (error) {
    // Los errores de red/SQL pueden incluir URLs o detalles privados.
    console.error(error instanceof ErrorMigracion ? error.message : 'No se completó la operación. Revisá el acceso al respaldo y a Turso.');
    process.exitCode = 1;
  }
}
