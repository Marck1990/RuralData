import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { aplicarPlan, modeloRevisado, prepararPlan } from '../scripts/migraciones-turso.mjs';

const modelo = modeloRevisado();
const base = readFileSync(new URL('./fixtures/esquema-original.sql', import.meta.url), 'utf8');
const controles = { animales:0, animales_lotes_embarque:0, establecimientos:1, lotes_embarque:0,
  pesajes:0, reproduccion:0, sanidad:0, usuarios:1, infracciones_fk:0, grupos_correo_duplicado:0, ids_invalidos:0 };
const respaldo = version => ({ version, objetos:modelo.estados[version], huella:'respaldo-sintetico', controles });

function laboratorio(t, opciones = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(base);
  db.exec(`INSERT INTO establecimientos(id,nombre,fecha_registro) VALUES ('campo','QA','2026-01-01');
    INSERT INTO usuarios(id,nombre,email,password_hash,rol,establecimiento_id,fecha_registro)
    VALUES ('u1','QA','qa@example.invalid','sintético','productor','campo','2026-01-01')`);
  const modos = [];
  const invocados = [];
  const client = { async transaction(modo) {
    modos.push(modo);
    db.exec(modo === 'write' ? 'BEGIN IMMEDIATE' : 'BEGIN');
    let abierta = true;
    const execute = async entrada => {
      const { sql, args = [] } = typeof entrada === 'string' ? { sql:entrada } : entrada;
      invocados.push({ modo, sql });
      if (modo === 'read') assert.match(sql, /^SELECT\s/i);
      const stmt = db.prepare(sql);
      if (stmt.columns().length) return { rows:stmt.all(...args) };
      stmt.run(...args);
      return { rows:[] };
    };
    const rollback = () => { if (abierta) { db.exec('ROLLBACK'); abierta = false; } };
    return { execute, async batch(stmts) {
      for (const sentencia of stmts) {
        await execute(sentencia);
        if (opciones.cortarDespuesDe?.(sentencia)) throw new Error('Fallo sintético');
      }
    }, async commit() {
      db.exec('COMMIT');
      abierta = false;
      if (opciones.perderConfirmacion) throw new Error('ACK perdido');
    }, async rollback() { rollback(); }, close:rollback };
  }};
  const tabla = nombre => db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(nombre);
  return { db, client, modos, invocados, tabla };
}

test('el plan usa solo metadatos, enumera las 45 operaciones y no crea el registro', async t => {
  const l = laboratorio(t);
  const plan = await prepararPlan(l.client, modelo, respaldo(0));
  assert.equal(plan.detalle.pendientes.reduce((n,m) => n+m.operaciones, 0), 45);
  assert.deepEqual(l.modos, ['read']);
  assert.ok(l.invocados.every(x => !x.sql.includes('FROM usuarios')));
  assert.equal(l.tabla('ruraldata_migraciones'), undefined);
});

test('aplica solo el sufijo pendiente y registra cada versión sin cambiar filas previas', async t => {
  const l = laboratorio(t);
  for (const { sentencias } of modelo.migraciones.slice(0, 3)) l.db.exec(sentencias.join(';\n'));
  const plan = await prepararPlan(l.client, modelo, respaldo(3));
  const orden = [];
  const final = await aplicarPlan(l.client, modelo, respaldo(3), plan.huella, x => orden.push(x.aplicada));
  assert.deepEqual(orden, modelo.migraciones.slice(3).map(m => m.nombre));
  assert.deepEqual(final, { version:7, aplicaciones:4 });
  assert.equal(l.db.prepare('SELECT count(*) AS n FROM ruraldata_migraciones').get().n, 4);
  assert.equal(l.db.prepare('SELECT email_normalizado FROM usuarios WHERE id=?').get('u1').email_normalizado, null);
  assert.ok(l.tabla('sanidad_operaciones'));
});

test('detiene un catálogo parcialmente migrado y un respaldo de otro estado', async t => {
  const l = laboratorio(t);
  await assert.rejects(prepararPlan(l.client, modelo, respaldo(1)), /difiere del respaldo/);
  l.db.exec(modelo.migraciones[0].sentencias[0]);
  await assert.rejects(prepararPlan(l.client, modelo, respaldo(0)), /migraciones parciales/);
  assert.ok(l.modos.every(m => m === 'read'));
});

test('exige la huella del plan y rechaza un checksum de historial discrepante', async t => {
  const l = laboratorio(t);
  await assert.rejects(aplicarPlan(l.client, modelo, respaldo(0), 'otra-huella'), /huella/);
  assert.ok(l.modos.every(m => m === 'read'));
  for (const stmt of modelo.migraciones[0].sentencias) l.db.exec(stmt);
  l.db.exec(`CREATE TABLE ruraldata_migraciones (
    nombre TEXT NOT NULL PRIMARY KEY, checksum TEXT NOT NULL, aplicada_en TEXT NOT NULL
  )`);
  l.db.prepare('INSERT INTO ruraldata_migraciones VALUES (?,?,?)').run(modelo.migraciones[0].nombre,'otro','2026-01-01');
  await assert.rejects(prepararPlan(l.client, modelo, respaldo(1)), /registro de versiones/);
});

test('revierte solo la migración fallida y detiene la secuencia', async t => {
  const l = laboratorio(t, { cortarDespuesDe:s => s === modelo.migraciones[1].sentencias[0] });
  const plan = await prepararPlan(l.client, modelo, respaldo(0));
  await assert.rejects(aplicarPlan(l.client, modelo, respaldo(0), plan.huella), /Se revirtió 002/);
  assert.deepEqual(l.db.prepare('SELECT nombre FROM ruraldata_migraciones').all().map(r => r.nombre),
    [modelo.migraciones[0].nombre]);
  assert.equal(l.db.prepare("SELECT 1 FROM pragma_table_info('animales') WHERE name='version'").get(), undefined);
  assert.equal(l.tabla('txt_lista'), undefined);
});

test('si se pierde la confirmación, informa el resultado incierto y no ejecuta la siguiente versión', async t => {
  const l = laboratorio(t, { perderConfirmacion:true });
  const plan = await prepararPlan(l.client, modelo, respaldo(0));
  await assert.rejects(aplicarPlan(l.client, modelo, respaldo(0), plan.huella), /confirmación incierto en 001/);
  assert.equal(l.modos.filter(m => m === 'write').length, 1);
  const releido = await prepararPlan(l.client, modelo, respaldo(1));
  assert.equal(releido.detalle.version, 1);
});

test('bloquea datos con correo histórico equivalente aunque el catálogo sea válido', async t => {
  const l = laboratorio(t);
  l.db.exec(`INSERT INTO usuarios(id,nombre,email,password_hash,rol,establecimiento_id,fecha_registro)
    VALUES ('u2','QA','QA@EXAMPLE.INVALID','sintético','productor','campo','2026-01-01')`);
  const plan = await prepararPlan(l.client, modelo, respaldo(0));
  await assert.rejects(aplicarPlan(l.client, modelo, respaldo(0), plan.huella), /correos históricos equivalentes/);
  assert.equal(l.tabla('ruraldata_migraciones'), undefined);
});
