import { simularSesionVerificada } from './sesion-pruebas.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { aplicarCorreccion, calcularLiberacionSanitaria, prepararRegistro, problemaCarenciaSanitaria } from '../js/modelos-mvp.js';
import { crearPersistencia } from '../js/persistencia-mvp.js';
import { crearSincronizador } from '../js/sincronizador-mvp.js';
import { crearRegistrosHandler } from '../server/registros-handler.js';
import { configuracion, COOKIE, crearSesion } from '../server/auth.js';
import { envSintetico, llamar, memoria } from './helpers.mjs';
import { prepararArchivoExportacionTxt, revisarAnimalesExportacionTxt } from '../js/exportar-txt.js';

const actual = { id:'qa-a', establecimientoId:'campo-a', autenticacionMvp:true };
const a = { id:'a', caravanaVisual:'00001234', codigoRFID:'858000000001234', estado:'Activo', version:1 };
const porSufijo = { id:'b', caravanaVisual:'00005678', codigoRFID:'858000100001234', estado:'Activo', version:1 };
const prefijado = 'A0000000858000000001234';
const control = { id:'control-a', animalId:'a', producto:'Tratamiento QA', tieneCarencia:true,
  diasCarencia:30, fechaAplicacion:'2026-11-29', fechaLiberacion:'2026-12-29', version:1 };

function entorno(localStorage=memoria()) {
  const sessionStorage=memoria(), nodos=new Map();
  const crear=() => ({children:[],style:{},textContent:'',innerHTML:'',value:'',
    classList:{contains(){return true;},add(){},remove(){}},
    appendChild(el){this.children.push(el);},addEventListener(){},querySelectorAll(){return [];}});
  const campo=(id,valor='')=>{
    const el=crear();el.value=valor;nodos.set(id,el);return el;
  };
  const location={pathname:'/index.html',replace(ruta){this.ruta=ruta;}};

  const p=crearPersistencia({storage:localStorage,establecimientoId:'productor_qa-a_establecimiento_campo-a'});
  let conflictos=new Set();
  const api={listar:p.listar,guardar:p.guardarColeccion,sanidadVerificada:true,
    estadoIdentificaciones:()=>({conflictos}),problemaCarenciaSanitaria,calcularLiberacionSanitaria};
  const c=vm.createContext({window:{location,RuralDataMvp:api},localStorage,sessionStorage,
    document:{body:{hidden:false},addEventListener(){},getElementById:id=>nodos.get(id),createElement:crear,querySelectorAll(){return[];}},
    navigator:{},crypto:webcrypto,AbortSignal,setTimeout(){},console,
    Date:class extends Date {constructor(...args){super(...(args.length?args:['2026-11-29T12:00:00']));}}});
  for(const archivo of ['storage','identificacion','sanidad','embarque','txt-snig','lotes-embarque','app','auth']) {
    vm.runInContext(readFileSync(new URL('../js/'+archivo+'.js',import.meta.url),'utf8'),c);
  }
  simularSesionVerificada(c, actual);
  return {c,p,api,campo,nodos,localStorage,location,setConflictos:ids=>{conflictos=new Set(ids);}};
}

test('Buscar animal identifica el RFID completo antes del sufijo y reconoce su representación larga', () => {
  const e=entorno();
  for(const animal of [porSufijo,a])e.p.recibir('animales',animal);
  const resultado=e.campo('resultadoBusquedaAnimal');
  const mensaje=e.campo('mensajeBusquedaAnimal');
  const entrada=e.campo('identificacionBusqueda',a.codigoRFID);
  e.c.buscarAnimalDesdeFormulario();
  assert.match(resultado.innerHTML,/00001234/);
  assert.doesNotMatch(resultado.innerHTML,/00005678/);
  entrada.value=prefijado;
  e.c.buscarAnimalDesdeFormulario();
  assert.match(resultado.innerHTML,/00001234/);
  assert.equal(e.c.identificarAnimalSanidad(prefijado).animal.id,a.id);
  e.p.recibir('animales',{...a,id:'duplicado',codigoRFID:prefijado,caravanaVisual:'00001111'});
  e.c.buscarAnimalDesdeFormulario();
  assert.equal(resultado.innerHTML,'');
  assert.match(mensaje.innerHTML,/Identificación ambigua/);
  assert.equal(e.c.identificarAnimalSanidad(a.codigoRFID).ambiguo,true);
  assert.equal(e.c.buscarCoincidenciasFichaAnimal('00001235',e.p.listar('animales')).length,0);
});

test('la ficha por RFID escribe edición y pesaje en el animal elegido aunque haya un sufijo compartido', () => {
  const e=entorno();
  for(const animal of [porSufijo,a])e.p.recibir('animales',animal);
  e.campo('identificacionBusqueda',prefijado);
  e.campo('resultadoBusquedaAnimal');
  e.campo('mensajeBusquedaAnimal');
  e.c.buscarAnimalDesdeFormulario();
  const id=vm.runInContext('animalBuscadoActual.id',e.c);
  for(const [campo,valor] of Object.entries({CaravanaVisual:a.caravanaVisual,CodigoRFID:a.codigoRFID,
    CategoriaAnimal:'Vaca',SexoAnimal:'Hembra',RazaAnimal:'',FechaNacimientoAnimal:'',PropietarioAnimal:'',
    CampoAnimal:'',ObservacionesAnimal:'Ficha revisada'})) e.campo('editar'+campo,valor);
  e.c.guardarCambiosAnimalBuscado(id);
  assert.equal(e.p.listar('animales').find(animal=>animal.id===a.id).observaciones,'Ficha revisada');
  assert.equal(e.p.listar('animales').find(animal=>animal.id===porSufijo.id).observaciones,undefined);
  e.campo('fechaPesajeBusqueda_'+id,'2026-11-29');
  e.campo('pesoKgBusqueda_'+id,'350');
  e.campo('observacionPesajeBusqueda_'+id);
  e.campo('pesajeEditandoBusqueda_'+id);
  e.c.guardarPesajeAnimalIdentificacion(id);
  assert.equal(e.p.listar('pesajes')[0].animalId,a.id);
});

test('validación sanitaria exige calendario y cálculo coherentes y permite una rectificación explícita válida', () => {
  assert.equal(prepararRegistro('sanidad',control).valores.fecha_liberacion,'2026-12-29');
  for(const [cambios,campo] of [
    [{fechaLiberacion:'2026-11-28'},'fechaLiberacion'],
    [{fechaLiberacion:'2026-12-30'},'fechaLiberacion'],
    [{fechaAplicacion:'2026-02-30'},'fechaAplicacion'],
    [{fechaLiberacion:'2026-11-31'},'fechaLiberacion'],
    [{diasCarencia:0},'diasCarencia'],
    [{tieneCarencia:false},'diasCarencia'],
    [{tieneCarencia:false,diasCarencia:0},'fechaLiberacion']
  ]) assert.throws(()=>prepararRegistro('sanidad',{...control,...cambios}),{campo});
  const rectificado=aplicarCorreccion('sanidad',control,{diasCarencia:10,fechaLiberacion:'2026-12-09'});
  assert.equal(prepararRegistro('sanidad',rectificado).valores.fecha_liberacion,'2026-12-09');
  const explicito=aplicarCorreccion('sanidad',control,{diasCarencia:10,fechaLiberacion:'2026-12-01'});
  assert.equal(explicito.fechaLiberacion,'2026-12-01');
  assert.throws(()=>prepararRegistro('sanidad',explicito),{campo:'fechaLiberacion'});
  assert.equal(control.fechaLiberacion,'2026-12-29');
});

test('la API real rechaza una incoherencia sanitaria antes de iniciar una escritura', async () => {
  const usuario={id:actual.id,establecimiento_id:actual.establecimientoId,password_hash:'referencia-sintetica'};
  const config={...configuracion(envSintetico),id:usuario.id,hash:usuario.password_hash};
  const handler=crearRegistrosHandler('sanidad',{env:envSintetico,dbFactory:()=>({
    close(){},async execute(){return {rows:[usuario]};},
    async transaction(){assert.fail('Inició una transacción para sanidad incoherente');}
  })});
  const res=await llamar(handler,{method:'POST',
    headers:{cookie:COOKIE+'='+crearSesion(config),origin:config.origin,'content-type':'application/json'},
    body:{operacionId:'inconsistente',versionBase:null,registro:{...control,fechaLiberacion:'2026-11-28'}}
  });
  assert.equal(res.statusCode,400);
  assert.equal(res.body.campo,'fechaLiberacion');
});

test('la carencia histórica contradictoria sigue en el registro y bloquea Aptitud, Pre-TXT y Lotes tras recargar', () => {
  const e=entorno();
  const historico={...control,fechaLiberacion:'2026-11-28'};
  e.p.recibir('animales',a);
  e.p.recibir('sanidad',historico);
  const recarga=entorno(e.localStorage);
  const lectura={id:'lectura-a',animalId:a.id};
  assert.equal(recarga.c.obtenerResultadoEmbarque().aptos.length,0);
  assert.match(recarga.c.revisarListaTxt([lectura])[0].motivo,/fecha de liberación debe coincidir/);
  assert.equal(recarga.c.revisarIntegrantesLote([lectura])[0].estado,'no_apto');
  assert.deepEqual(recarga.p.listar('sanidad'),[historico]);
});

test('Aptitud por búsqueda y listado bloquean una identificación en conflicto aunque Sanidad esté verificada', async () => {
  const e=entorno();
  e.p.recibir('animales',a);
  e.setConflictos([a.id]);
  e.campo('identificacionEmbarque',prefijado);
  const salida=e.campo('resultadoBusquedaEmbarque');
  await e.c.verificarAptitudPorBusqueda();
  assert.match(salida.innerHTML,/NO APTO[\s\S]*Identificación sin conciliar/);
  assert.equal(e.c.obtenerResultadoEmbarque().aptos.length,0);
  assert.match(e.c.revisarListaTxt([{id:'t',animalId:a.id}])[0].motivo,/sin conciliar/);
  assert.match(e.c.revisarIntegrantesLote([{id:'l',animalId:a.id}])[0].motivoBloqueo,/sin conciliar/);
});

test('fallecido y baja posterior bloquean embarque sin perder ficha, historial ni la regla de Vendido', () => {
  const e=entorno();
  const lectura={id:'l',animalId:a.id};
  e.p.recibir('animales',{...a,estado:'Vendido'});
  assert.equal(e.c.obtenerResultadoEmbarque().aptos.length,1);
  e.p.recibir('pesajes',{id:'peso-a',animalId:a.id,pesoKg:350,version:1});
  e.p.recibir('animales',{...a,estado:'Fallecido',version:2});
  assert.equal(e.c.obtenerResultadoEmbarque().aptos.length,0);
  assert.match(e.c.revisarListaTxt([lectura])[0].motivo,/fallecido/);
  assert.match(e.c.revisarIntegrantesLote([lectura])[0].motivoBloqueo,/fallecido/);
  assert.ok(prepararArchivoExportacionTxt(revisarAnimalesExportacionTxt(e.p.listar('animales'),new Set()),new Date()));
  e.p.recibir('animales',{...a,version:3,eliminado_en:'2026-11-29T10:00:00Z'});
  assert.equal(e.c.obtenerResultadoEmbarque().aptos.length,0);
  assert.equal(e.c.revisarIntegrantesLote([lectura])[0].estado,'no_apto');
  assert.equal(e.p.listar('animales').length,0);
  e.campo('identificacionBusqueda',a.codigoRFID);
  const ficha=e.campo('resultadoBusquedaAnimal');
  e.campo('mensajeBusquedaAnimal');
  e.c.buscarAnimalDesdeFormulario();
  assert.match(ficha.innerHTML,/00001234/);
  assert.equal(e.c.obtenerAnimalPorId(a.id,{incluirBajas:true}).eliminado_en,'2026-11-29T10:00:00Z');
  assert.equal(e.p.listar('pesajes')[0].pesoKg,350);
});

test('el tablero presenta etiquetas no confiables como texto, incluidos caracteres legítimos', () => {
  const e=entorno();
  const grafica=e.campo('graficaCategorias');
  const etiqueta='Categoría Ñ <em>Etiqueta & campo</em>';
  const datos=e.c.contarPorCampo([{categoria:etiqueta},{categoria:'__proto__'}],'categoria');
  e.c.crearGraficaBarras('graficaCategorias',datos);
  assert.equal(grafica.children[0].children[0].children[0].textContent,etiqueta);
  assert.equal(grafica.children[0].innerHTML,'');
  assert.equal(datos['__proto__'],1);
  assert.equal(grafica.children[0].children[1].children[0].style.width,'50%');
});

test('el cierre sin red oculta la sesión y retiene el inventario hasta confirmar el cierre remoto', async () => {
  const e=entorno();
  e.p.recibir('animales',a);
  e.c.fetch=async()=>{throw Error('sin red');};
  e.c.cerrarSesion();
  assert.equal(e.c.obtenerSesion(),null);
  assert.equal(e.c.document.body.hidden,true);
  assert.equal(e.location.ruta,'login.html');
  assert.equal(await e.c.finalizarCierreRemoto(),false);
  assert.ok(e.localStorage.getItem('ruraldata_cierre_remoto_pendiente_v1'));
  e.c.fetch=async(_,opciones)=>{assert.equal(opciones.method,'DELETE');return {ok:true,status:200};};
  assert.equal(await e.c.finalizarCierreRemoto(),true);
  assert.equal(e.localStorage.getItem('ruraldata_cierre_remoto_pendiente_v1'),null);
  assert.equal(e.p.listar('animales')[0].id,a.id);
});

test('dos sesiones de un productor comparten versiones confirmadas y otro establecimiento conserva su inventario separado', async () => {
  const otraCuenta={id:'qa-b',establecimientoId:'campo-b',autenticacionMvp:true};
  const remotos=new Map([[actual.id,new Map()], [otraCuenta.id,new Map()]]);
  function sesion(perfil) {
    const storage=memoria();
    const p=crearPersistencia({storage,establecimientoId:perfil.establecimientoId,validarRegistro:prepararRegistro});
    const sync=crearSincronizador({persistencia:p,identidad:perfil,fetcher:async(ruta,opciones)=>{
      assert.equal(opciones.headers['X-RuralData-Establecimiento'],perfil.establecimientoId);
      if(ruta==='/api/sesion') return Response.json({ok:true,perfil});
      const entidad=ruta.split('/').at(-1);
      const bd=remotos.get(perfil.id);
      if(opciones.method==='POST'){
        const {registro,versionBase}=JSON.parse(opciones.body);
        const guardado={...registro,version:(versionBase??0)+1};
        bd.set(entidad,[guardado]);
        return Response.json({ok:true,registro:guardado});
      }
      return Response.json({ok:true,[entidad]:bd.get(entidad)??[]});
    }});
    return {p,sync};
  }
  const primerTelefono=sesion(actual), segundoTelefono=sesion(actual), otro=sesion(otraCuenta);
  primerTelefono.p.cambiar('animales',a);
  primerTelefono.p.cambiar('pesajes',{id:'peso-a',animalId:a.id,fecha:'2026-11-29',pesoKg:350});
  primerTelefono.p.cambiar('sanidad',control);
  await primerTelefono.sync.sincronizar();
  await segundoTelefono.sync.sincronizar();
  await otro.sync.sincronizar();
  for(const entidad of ['animales','pesajes','sanidad']){
    assert.equal(segundoTelefono.p.listar(entidad).length,1);
    assert.deepEqual(segundoTelefono.p.listar(entidad),primerTelefono.p.listar(entidad));
    assert.equal(otro.p.listar(entidad).length,0);
  }
});
