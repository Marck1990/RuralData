import assert from 'node:assert/strict';
import test from 'node:test';
import { validarDestino } from '../scripts/migraciones-turso.mjs';

const host = 'ruraldata-erickmarck.aws-us-east-1.turso.io';
const endpoint = `https://${host}`;

test('acepta el endpoint regional confirmado de RuralData', () => {
  assert.equal(validarDestino(`libsql://${host}`), endpoint);
  assert.equal(validarDestino(endpoint), endpoint);
  assert.equal(validarDestino(`${endpoint}/`), endpoint);
});

test('rechaza otros destinos y componentes no permitidos en la URL', () => {
  const urlsRechazadas = [
    'libsql://ruraldata-erickmarck.turso.io',
    'libsql://ruraldata-erickmarck.aws-us-west-2.turso.io',
    'libsql://ruraldata-otraorganizacion.aws-us-east-1.turso.io',
    'libsql://otrabase-erickmarck.aws-us-east-1.turso.io',
    `https://${host}.example.test`,
    `http://${host}`,
    `${endpoint}:8443`,
    `${endpoint}/otra`,
    `${endpoint}?opcion=valor`,
    `${endpoint}#fragmento`,
    `https://usuario@${host}`,
    `https://${host}@otra.turso.io`,
  ];

  for (const url of urlsRechazadas) {
    assert.throws(() => validarDestino(url), /destino no coincide/, `Se debe rechazar ${url}`);
  }
});
