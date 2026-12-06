import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { crearPersistencia } from '../js/persistencia-mvp.js';
import { prepararRegistro } from '../js/modelos-mvp.js';
import { crearSincronizador } from '../js/sincronizador-mvp.js';
import { crearRegistrosHandler } from '../server/registros-handler.js';
import { configuracion, crearSesion, cookieSesion } from '../server/auth.js';
import { envSintetico as env, productorSintetico as perfil, llamar, memoria } from './helpers.mjs';

function apiSimulada(responderPost) {
  const escrituras=[];
  const lecturas=[];
  const versiones=new Map();
  const fetcher=async (url,opciones)=>{
    const entidad=url.split('/').at(-1);
    if (entidad==='sesion') return Response.json({perfil});
    if (opciones.method!=='POST') {
      lecturas.push(entidad);
      return Response.json({ok:true,[entidad]:[]});
    }
    const op=JSON.parse(opciones.body);
    escrituras.push(op);
    const rechazo=await responderPost?.(entidad,op);
    if (rechazo) return rechazo;
    const version=(versiones.get(op.registro.id) ?? 0)+1;
    versiones.set(op.registro.id,version);
    return Response.json({ok:true,registro:{...op.registro,version}});
  };
  return {fetcher,escrituras,lecturas};
}

test('un HTTP 400 del handler conserva el alta, permite avanzar y reanuda dependientes tras corregir', async()=>{
  const usuario={id:perfil.id,establecimiento_id:perfil.establecimientoId,password_hash:perfil.hash};
  const handler=crearRegistrosHandler('animales',{env,dbFactory:()=>({
    execute:async()=>({rows:[usuario]}),close(){},transaction(){assert.fail('El 400 debe ocurrir antes de abrir una transacción');}
  })});
  const cookie=cookieSesion(crearSesion({...configuracion(env),...perfil})).split(';')[0];
  const api=apiSimulada(async (entidad,op)=>{
    if (entidad!=='animales' || (op.registro.observaciones?.length ?? 0)<=10000) return;
    const respuesta=await llamar(handler,{method:'POST',body:op,headers:{cookie,origin:env.RURALDATA_ALLOWED_ORIGIN,'content-type':'application/json'}});
    assert.equal(respuesta.statusCode,400);
    assert.equal(respuesta.body.campo,'observaciones');
    return Response.json(respuesta.body,{status:respuesta.statusCode});
  });
  const storage=memoria();
  const abrir=()=>crearPersistencia({storage,establecimientoId:perfil.establecimientoId});
  const p=abrir();
  const largo='x'.repeat(10001);
  const animal={id:'a',caravanaVisual:'91000001',observaciones:largo};
  const alta=p.cambiar('animales',animal);
  const edicion=p.cambiar('animales',{...animal,raza:'Hereford'});
  p.cambiar('animales',{id:'b',caravanaVisual:'91000002'});
  p.cambiar('pesajes',{id:'peso-a',animalId:'a',fecha:'2026-12-01',pesoKg:320});
  p.cambiar('pesajes',{id:'peso-b',animalId:'b',fecha:'2026-12-01',pesoKg:250});
  p.cambiar('sanidad',{id:'control-a',animalId:'a',tieneCarencia:false,diasCarencia:0});
  const estados=[];
  const conectar=persistencia=>crearSincronizador({persistencia,identidad:perfil,fetcher:api.fetcher,notificar:estado=>estados.push(estado)});

  const primero=conectar(p);
  await primero.sincronizar();
  assert.deepEqual(api.escrituras.map(op=>op.registro.id),['a','b','peso-b']);
  assert.deepEqual(api.lecturas,['animales','pesajes','sanidad']);
  assert.equal(primero.sanidadVerificada(),false);
  assert.deepEqual(estados,['rechazo']);

  const recarga=abrir();
  const siguiente=conectar(recarga);
  await siguiente.sincronizar();
  assert.equal(api.escrituras.length,3);
  assert.equal(recarga.listar('animales').find(registro=>registro.id==='a').observaciones,largo);
  assert.deepEqual(recarga.estado().pendientes.map(op=>op.registroId),['a','a','peso-a','control-a']);
  assert.equal(recarga.estado().pendientes[0].rechazo.campo,'observaciones');
  assert.throws(()=>recarga.corregirRechazo(alta.id,{observaciones:largo+'x'}),/10.000/);
  recarga.corregirRechazo(alta.id,{observaciones:'Nota corregida'});
  const [corregida,dependiente]=recarga.estado().pendientes;
  assert.equal(corregida.id,alta.id);
  assert.equal(dependiente.id,edicion.id);
  assert.equal(dependiente.dependeDe,alta.id);
  assert.equal(dependiente.registro.observaciones,'Nota corregida');
  assert.equal(dependiente.registro.raza,'Hereford');
  assert.equal(siguiente.sanidadVerificada(),false);

  await siguiente.sincronizar();
  assert.deepEqual(api.escrituras.map(op=>op.registro.id),['a','b','peso-b','a','a','peso-a','control-a']);
  assert.equal(recarga.estado().pendientes.length,0);
  assert.equal(estados.at(-1),'listo');
  assert.equal(siguiente.sanidadVerificada(),true);
});

test('la validación de nuevas operaciones es atómica y conserva el histórico inválido para corregirlo', async()=>{
  const p=crearPersistencia({storage:memoria(),establecimientoId:perfil.establecimientoId,validarRegistro:prepararRegistro});
  const invalido={id:'sanidad-antigua',animalId:'a',tieneCarencia:true,diasCarencia:'7',fechaAplicacion:'2026-12-01',fechaLiberacion:'2026-12-02'};
  assert.throws(()=>p.guardarColeccion('animales',[
    {id:'a',caravanaVisual:'91000001'},{id:'b',caravanaVisual:'91000002',observaciones:'x'.repeat(10001)}
  ]),{campo:'observaciones'});
  assert.throws(()=>p.guardarColeccion('sanidad',[{...invalido,diasCarencia:1.5}]),{campo:'diasCarencia'});
  assert.equal(p.estado().pendientes.length,0);

  p.adoptar('sanidad',[invalido]);
  const [op]=p.estado().pendientes;
  assert.equal(p.listar('sanidad')[0].diasCarencia,'7');
  assert.equal(op.rechazo.campo,'diasCarencia');
  const api=apiSimulada();
  const sync=crearSincronizador({persistencia:p,identidad:perfil,fetcher:api.fetcher});
  await sync.sincronizar();
  assert.equal(api.escrituras.length,0);
  assert.equal(sync.sanidadVerificada(),false);

  assert.throws(()=>p.corregirRechazo(op.id,{diasCarencia:0}),{campo:'diasCarencia'});
  p.corregirRechazo(op.id,{diasCarencia:7});
  assert.equal(p.listar('sanidad')[0].fechaLiberacion,'2026-12-08');
  assert.equal(sync.sanidadVerificada(),false);
  await sync.sincronizar();
  assert.equal(api.escrituras[0].registro.fechaLiberacion,'2026-12-08');
  assert.equal(sync.sanidadVerificada(),true);
});

test('la corrección respeta ediciones posteriores explícitas y el bloqueo del animal dura hasta su confirmación', async()=>{
  const p=crearPersistencia({storage:memoria(),establecimientoId:perfil.establecimientoId});
  const animal={id:'a',caravanaVisual:'91000001',observaciones:'anterior'};
  const op=p.cambiar('animales',animal);
  p.cambiar('animales',{...animal,observaciones:'edición posterior'});
  p.cambiar('animales',{id:'b',caravanaVisual:'91000002'});
  p.rechazar(op.id,'Campo demasiado extenso','observaciones');

  const c=vm.createContext({window:{RuralDataMvp:{sanidadVerificada:true,
    animalesConCorreccionPendiente:()=>p.estado().pendientes.filter(op=>op.rechazo).map(op=>op.registroId)}}});
  vm.runInContext(readFileSync(new URL('../js/storage.js',import.meta.url),'utf8'),c);
  c.obtenerAnimales=()=>p.listar('animales');
  c.obtenerSanidad=()=>[];
  assert.equal(c.obtenerBloqueosSanitariosMvp().a.aptitudNoVerificable,true);
  assert.equal(c.obtenerBloqueosSanitariosMvp().b,undefined);
  p.corregirRechazo(op.id,{observaciones:'corregida'});
  assert.equal(p.listar('animales')[0].observaciones,'edición posterior');
  assert.equal(c.obtenerBloqueosSanitariosMvp().a.aptitudNoVerificable,true);
  p.confirmar(op.id,{...animal,version:1,observaciones:'corregida'});
  assert.equal(p.listar('animales')[0].observaciones,'edición posterior');
  assert.equal(c.obtenerBloqueosSanitariosMvp().a.aptitudNoVerificable,true);
  const siguiente=p.estado().pendientes[0];
  p.confirmar(siguiente.id,{...siguiente.registro,version:2});
  assert.equal(c.obtenerBloqueosSanitariosMvp().a,undefined);
});

test('corregir un tratamiento anterior no borra una carencia anotada en una edición posterior',()=>{
  const p=crearPersistencia({storage:memoria(),establecimientoId:perfil.establecimientoId});
  const tratamiento={id:'control',animalId:'a',tieneCarencia:'sin definir',diasCarencia:0,fechaAplicacion:'2026-12-01'};
  const anterior=p.cambiar('sanidad',tratamiento);
  const posterior=p.cambiar('sanidad',{...tratamiento,diasCarencia:7,fechaLiberacion:'2026-12-08'});
  p.rechazar(anterior.id,'Indicá si el tratamiento tiene carencia','tieneCarencia');
  p.corregirRechazo(anterior.id,{tieneCarencia:false});
  assert.equal(p.estado().pendientes[1].id,posterior.id);
  assert.equal(p.listar('sanidad')[0].diasCarencia,7);
  assert.equal(p.listar('sanidad')[0].fechaLiberacion,'2026-12-08');
});

function consultarAptitud(p,sync,animal) {
  const c=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){},RuralDataMvp:{
    estadoIdentificaciones:()=>({}),
    get sanidadVerificada(){return sync.sanidadVerificada();}
  }},Date:class extends Date{constructor(...args){super(...(args.length?args:['2026-11-28T12:00:00']));}}});
  for (const archivo of ['storage','embarque','lotes-embarque','txt-snig']) {
    vm.runInContext(readFileSync(new URL(`../js/${archivo}.js`,import.meta.url),'utf8'),c);
  }
  c.obtenerAnimales=()=>[animal];
  c.obtenerSanidad=()=>p.listar('sanidad');
  return ()=>{
    const lectura={animalId:animal.id};
    return {
      embarque:c.obtenerResultadoEmbarque().aptos.length===1,
      lote:c.revalidarAnimalLoteEmbarque(lectura,[animal],c.obtenerBloqueosSanitariosMvp()).estado==='apto',
      txt:!c.revisarListaTxt([lectura])[0].motivo
    };
  };
}

test('el HTTP 400 y los ACK conservan la liberación posterior del 26/02/2027 incluso tras recargar',async()=>{
  const storage=memoria();
  const abrir=()=>crearPersistencia({storage,establecimientoId:perfil.establecimientoId});
  const inicial=abrir();
  const animal={id:'a',caravanaVisual:'91000001'};
  const tratamiento={id:'control',animalId:animal.id,tieneCarencia:true,diasCarencia:'7',
    fechaAplicacion:'2026-10-29',fechaLiberacion:'2026-11-05'};
  const primera=inicial.cambiar('sanidad',tratamiento);
  const siguiente=inicial.cambiar('sanidad',{...tratamiento,fechaLiberacion:'2027-02-26'});
  const ultima=inicial.cambiar('sanidad',{...tratamiento,fechaLiberacion:'2027-02-26',dosis:'Dosis posterior'});
  let liberar, aviso;
  const enviandoSiguiente=new Promise(resolve=>{aviso=resolve;});
  const api=apiSimulada(async(_entidad,op)=>{
    if(typeof op.registro.diasCarencia==='string')return Response.json({ok:false,error:'Días inválidos',campo:'diasCarencia'},{status:400});
    if(op.operacionId===siguiente.id)await new Promise(resolve=>{liberar=resolve;aviso();});
  });
  const estados=[];
  const conectar=persistencia=>crearSincronizador({persistencia,identidad:perfil,fetcher:api.fetcher,notificar:estado=>estados.push(estado)});
  await conectar(inicial).sincronizar();
  assert.equal(estados.at(-1),'rechazo');
  assert.equal(api.escrituras.length,1);

  const p=abrir();
  const sync=conectar(p);
  const aptitud=consultarAptitud(p,sync,animal);
  const bloqueado={embarque:false,lote:false,txt:false};
  assert.deepEqual(aptitud(),bloqueado);
  p.corregirRechazo(primera.id,{diasCarencia:7});
  const pendientes=abrir().estado().pendientes;
  assert.deepEqual(pendientes.map(op=>op.id),[primera.id,siguiente.id,ultima.id]);
  assert.deepEqual(pendientes.map(op=>op.registro.fechaLiberacion),['2026-11-05','2027-02-26','2027-02-26']);
  assert.equal(p.listar('sanidad')[0].dosis,'Dosis posterior');

  const proceso=sync.sincronizar();
  await enviandoSiguiente;
  try {
    assert.equal(p.estado().pendientes[0].versionBase,1);
    assert.equal(p.listar('sanidad')[0].fechaLiberacion,'2027-02-26');
    assert.deepEqual(aptitud(),bloqueado);
    assert.equal(estados.includes('listo'),false);
  } finally { liberar(); }
  await proceso;
  assert.equal(estados.at(-1),'listo');
  assert.equal(sync.sanidadVerificada(),true);
  assert.equal(p.estado().pendientes.length,0);
  assert.equal(abrir().listar('sanidad')[0].version,3);
  assert.equal(abrir().listar('sanidad')[0].fechaLiberacion,'2027-02-26');
  assert.deepEqual(aptitud(),bloqueado);
});

test('una edición sanitaria posterior válida puede acortar la carencia',async()=>{
  const p=crearPersistencia({storage:memoria(),establecimientoId:perfil.establecimientoId});
  const animal={id:'a',caravanaVisual:'91000001'};
  const tratamiento={id:'control',animalId:animal.id,tieneCarencia:true,diasCarencia:'30',
    fechaAplicacion:'2026-11-01',fechaLiberacion:'2026-12-01'};
  const anterior=p.cambiar('sanidad',tratamiento);
  p.cambiar('sanidad',{...tratamiento,diasCarencia:20,fechaLiberacion:'2026-11-21'});
  p.rechazar(anterior.id,'Días inválidos','diasCarencia');
  p.corregirRechazo(anterior.id,{diasCarencia:30});
  const sync=crearSincronizador({persistencia:p,identidad:perfil,fetcher:apiSimulada().fetcher});
  const aptitud=consultarAptitud(p,sync,animal);
  assert.deepEqual(aptitud(),{embarque:false,lote:false,txt:false});
  await sync.sincronizar();
  assert.equal(p.listar('sanidad')[0].fechaLiberacion,'2026-11-21');
  assert.deepEqual(aptitud(),{embarque:true,lote:true,txt:true});
});

test('un conflicto de carencia incompatible conserva las dos operaciones y bloquea después de recargar',async()=>{
  const storage=memoria();
  const abrir=()=>crearPersistencia({storage,establecimientoId:perfil.establecimientoId});
  const p=abrir();
  const animal={id:'a',caravanaVisual:'91000001'};
  const tratamiento={id:'control',animalId:animal.id,tieneCarencia:true,diasCarencia:'desconocido',
    fechaAplicacion:'2026-10-29',fechaLiberacion:'2026-11-05'};
  const anterior=p.cambiar('sanidad',tratamiento);
  const fechaPosterior={...tratamiento,fechaLiberacion:'2027-02-26'};
  const posterior=p.cambiar('sanidad',fechaPosterior);
  p.rechazar(anterior.id,'Días inválidos','diasCarencia');
  assert.equal(p.corregirRechazo(anterior.id,{diasCarencia:7}),false);

  const recarga=abrir();
  const ops=recarga.estado().pendientes;
  assert.deepEqual(ops.map(op=>op.id),[anterior.id,posterior.id]);
  assert.deepEqual(ops.map(op=>op.registro),[tratamiento,fechaPosterior]);
  assert.match(ops[0].rechazo.conflicto,/conflicto/i);
  assert.equal(ops[1].dependeDe,anterior.id);
  assert.deepEqual(recarga.listar('sanidad')[0],fechaPosterior);
  const estados=[];
  const api=apiSimulada();
  const sync=crearSincronizador({persistencia:recarga,identidad:perfil,fetcher:api.fetcher,notificar:e=>estados.push(e)});
  await sync.sincronizar();
  assert.equal(api.escrituras.length,0);
  assert.equal(estados.at(-1),'conflicto');
  assert.equal(sync.sanidadVerificada(),false);
  assert.deepEqual(consultarAptitud(recarga,sync,animal)(),{embarque:false,lote:false,txt:false});
});

test('un 400 sin JSON queda en revisión, una respuesta 503 y un corte de red mantienen sus propios estados', async()=>{
  const p=crearPersistencia({storage:memoria(),establecimientoId:perfil.establecimientoId});
  p.cambiar('pesajes',{id:'peso',animalId:'a',fecha:'2026-12-01',pesoKg:250});
  const api=apiSimulada(()=>new Response('Validación del servidor',{status:400}));
  const estados=[];
  let fallo;
  const sync=crearSincronizador({persistencia:p,identidad:perfil,notificar:estado=>estados.push(estado),fetcher:(url,op)=>{
    if (fallo==='servicio') return Response.json({ok:false},{status:503});
    if (fallo==='conexión') throw new TypeError('Red interrumpida');
    return api.fetcher(url,op);
  }});
  await sync.sincronizar();
  assert.equal(estados.at(-1),'rechazo');
  assert.equal(p.estado().pendientes[0].rechazo.mensaje,'La API rechazó los datos del registro');
  assert.equal(sync.sanidadVerificada(),true);
  fallo='servicio';await sync.sincronizar();
  fallo='conexión';await sync.sincronizar();
  assert.deepEqual(estados,['rechazo','deshabilitado','offline']);
  assert.equal(p.estado().pendientes.length,1);
});
