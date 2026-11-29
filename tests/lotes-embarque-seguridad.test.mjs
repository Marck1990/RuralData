import { simularSesionVerificada } from './sesion-pruebas.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { crearPersistencia } from '../js/persistencia-mvp.js';
import { crearSincronizador } from '../js/sincronizador-mvp.js';
import { memoria } from './helpers.mjs';

const perfil={id:'productor-qa',establecimientoId:'campo-qa',autenticacionMvp:true};
const a={id:'a',caravanaVisual:'91000001',codigoRFID:'858000091000001',version:1};
const b={id:'b',caravanaVisual:'91000002',version:1};
const carencia={id:'control-a',animalId:a.id,tieneCarencia:true,diasCarencia:20,fechaLiberacion:'2026-12-18',version:1};
const lineaA='[|A0000000858000091000001|28112026|123456|D123|.|.|.|.|.|.|.|.|.|.|]\n';
const lineaB=lineaA.replace('91000001','91000002');

function entorno(localStorage=memoria()) {
  const sessionStorage=memoria();

  const p=crearPersistencia({storage:localStorage,establecimientoId:perfil.establecimientoId});
  for (const animal of [a,b]) p.recibir('animales',animal);
  const elementos=new Map();
  for (const id of ['nombreLoteEmbarque','fechaLoteEmbarque','guiaLoteEmbarque','identificadorAnimalLoteEmbarque',
    'panelTrabajoLoteEmbarque','btnCerrarLoteEmbarque','estadoLoteActivoEmbarque','listaLotesEmbarque',
    'resultadoLecturaLoteEmbarque','estadoExportacionLoteEmbarque','btnExportarTxtLoteEmbarque','enlacesExportacionBloqueadaLote',
    'totalAnimalesLoteEmbarque','totalAptosLoteEmbarque','totalNoAptosLoteEmbarque','listaAnimalesAptosLoteEmbarque','listaAnimalesNoAptosLoteEmbarque']) {
    elementos.set(id,{innerHTML:'',textContent:'',value:'',disabled:false,classList:{add(){},remove(){}},focus(){},select(){},appendChild(){}});
  }
  const api={escritor:true,sanidadVerificada:true,estadoIdentificaciones:()=>({}),listar:entidad=>p.listar(entidad),async sincronizar(){}};
  const c=vm.createContext({window:{RuralDataMvp:api},localStorage,sessionStorage,crypto:webcrypto,setTimeout(){},confirm:()=>true,
    document:{getElementById:id=>elementos.get(id),addEventListener(){},createElement:()=>({innerHTML:''})},
    Date:class extends Date {constructor(...args){super(...(args.length?args:['2026-11-28T12:34:56']));}}});
  for (const archivo of ['storage','lotes-embarque']) vm.runInContext(readFileSync(new URL(`../js/${archivo}.js`,import.meta.url),'utf8'),c);
  simularSesionVerificada(c, perfil);
  const descargas=[];
  c.descargarArchivoTextoLoteEmbarque=(nombre,contenido)=>descargas.push({nombre,contenido});
  const elemento=id=>elementos.get(id);
  return {c,p,api,localStorage,descargas,elemento,
    crear(nombre='Lote QA'){
      elemento('nombreLoteEmbarque').value=nombre;
      elemento('fechaLoteEmbarque').value='2026-11-28';
      elemento('guiaLoteEmbarque').value='D123';
      c.crearLoteEmbarque();
      return c.obtenerLotesEmbarque().at(-1).id;
    },
    agregar(animal){elemento('identificadorAnimalLoteEmbarque').value=animal.codigoRFID || animal.caravanaVisual;c.agregarAnimalAlLoteEmbarque();},
    totales:()=>['totalAnimalesLoteEmbarque','totalAptosLoteEmbarque','totalNoAptosLoteEmbarque'].map(id=>Number(elemento(id).textContent)),
    bloqueados:()=>elemento('listaAnimalesNoAptosLoteEmbarque').innerHTML,
    estado:()=>elemento('estadoExportacionLoteEmbarque').textContent,
    exportarDeshabilitado:()=>elemento('btnExportarTxtLoteEmbarque').disabled};
}

async function verificarSanidad(e,ahora) {
  const sync=crearSincronizador({persistencia:e.p,identidad:perfil,ahora,fetcher:async url=>{
    const entidad=url.split('/').at(-1);
    return Response.json(entidad==='sesion'?{ok:true,perfil}:{ok:true,[entidad]:[]});
  }});
  Object.defineProperty(e.api,'sanidadVerificada',{get:()=>sync.sanidadVerificada()});
  e.api.sincronizar=()=>sync.sincronizar();
  await sync.sincronizar();
}

test('Lotes exporta a todos los integrantes aptos, con el orden y formato existentes',async()=>{
  const e=entorno();
  const lote=e.crear(); e.agregar(b); e.agregar(a); e.agregar(a);
  let verificaciones=0;
  e.api.sincronizar=async()=>{verificaciones++;assert.equal(e.descargas.length,0);};
  assert.deepEqual(e.totales(),[2,2,0]);
  assert.equal(e.exportarDeshabilitado(),false);
  await e.c.exportarTxtLoteEmbarque();
  assert.equal(verificaciones,1);
  assert.deepEqual(e.descargas,[{nombre:'ruraldata_lote_qa_2026-11-28.txt',contenido:lineaB+lineaA}]);
  assert.equal(e.c.obtenerLoteEmbarquePorId(lote).estado,'abierto');
});

test('una carencia en un lote mixto bloquea todo el TXT y se conserva hasta quitar la lectura',async()=>{
  const e=entorno();
  const lote=e.crear();e.agregar(a);e.agregar(b);
  const lecturas=JSON.stringify(e.c.obtenerAnimalesLotesEmbarque());
  e.p.recibir('sanidad',carencia);
  await e.c.exportarTxtLoteEmbarque();
  assert.equal(e.descargas.length,0);
  assert.deepEqual(e.totales(),[2,1,1]);
  assert.deepEqual({...e.c.obtenerResumenLoteEmbarque(lote)},{total:2,aptos:1,noAptos:1});
  assert.equal(e.exportarDeshabilitado(),true);
  assert.equal(e.elemento('enlacesExportacionBloqueadaLote').hidden,false);
  assert.match(e.bloqueados(),/NO APTO[\s\S]*Carencia sanitaria vigente[\s\S]*Quitar 91000001 del lote/);
  assert.match(e.estado(),/TXT bloqueado/);
  assert.equal(JSON.stringify(e.c.obtenerAnimalesLotesEmbarque()),lecturas);
  const [primera]=e.c.obtenerAnimalesLotesEmbarque();
  e.c.quitarAnimalDelLoteEmbarque(primera.id);
  assert.deepEqual(e.totales(),[1,1,0]);
  assert.equal(e.elemento('enlacesExportacionBloqueadaLote').hidden,true);
  await e.c.exportarTxtLoteEmbarque();
  assert.equal(e.descargas[0].contenido,lineaB);
  assert.equal(e.p.listar('animales').length,2);
  assert.equal(e.p.listar('sanidad').length,1);
});

test('un conflicto de identificación y un código TXT ambiguo son visibles y bloquean la exportación',async()=>{
  const e=entorno();
  e.crear();e.agregar(a);e.agregar(b);
  e.api.estadoIdentificaciones=()=>({conflictos:new Set([a.id])});
  await e.c.exportarTxtLoteEmbarque();
  assert.match(e.bloqueados(),/Identificación sin conciliar/);
  assert.deepEqual(e.totales(),[2,1,1]);
  assert.equal(e.descargas.length,0);

  e.api.estadoIdentificaciones=()=>({pendientes:new Set([a.id])});
  await e.c.exportarTxtLoteEmbarque();
  assert.match(e.bloqueados(),/Identificación pendiente de confirmación/);
  assert.equal(e.descargas.length,0);

  e.api.estadoIdentificaciones=()=>({});
  e.p.recibir('animales',{id:'otro',caravanaVisual:b.caravanaVisual,version:1});
  await e.c.exportarTxtLoteEmbarque();
  assert.match(e.bloqueados(),/Identificación ambigua/);
  assert.deepEqual(e.totales(),[2,1,1]);
  assert.equal(e.descargas.length,0);
});

test('un tratamiento pendiente o rechazado impide exportar aunque no declare una carencia',async()=>{
  const e=entorno();
  await verificarSanidad(e,()=>1000);
  e.crear();e.agregar(a);e.agregar(b);
  const pendiente=e.p.cambiar('sanidad',{id:'pendiente',animalId:a.id,tieneCarencia:false,diasCarencia:0});
  await e.c.exportarTxtLoteEmbarque();
  assert.deepEqual(e.totales(),[2,0,2]);
  assert.match(e.bloqueados(),/Aptitud no verificable/);
  e.p.rechazar(pendiente.id,'Datos inválidos','diasCarencia');
  await e.c.exportarTxtLoteEmbarque();
  assert.equal(e.descargas.length,0);
  assert.equal(e.p.estado().pendientes[0].id,pendiente.id);
});

test('el clic descarta una verificación vencida aunque el botón todavía estuviera habilitado',async()=>{
  const e=entorno();let ahora=1000;
  await verificarSanidad(e,()=>ahora);
  e.crear();e.agregar(a);
  assert.equal(e.exportarDeshabilitado(),false);
  ahora+=60000;
  await e.c.exportarTxtLoteEmbarque();
  assert.equal(e.descargas.length,0);
  assert.equal(e.exportarDeshabilitado(),true);
  assert.match(e.bloqueados(),/Aptitud no verificable/);
});

test('si llega una carencia al revalidar el lote se bloquea incluso la línea del otro animal',async()=>{
  const e=entorno();
  e.crear();e.agregar(a);e.agregar(b);
  e.api.sincronizar=async()=>{e.p.recibir('sanidad',carencia);};
  await e.c.exportarTxtLoteEmbarque();
  assert.deepEqual(e.totales(),[2,1,1]);
  assert.equal(e.descargas.length,0);
  assert.match(e.estado(),/TXT bloqueado/);
});

test('si se retira una lectura durante la revalidación se pide volver a exportar',async()=>{
  const e=entorno();
  e.crear();e.agregar(a);e.agregar(b);
  let continuar;
  e.api.sincronizar=()=>new Promise(resolve=>{continuar=resolve;});
  const proceso=e.c.exportarTxtLoteEmbarque();
  assert.equal(e.exportarDeshabilitado(),true);
  const [primera]=e.c.obtenerAnimalesLotesEmbarque();
  e.c.quitarAnimalDelLoteEmbarque(primera.id);
  continuar();await proceso;
  assert.equal(e.descargas.length,0);
  assert.match(e.estado(),/El lote cambió durante la verificación/);
  assert.deepEqual(e.totales(),[1,1,0]);
});

test('el lote y sus integrantes persisten tras recargar, con el mismo cierre y reapertura',async()=>{
  const e=entorno();
  const lote=e.crear();e.agregar(a);e.agregar(b);e.c.cerrarLoteEmbarqueActivo();
  const copias=JSON.stringify(e.c.obtenerAnimalesLotesEmbarque());
  const recarga=entorno(e.localStorage);
  recarga.c.seleccionarLoteEmbarque(lote);
  assert.equal(recarga.c.obtenerLoteEmbarquePorId(lote).estado,'cerrado');
  assert.equal(recarga.elemento('identificadorAnimalLoteEmbarque').disabled,true);
  assert.equal(JSON.stringify(recarga.c.obtenerAnimalesLotesEmbarque()),copias);
  recarga.p.recibir('sanidad',carencia);
  await recarga.c.exportarTxtLoteEmbarque();
  assert.deepEqual(recarga.totales(),[2,1,1]);
  assert.equal(recarga.descargas.length,0);
  recarga.c.cerrarLoteEmbarqueActivo();
  assert.equal(recarga.c.obtenerLoteEmbarquePorId(lote).estado,'abierto');
  assert.equal(recarga.elemento('identificadorAnimalLoteEmbarque').disabled,false);
  assert.equal(JSON.stringify(recarga.c.obtenerAnimalesLotesEmbarque()),copias);
});
