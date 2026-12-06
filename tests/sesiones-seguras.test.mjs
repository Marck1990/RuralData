import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { crearPersistencia } from '../js/persistencia-mvp.js';
import { crearSincronizador } from '../js/sincronizador-mvp.js';
import { espacioProductor } from '../js/identidad-mvp.js';
import * as modelos from '../js/modelos-mvp.js';
import { memoria } from './helpers.mjs';

const a = { id:'qa-a', establecimientoId:'campo-qa-a', autenticacionMvp:true };
const b = { id:'qa-b', establecimientoId:'campo-qa-b', autenticacionMvp:true };
const claveCierre = 'ruraldata_cierre_remoto_pendiente_v1';
const clavePestana = 'ruraldata_sesion_pestana_v3';
const cookieContexto = '__Host-ruraldata-contexto';
const fuente = nombre => readFileSync(new URL('../js/'+nombre+'.js', import.meta.url), 'utf8');

function laboratorio() {
  const localStorage = memoria(), cookies = new Map(), mensajes = new Set(), solicitudes = [];
  const servidor = { perfil:null, conectado:true, esperar:null };
  const fallas = { cuota:false, cookies:false };
  const setItem = localStorage.setItem;
  localStorage.setItem = (clave, valor) => {
    if (fallas.cuota && clave === claveCierre) throw new DOMException('Cuota agotada', 'QuotaExceededError');
    setItem(clave, valor);
  };
  const cache = perfil => crearPersistencia({storage:localStorage,establecimientoId:espacioProductor(perfil)});
  const animales = perfil => ({ id:'animal-'+perfil.id, caravanaVisual:perfil === a ? '00000001' : '00000002' });
  for (const perfil of [a,b]) cache(perfil).cambiar('animales', animales(perfil));
  const get = () => cache(servidor.perfil).listar('animales');

  class Canal {
    constructor() { mensajes.add(this); }
    postMessage(data) {
      for (const canal of mensajes) if (canal !== this) queueMicrotask(() => canal.onmessage?.({data}));
    }
  }

  function abrir(ruta='/pages/listar-animales.html', pestaña={}, {opener=null}={}) {
    const { sessionStorage=memoria(), name='' } = pestaña;
    const navegaciones = [], eventos = new EventTarget(), campos = new Map();
    const location = {pathname:ruta,replace(destino){navegaciones.push(destino);}};
    const document = Object.assign(new EventTarget(),{
      body:{hidden:false, inert:false, classList:{add(){},remove(){},contains(){return true;}}},
      getElementById:id=>campos.get(id) || null, querySelector:()=>null
    });
    Object.defineProperty(document, 'cookie', {
      get:()=>[...cookies].map(([clave,valor])=>clave+'='+valor).join('; '),
      set(valor) {
        if (fallas.cookies) return;
        const [parte,...atributos] = valor.split('; ');
        const [clave,contenido] = parte.split('=');
        assert.ok(atributos.includes('Secure') && atributos.includes('SameSite=Strict'));
        if (atributos.includes('Max-Age=0')) cookies.delete(clave);
        else cookies.set(clave,contenido);
      }
    });
    const window = {location,name,opener,addEventListener:eventos.addEventListener.bind(eventos),
      RuralDataMvp:{listar:entidad=>cache(servidor.perfil).listar(entidad)}};
    const fetch = async (url, opciones={}) => {
      const method=opciones.method ?? 'GET';
      const perfil=servidor.perfil;
      const solicitud={url,method,perfil,headers:opciones.headers,body:opciones.body};
      solicitudes.push(solicitud);
      if (!servidor.conectado) throw new Error('Sin red');
      if (servidor.esperar) await servidor.esperar(solicitud);
      if (url==='/api/sesion' && method==='POST') {
        servidor.perfil=JSON.parse(opciones.body).email==='qa-a@test.local' ? a : b;
        return Response.json({ok:true,perfil:servidor.perfil});
      }
      if (!perfil) return Response.json({}, {status:401});
      if (solicitud.headers?.['X-RuralData-Usuario'] && (perfil.id!==solicitud.headers['X-RuralData-Usuario'] ||
          perfil.establecimientoId!==solicitud.headers['X-RuralData-Establecimiento'])) return Response.json({}, {status:403});
      if (url==='/api/sesion' && method==='DELETE') {
        servidor.perfil=null;
        return Response.json({ok:true});
      }
      if (url==='/api/sesion') return Response.json({ok:true,perfil});
      const entidad=url.split('/').at(-1);
      if (method==='POST') {
        const {registro}=JSON.parse(opciones.body);
        return Response.json({ok:true,registro:{...registro,version:1}});
      }
      return Response.json({ok:true,[entidad]:entidad==='animales' ? get() : []});
    };
    const c = vm.createContext({window,location,document,localStorage,sessionStorage,fetch,AbortSignal,
      crypto:webcrypto,BroadcastChannel:Canal,Event,navigator:{locks:{request:async(_,__,fn)=>fn({})}},
      setTimeout(){},setInterval(){},crearPersistencia,espacioProductor,...modelos,
      crearSincronizador:opciones=>crearSincronizador({...opciones,fetcher:fetch})});
    for (const nombre of ['storage','auth']) vm.runInContext(fuente(nombre),c);
    async function ingresar(perfil) {
      for (const id of ['mensajeLogin','btnIngresarLogin','usuario','password']) campos.set(id,{value:''});
      campos.get('usuario').value=perfil.id+'@test.local';
      await c.iniciarSesion({preventDefault(){}});
      assert.equal(campos.get('mensajeLogin').textContent,undefined);
      assert.equal(c.obtenerSesion()?.id,perfil.id);
      return contextoPestaña();
    }
    function contextoPestaña() { return {sessionStorage,name:window.name}; }
    const integrar = () => vm.runInContext('(async()=>{'+fuente('integracion-mvp').replace(/^import .*;\r?\n/gm,'')+'})()',c);
    return {c,document,navegaciones,contextoPestaña,ingresar,integrar,eventos,sessionStorage};
  }
  return {abrir,localStorage,servidor,fallas,cookies,cache,solicitudes};
}

const ids = vista => Array.from(vista.c.obtenerAnimales(), animal=>animal.id);
function comprobarCerrada(vista) {
  assert.equal(vista.c.obtenerSesion(),null);
  assert.throws(()=>vista.c.obtenerAnimales(),/sesión/);
  assert.throws(()=>vista.c.obtenerSanidad(),/sesión/);
  assert.throws(()=>vista.c.obtenerLotesEmbarque(),/sesión/);
  assert.throws(()=>vista.c.obtenerDatos('ruraldata_reproduccion_'+espacioProductor(b)),/sesión/);
}

test('el cierre normal oculta de inmediato, invalida lecturas y completa el DELETE', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  const vista=l.abrir(undefined,contexto);
  assert.equal(await vista.c.verificarSesionActual(),true);
  vista.c.cerrarSesion();
  comprobarCerrada(vista);
  assert.ok(vista.document.body.hidden && vista.document.body.inert);
  assert.equal(vista.navegaciones.at(-1),'../login.html');
  assert.equal(vista.sessionStorage.getItem(clavePestana),null);
  assert.equal(await l.abrir('/login.html').c.finalizarCierreRemoto(),true);
  assert.equal(l.servidor.perfil,null);
  assert.equal(l.cache(a).estado().pendientes.length,1);
});

test('una pestaña nueva no usa el perfil antiguo ni una cookie de autenticación residual', async () => {
  const l=laboratorio();
  l.localStorage.setItem('ruraldata_contexto_offline_v2',JSON.stringify(b));
  const contexto=await l.abrir('/login.html').ingresar(a);
  const antigua=memoria();
  antigua.setItem('ruraldata_sesion_productor_v2',JSON.stringify(b));
  for (const candidata of [l.abrir(),l.abrir(undefined,{sessionStorage:antigua}),
    l.abrir(undefined,{sessionStorage:contexto.sessionStorage}),l.abrir(undefined,contexto,{opener:{}})]) {
    assert.equal(await candidata.c.verificarSesionActual(),false);
    comprobarCerrada(candidata);
  }
  assert.equal(l.solicitudes.length,1);
  const vista=l.abrir(undefined,contexto);
  assert.equal(await vista.c.verificarSesionActual(),true);
  assert.deepEqual(ids(vista),['animal-qa-a']);
  assert.throws(()=>vista.c.obtenerDatos('ruraldata_reproduccion_'+espacioProductor(b)),/establecimiento activo/);
});

test('dos vistas quedan cerradas sin red y reconectar nunca restaura el perfil B recordado', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  l.localStorage.setItem('ruraldata_contexto_offline_v2',JSON.stringify(b));
  const primera=l.abrir(undefined,contexto), segunda=l.abrir(undefined,contexto);
  for (const vista of [primera,segunda]) assert.equal(await vista.c.verificarSesionActual(),true);
  l.servidor.conectado=false;
  primera.c.cerrarSesion();
  comprobarCerrada(segunda);
  await Promise.resolve();
  assert.ok(segunda.document.body.hidden);
  assert.equal(segunda.navegaciones.at(-1),'../login.html');
  const login=l.abrir('/login.html');
  assert.equal(await login.c.finalizarCierreRemoto(),false);
  comprobarCerrada(l.abrir());
  l.servidor.conectado=true;
  assert.equal(await login.c.finalizarCierreRemoto(),true);
  const nueva=l.abrir('/pages/sanidad.html');
  assert.equal(await nueva.c.verificarSesionActual(),false);
  comprobarCerrada(nueva);
  for (const perfil of [a,b]) assert.equal(l.cache(perfil).estado().pendientes.length,1);
});

test('cuota de localStorage: el cierre persiste con la cookie separada y rechaza una recarga', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  const vista=l.abrir(undefined,contexto);
  assert.equal(await vista.c.verificarSesionActual(),true);
  const copia=memoria();
  copia.setItem(clavePestana,contexto.sessionStorage.getItem(clavePestana));
  l.fallas.cuota=true;
  l.servidor.conectado=false;
  assert.doesNotThrow(()=>vista.c.cerrarSesion());
  comprobarCerrada(vista);
  assert.ok(vista.document.body.hidden);
  assert.equal(l.localStorage.getItem(claveCierre),null);
  assert.match(l.cookies.get(cookieContexto),/^c-/);
  const intento=l.abrir('/pages/txt-snig.html',{sessionStorage:copia,name:contexto.name});
  assert.equal(await intento.c.verificarSesionActual(),false);
  comprobarCerrada(intento);
  const login=l.abrir('/login.html');
  assert.equal(await login.c.finalizarCierreRemoto(),false);
  assert.equal(l.servidor.perfil,a);
  l.servidor.conectado=true;
  assert.equal(await login.c.finalizarCierreRemoto(),true);
  assert.equal(l.cookies.has(cookieContexto),false);
  const nuevo=l.abrir(undefined,await login.ingresar(b));
  assert.equal(await nuevo.c.verificarSesionActual(),true);
  assert.deepEqual(ids(nuevo),['animal-qa-b']);
  const regreso=l.abrir(undefined,await l.abrir('/login.html').ingresar(a));
  assert.equal(await regreso.c.verificarSesionActual(),true);
  assert.deepEqual(ids(regreso),['animal-qa-a']);
});

test('sin persistencia del cierre, la vista queda bloqueada y reintenta al volver la red', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  const vista=l.abrir(undefined,contexto);
  await vista.c.verificarSesionActual();
  l.fallas.cookies=l.fallas.cuota=true;
  l.servidor.conectado=false;
  vista.c.cerrarSesion();
  comprobarCerrada(vista);
  assert.ok(vista.document.body.hidden);
  assert.equal(vista.navegaciones.length,0);
  await vista.c.recuperarCierreSinMarcador();
  l.servidor.conectado=true;
  const fin=vista.c.recuperarCierreSinMarcador();
  vista.eventos.dispatchEvent(new Event('online'));
  await fin;
  assert.equal(l.servidor.perfil,null);
  assert.ok(vista.navegaciones.includes('../login.html'));
});

test('la identidad se valida antes de montar una vista privada; el servidor puede rechazar el ámbito', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  const vista=l.abrir(undefined,contexto);
  let habilitar;
  l.servidor.esperar=()=>new Promise(resolve=>{habilitar=resolve;});
  let montajes=0;
  vista.c.alCargarVistaPrivada(()=>{montajes++;});
  vista.document.dispatchEvent(new Event('DOMContentLoaded'));
  const validacion=vista.c.verificarSesionActual();
  assert.ok(vista.document.body.hidden);
  assert.equal(montajes,0);
  comprobarCerrada(vista);
  habilitar();
  assert.equal(await validacion,true);
  assert.deepEqual(ids(vista),['animal-qa-a']);
  assert.equal(montajes,1);
  l.servidor.esperar=null;
  l.servidor.perfil=b;
  const recarga=l.abrir(undefined,contexto);
  assert.equal(await recarga.c.verificarSesionActual(),false);
  comprobarCerrada(recarga);
});

test('una respuesta válida en vuelo no reabre la vista después de cerrar sesión', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  const activa=l.abrir(undefined,contexto);
  await activa.c.verificarSesionActual();
  let responder;
  l.servidor.esperar=()=>new Promise(resolve=>{responder=resolve;});
  const inicial=l.abrir(undefined,contexto);
  const verificacion=inicial.c.verificarSesionActual();
  activa.c.cerrarSesion();
  responder();
  assert.equal(await verificacion,false);
  comprobarCerrada(inicial);
});

test('sin red se conserva la vista verificada, pero recargar exige volver a comprobar la sesión', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  const vista=l.abrir(undefined,contexto);
  assert.equal(await vista.c.verificarSesionActual(),true);
  l.servidor.conectado=false;
  assert.deepEqual(ids(vista),['animal-qa-a']);
  const recarga=l.abrir(undefined,contexto);
  assert.equal(await recarga.c.verificarSesionActual(),false);
  comprobarCerrada(recarga);
  l.servidor.conectado=true;
  const recuperada=l.abrir(undefined,contexto);
  assert.equal(await recuperada.c.verificarSesionActual(),true);
  assert.deepEqual(ids(recuperada),['animal-qa-a']);
});

test('un nuevo login invalida las pestañas anteriores y la cola de A no se envía con B', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  const vistaA=l.abrir(undefined,contexto);
  await vistaA.c.verificarSesionActual();
  await vistaA.integrar();
  let aviso, liberar;
  const iniciado=new Promise(resolve=>{aviso=resolve;});
  l.servidor.esperar=solicitud=>{
    if (solicitud.url==='/api/sesion' && solicitud.method==='GET' && solicitud.perfil===a) {
      aviso();
      return new Promise(resolve=>{liberar=resolve;});
    }
  };
  const sincronizando=vistaA.c.window.RuralDataMvp.sincronizar();
  await iniciado;
  const vistaB=l.abrir(undefined,await l.abrir('/login.html').ingresar(b));
  await vistaB.c.verificarSesionActual();
  await vistaB.integrar();
  liberar();
  await sincronizando;
  comprobarCerrada(vistaA);
  await vistaB.c.window.RuralDataMvp.sincronizar();
  const envios=l.solicitudes.filter(s=>s.method==='POST' && s.url==='/api/animales');
  assert.equal(envios.length,1);
  assert.equal(envios[0].headers['X-RuralData-Usuario'],b.id);
  assert.equal(JSON.parse(envios[0].body).registro.id,'animal-qa-b');
  assert.equal(l.cache(a).estado().pendientes.length,1);
  assert.equal(l.cache(b).estado().pendientes.length,0);
});

test('un 401 de sincronización oculta la vista y conserva la cola para reautenticar', async () => {
  const l=laboratorio();
  const contexto=await l.abrir('/login.html').ingresar(a);
  const vista=l.abrir(undefined,contexto);
  await vista.c.verificarSesionActual();
  await vista.integrar();
  l.servidor.perfil=null;
  await vista.c.window.RuralDataMvp.sincronizar();
  comprobarCerrada(vista);
  assert.equal(vista.navegaciones.at(-1),'../login.html');
  assert.equal(l.cache(a).estado().pendientes.length,1);
});
