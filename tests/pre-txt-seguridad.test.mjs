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
const a={id:'a',caravanaVisual:'91000001',version:1};
const b={id:'b',caravanaVisual:'91000002',version:1};
const carencia={id:'control-a',animalId:a.id,tieneCarencia:true,diasCarencia:20,fechaLiberacion:'2026-12-18',version:1};
const lineaA='[|A0000000858000091000001|28112026|123456|GUIA-123|.|.|.|.|.|.|.|.|.|.|]';
const lineaB=lineaA.replace('91000001','91000002');

function entorno() {
  const localStorage=memoria(),sessionStorage=memoria();

  const p=crearPersistencia({storage:localStorage,establecimientoId:'campo-qa'});
  for (const animal of [a,b]) p.recibir('animales',animal);
  const elementos=new Map();
  function crearElemento() {
    return {children:[],value:'',textContent:'',disabled:false,
      get innerHTML(){return this.html ?? '';},set innerHTML(valor){this.html=valor;this.children=[];},
      appendChild(nodo){this.children.push(nodo);},addEventListener(){},focus(){},select(){}};
  }
  for (const id of ['identificacionTxt','resultadoTxt','listaAnimalesTxt','totalAnimalesTxt','totalAptosTxt',
    'totalBloqueadosTxt','vistaPreviaTxt','btnDescargarTxt','estadoGeneracionTxt','numeroGuiaTxt']) elementos.set(id,crearElemento());
  elementos.get('numeroGuiaTxt').value='guia-123';
  const api={escritor:true,sanidadVerificada:true,estadoIdentificaciones:()=>({}),listar:entidad=>p.listar(entidad),async sincronizar(){}};
  const c=vm.createContext({window:{RuralDataMvp:api},localStorage,sessionStorage,crypto:webcrypto,setTimeout(){},
    document:{getElementById:id=>elementos.get(id),addEventListener(){},createElement:crearElemento},
    Date:class extends Date {constructor(...args){super(...(args.length?args:['2026-11-28T12:34:56']));}}});
  for (const archivo of ['storage','txt-snig']) vm.runInContext(readFileSync(new URL(`../js/${archivo}.js`,import.meta.url),'utf8'),c);
  simularSesionVerificada(c, perfil);
  const descargas=[];
  c.descargarContenidoTxt=(contenido,nombre)=>descargas.push({contenido,nombre});
  const elemento=id=>elementos.get(id);
  return {c,p,api,descargas,elemento,
    ingresar(lectura){elemento('identificacionTxt').value=lectura;c.agregarAnimalAListaTxt({preventDefault(){}});},
    contadores:()=>['totalAnimalesTxt','totalAptosTxt','totalBloqueadosTxt'].map(id=>Number(elemento(id).textContent)),
    filas:()=>elemento('listaAnimalesTxt').children.map(nodo=>nodo.innerHTML)};
}

async function conectarSanidad(e,ahora) {
  const sincronizador=crearSincronizador({persistencia:e.p,identidad:perfil,ahora,fetcher:async url=>{
    const entidad=url.split('/').at(-1);
    return Response.json(entidad==='sesion'?{ok:true,perfil}:{ok:true,[entidad]:[]});
  }});
  Object.defineProperty(e.api,'sanidadVerificada',{get:()=>sincronizador.sanidadVerificada()});
  await sincronizador.sincronizar();
}

test('Pre-TXT descarga la lista apta completa en el formato original y después de verificar',async()=>{
  const e=entorno();
  let verificaciones=0;
  e.api.sincronizar=async()=>{verificaciones++;assert.equal(e.descargas.length,0);};
  e.ingresar(a.caravanaVisual);e.ingresar(b.caravanaVisual);e.ingresar(b.caravanaVisual);
  assert.deepEqual(e.contadores(),[2,2,0]);
  assert.equal(e.elemento('btnDescargarTxt').disabled,false);
  assert.equal(e.elemento('vistaPreviaTxt').value,`${lineaA}\n${lineaB}`);
  await e.c.descargarTxtPreventivo();
  assert.equal(verificaciones,1);
  assert.equal(e.descargas[0].contenido,`${lineaA}\n${lineaB}`);
  assert.equal(e.c.obtenerHistorialTxt()[0].cantidadAnimales,2);
});

test('una lista mixta conserva el animal bloqueado y solo permite el TXT tras retirarlo manualmente',async()=>{
  const e=entorno();
  e.p.recibir('sanidad',carencia);
  e.ingresar(a.caravanaVisual);e.ingresar(b.caravanaVisual);
  assert.deepEqual(e.contadores(),[2,1,1]);
  assert.match(e.filas()[0],/BLOQUEADO[\s\S]*Carencia sanitaria vigente/);
  assert.match(e.filas()[0],/Quitar 91000001 de la lista/);
  assert.match(e.filas()[1],/APTO/);
  assert.equal(e.elemento('vistaPreviaTxt').value,'');
  assert.equal(e.elemento('btnDescargarTxt').disabled,true);
  await e.c.descargarTxtPreventivo();
  assert.equal(e.descargas.length,0);
  assert.equal(e.c.obtenerHistorialTxt().length,0);
  assert.equal(e.c.obtenerListaTxt().length,2);

  e.c.quitarAnimalListaTxt(e.c.obtenerListaTxt()[0].id);
  assert.deepEqual(e.contadores(),[1,1,0]);
  assert.equal(e.elemento('btnDescargarTxt').disabled,false);
  await e.c.descargarTxtPreventivo();
  assert.equal(e.descargas[0].contenido,lineaB);
  assert.equal(e.p.listar('sanidad').length,1);
  assert.equal(e.p.listar('animales').length,2);
});

test('Pre-TXT bloquea tanto una lectura ambigua como una identificación en conflicto',async()=>{
  const e=entorno();
  e.ingresar(a.caravanaVisual);e.ingresar(b.caravanaVisual);
  e.api.estadoIdentificaciones=()=>({conflictos:new Set([a.id]),pendientes:new Set([a.id])});
  e.c.actualizarPreparacionTxt();
  assert.match(e.filas()[0],/Identificación sin conciliar/);
  assert.deepEqual(e.contadores(),[2,1,1]);
  assert.equal(e.c.generarContenidoTxtPreventivo(),'');
  await e.c.descargarTxtPreventivo();
  assert.equal(e.descargas.length,0);

  e.p.recibir('animales',{id:'duplicado',caravanaVisual:a.caravanaVisual,version:1});
  e.ingresar(a.caravanaVisual);
  assert.equal(e.c.obtenerListaTxt().length,3);
  assert.match(e.filas()[2],/Identificación ambigua/);
  e.p.recibir('animales',{id:'duplicado',caravanaVisual:'91000003',version:2});
  e.c.actualizarPreparacionTxt();
  assert.match(e.filas()[2],/Identificación sin confirmar/);
  assert.equal(e.c.generarContenidoTxtPreventivo(),'');
});

test('un tratamiento pendiente vuelve no verificable una lista antes apta',async()=>{
  const e=entorno();
  await conectarSanidad(e,()=>1000);
  e.ingresar(a.caravanaVisual);
  assert.deepEqual(e.contadores(),[1,1,0]);
  e.p.cambiar('sanidad',{id:'tratamiento-pendiente',animalId:a.id,tieneCarencia:false,diasCarencia:0});
  await e.c.descargarTxtPreventivo();
  assert.deepEqual(e.contadores(),[1,0,1]);
  assert.match(e.filas()[0],/Aptitud no verificable/);
  assert.equal(e.descargas.length,0);
});

test('con una versión de integración anterior no se puede exportar una identificación sin verificar',async()=>{
  const e=entorno();
  delete e.api.estadoIdentificaciones;
  e.ingresar(a.caravanaVisual);
  assert.deepEqual(e.contadores(),[1,0,1]);
  assert.match(e.filas()[0],/No se pudo verificar la identificación/);
  await e.c.descargarTxtPreventivo();
  assert.equal(e.descargas.length,0);
});

test('el clic revalida antes de descargar aunque la vista previa aún muestre un estado vencido',async()=>{
  const e=entorno();
  let hora=1000;
  await conectarSanidad(e,()=>hora);
  e.ingresar(a.caravanaVisual);
  assert.equal(e.elemento('vistaPreviaTxt').value,lineaA);
  hora+=60000;
  await e.c.descargarTxtPreventivo();
  assert.deepEqual(e.contadores(),[1,0,1]);
  assert.equal(e.elemento('vistaPreviaTxt').value,'');
  assert.equal(e.elemento('btnDescargarTxt').disabled,true);
  assert.equal(e.descargas.length,0);
});

test('si el servidor descubre una carencia al verificar la descarga se bloquea el archivo completo',async()=>{
  const e=entorno();
  e.ingresar(a.caravanaVisual);e.ingresar(b.caravanaVisual);
  e.api.sincronizar=async()=>{e.p.recibir('sanidad',carencia);};
  await e.c.descargarTxtPreventivo();
  assert.deepEqual(e.contadores(),[2,1,1]);
  assert.equal(e.descargas.length,0);
  assert.match(e.elemento('estadoGeneracionTxt').textContent,/TXT bloqueado/);
});

test('si se cambia la selección durante la verificación se pide revisar la lista antes de descargar',async()=>{
  const e=entorno();
  e.ingresar(a.caravanaVisual);e.ingresar(b.caravanaVisual);
  let liberar;
  e.api.sincronizar=()=>new Promise(resolve=>{liberar=resolve;});
  const descarga=e.c.descargarTxtPreventivo();
  e.c.quitarAnimalListaTxt(e.c.obtenerListaTxt()[0].id);
  liberar();await descarga;
  assert.equal(e.descargas.length,0);
  assert.match(e.elemento('resultadoTxt').innerHTML,/La lista cambió/);
  assert.deepEqual(e.contadores(),[1,1,0]);
});

test('la descarga histórica recupera el texto y nombre originales con la lista actual bloqueada',()=>{
  const e=entorno();
  e.c.guardarHistorialTxtGenerado(`${lineaA}\r\n`,'archivo-original.txt',1);
  const [original]=e.c.obtenerHistorialTxt();
  e.api.sanidadVerificada=false;
  e.ingresar(a.caravanaVisual);
  e.api.sincronizar=()=>assert.fail('La descarga histórica no inicia una verificación');
  e.c.descargarTxtDesdeHistorial(original.id);
  assert.deepEqual(e.descargas,[{contenido:`${lineaA}\r\n`,nombre:'archivo-original.txt'}]);
  assert.deepEqual(e.c.obtenerHistorialTxt()[0],original);
  assert.equal(e.elemento('btnDescargarTxt').disabled,true);
});
