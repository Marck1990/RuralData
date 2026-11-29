import { crearPersistencia } from './persistencia-mvp.js';
import { crearSincronizador } from './sincronizador-mvp.js';
import { espacioProductor } from './identidad-mvp.js';
import { DatosInvalidos, modelos, prepararRegistro } from './modelos-mvp.js';
window.espacioProductorMvp=espacioProductor;

let persistencia,espacio,escritor=false,sincronizador,estadoActual='pendiente',firmaRechazos;
let cerrarLock, resolverInicio, paginaActiva=true;
const inicio = new Promise(resolve=>{resolverInicio=resolve;});
// La lectura local está disponible al cargar el módulo. El lock solo habilita escrituras.
const perfilInicial=obtenerSesion();
const paginaPublica=document.getElementById('formLogin') || document.getElementById('formRegistroUsuario');
const nombreLock=!paginaPublica && perfilInicial?.autenticacionMvp ? 'ruraldata-mvp-'+espacioProductor(perfilInicial) : null;
const lockListo = navigator.locks && nombreLock ? navigator.locks.request(nombreLock,{ifAvailable:true},async lock=>{
  escritor=!!lock && paginaActiva;
  resolverInicio();
  if(escritor)await new Promise(resolve=>{cerrarLock=resolve;});
}).catch(()=>resolverInicio()) : Promise.resolve().then(()=>resolverInicio());
void lockListo;
window.addEventListener('pagehide',()=>{
  paginaActiva=false;
  escritor=false;
  cerrarLock?.();
});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
window.addEventListener('storage',event=>{
  if(event.key!=='ruraldata_cierre_sesion_v2' || !event.newValue)return;
  const perfil=obtenerSesion(),cerrada=JSON.parse(event.newValue);
  if(perfil?.id===cerrada.id && perfil?.establecimientoId===cerrada.establecimientoId) {
    sessionStorage.setItem('ruraldata_sesion_productor_v2','null');
    location.href=location.pathname.includes('/pages/')?'../login.html':'login.html';
  }
});

function abrir() {
  const perfil=obtenerSesion();
  if(!perfil?.autenticacionMvp)throw new Error('Iniciá sesión una vez para habilitar el almacenamiento offline');
  const id=obtenerEstablecimientoActivo();
  if(!persistencia || espacio!==id) {
    espacio=id;persistencia=crearPersistencia({storage:localStorage,establecimientoId:id,validarRegistro:prepararRegistro});
    // Nunca adoptar automáticamente datos antiguos o de otra cuenta.
    sincronizador=crearSincronizador({persistencia,identidad:{id:perfil.id,establecimientoId:perfil.establecimientoId},
      identidadActual:()=>paginaActiva && escritor ? obtenerSesion() : null,notificar:mostrarEstado,
      alCargarAnimales:()=>document.dispatchEvent(new Event('ruraldata:animales-cargados'))});
  }
  return persistencia;
}
function adoptarSanidadHistorica(cache) {
  const guardados=cache.estado().registros;
  const historicos=obtenerSanidadHistorica().filter(registro=>!guardados[JSON.stringify(['sanidad',registro.id])]);
  const ids=new Set(historicos.map(registro=>registro.id));
  if(ids.size!==historicos.length || historicos.some(registro=>!registro.id)) {
    throw new Error('Datos inválidos: hay registros sanitarios históricos sin ID inequívoco');
  }
  if(historicos.length)cache.adoptar('sanidad',historicos);
}

function etiquetaCampo(campo) {
  const etiquetas={diasCarencia:'Días de carencia',tieneCarencia:'¿Tiene carencia?',pesoKg:'Peso en kg',
    fechaAplicacion:'Fecha de aplicación',fechaLiberacion:'Fecha de liberación',fechaProxima:'Próximo control',
    fechaNacimiento:'Fecha de nacimiento',fecha:'Fecha del pesaje',codigoRFID:'Código RFID',animalId:'Identificador del animal'};
  return etiquetas[campo] || campo.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,letra=>letra.toUpperCase());
}

function editorRechazo(op) {
  const detalle=document.createElement('details');
  detalle.className='mt-2';
  const titulo=document.createElement('summary');
  const entidad={animales:'Animal',pesajes:'Pesaje',sanidad:'Tratamiento'}[op.entidad];
  const identificacion=op.registro.caravanaVisual || op.registro.identificacion || op.registro.codigoRFID || op.registroId;
  titulo.textContent=`${entidad} · ${identificacion} · requiere corrección`;
  const motivo=document.createElement('p');
  motivo.textContent=op.rechazo.conflicto || op.rechazo.mensaje;
  detalle.open=Boolean(op.rechazo.conflicto);
  detalle.append(titulo,motivo);
  if (!escritor) return detalle;

  let campo=op.rechazo.campo;
  if (!campo) {
    try { prepararRegistro(op.entidad,op.registro); }
    catch(error) { campo=error.campo; }
  }
  const campos=modelos[op.entidad];
  if (campo && !Object.hasOwn(campos,campo)) {
    const aviso=document.createElement('p');
    aviso.textContent='El registro quedó guardado y requiere revisión de sus datos técnicos.';
    detalle.append(aviso);
    return detalle;
  }

  const form=document.createElement('form');
  form.className='d-grid gap-2 mb-2';
  const camposForm=document.createElement('div');
  camposForm.className='d-grid gap-2';
  const errorForm=document.createElement('div');
  errorForm.className='text-danger';
  errorForm.setAttribute('role','alert');
  const boton=document.createElement('button');
  boton.type='submit';boton.className='btn btn-sm btn-outline-success';
  boton.textContent='Guardar corrección';
  const controles=new Map();
  function agregarCampo(nombre) {
    if (!nombre || !Object.hasOwn(campos,nombre) || controles.has(nombre)) return;
    const etiqueta=document.createElement('label');
    etiqueta.textContent=etiquetaCampo(nombre)+(nombre.startsWith('fecha')?' (AAAA-MM-DD)':'');
    const tipo=nombre==='tieneCarencia' ? 'select' : nombre==='observaciones' ? 'textarea' : 'input';
    const control=document.createElement(tipo);
    control.className='form-control form-control-sm';
    const valor=op.registro[nombre];
    if (tipo==='select') {
      control.className='form-select form-select-sm';
      for (const [valorOpcion,texto] of [['','Seleccioná una opción'],['si','Sí'],['no','No']]) {
        const opcion=document.createElement('option');opcion.value=valorOpcion;opcion.textContent=texto;control.append(opcion);
      }
      control.value=[true,1].includes(valor)?'si':[false,0].includes(valor)?'no':'';
    } else {
      control.value=valor==null?'':String(valor);
      if (nombre==='diasCarencia' || nombre==='pesoKg') control.inputMode=nombre==='diasCarencia'?'numeric':'decimal';
      if (tipo==='textarea') control.rows=3;
    }
    controles.set(nombre,{control,inicial:control.value});
    etiqueta.append(control);camposForm.append(etiqueta);
  }
  for (const nombre of campo?[campo]:Object.keys(campos)) agregarCampo(nombre);
  form.append(camposForm,errorForm,boton);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if (!paginaActiva || !escritor || !obtenerSesion()?.autenticacionMvp) return;
    const cambios={};
    for (const [nombre,{control,inicial}] of controles) {
      const valor=control.value;
      const numerico=nombre==='diasCarencia' || nombre==='pesoKg';
      if (valor===inicial && !(numerico && typeof op.registro[nombre]==='string')) continue;
      if (nombre==='tieneCarencia') cambios[nombre]=valor===''?null:valor==='si';
      else if (numerico) cambios[nombre]=valor.trim()===''?null:Number(valor.replace(',','.'));
      else cambios[nombre]=valor;
    }
    try {
      if (!abrir().corregirRechazo(op.id,cambios)) {
        mostrarEstado('conflicto');
        return;
      }
    }
    catch(error) {
      agregarCampo(error.campo);
      errorForm.textContent=error.message;
      controles.get(error.campo)?.control.focus();
      return;
    }
    notificarDatos();
    mostrarEstado('pendiente');
    void window.RuralDataMvp.sincronizar();
  });
  detalle.append(form);
  return detalle;
}

function mostrarEstado(estado) {
  estadoActual=estado;
  const panel=document.getElementById('estadoSincronizacionMvp');if(!panel)return;
  const e=persistencia?.estado();
  const rechazos=e?.pendientes.filter(op=>op.rechazo && !op.rechazo.corregido) ?? [];
  const texto={sesion:'Sesión vencida: los datos siguen guardados. Iniciá sesión para sincronizar.',
    deshabilitado:'El servicio no pudo completar la sincronización. Los datos siguen guardados en este equipo.',
    offline:'Sin conexión: cambios guardados en este equipo.',conflicto:'Hay conflictos que requieren revisión.',
    rechazo:'Hay datos que requieren corrección.',pendiente:'Cambios pendientes de sincronizar.',listo:'Datos sincronizados.'};
  panel.querySelector('[data-estado]').textContent=(escritor?'':'Otra pestaña tiene la edición. ')+(texto[estado]||texto.pendiente)+
    (e ? ' Pendientes: '+e.pendientes.length+'.' : '')+(rechazos.length ? ` Para corregir: ${rechazos.length}.` : '');
  const listaRechazos=panel.querySelector('[data-rechazos]');
  const firma=JSON.stringify([escritor,rechazos.map(op=>[op.id,op.rechazo])]);
  if (firmaRechazos!==firma) {
    firmaRechazos=firma;
    listaRechazos.replaceChildren(...rechazos.map(editorRechazo));
  }
  const lista=panel.querySelector('[data-conflictos]');lista.replaceChildren();
  for(const [k,r] of Object.entries(e?.conflictos || {})) {
    const detalle=document.createElement('details');const titulo=document.createElement('summary');
    titulo.textContent='Revisar '+JSON.parse(k)[0]+' / '+r.id;detalle.append(titulo);
    const pre=document.createElement('pre');pre.textContent=JSON.stringify({local:e.registros[k],remoto:r},null,2);detalle.append(pre);
    if(!r.sinVersion && !rechazos.some(op=>op.clave===k))for(const [label,local]of [['Conservar mis cambios',true],['Aceptar remoto',false]]) {
      const btn=document.createElement('button');btn.type='button';btn.className='btn btn-sm btn-outline-secondary';btn.textContent=label;
      btn.onclick=()=>{if(escritor && confirm('¿'+label+' para este registro?')){persistencia.resolver(k,local);if(JSON.parse(k)[0]==='sanidad')sincronizador.invalidarSanidad();notificarDatos();mostrarEstado('pendiente');}};
      detalle.append(btn);
    }
    lista.append(detalle);
  }
}
function notificarDatos() {
  document.dispatchEvent(new Event('ruraldata:datos'));
}
window.RuralDataMvp={
  listo:inicio,
  get escritor(){return escritor;},
  estadoCargaAnimales(){
    if(!paginaActiva || !escritor || !obtenerSesion()?.autenticacionMvp || estadoActual==='sesion')return 'no_disponibles';
    abrir();
    const carga=sincronizador.estadoCargaAnimales();
    return carga==='pendiente' && estadoActual==='deshabilitado' ? 'no_disponibles' : carga;
  },
  get sanidadVerificada(){
    return paginaActiva && navigator.onLine!==false && obtenerSesion()?.autenticacionMvp &&
      sincronizador?.sanidadVerificada?.()===true;
  },
  animalesConCorreccionPendiente(){
    return abrir().estado().pendientes.filter(op=>op.entidad==='animales' && op.rechazo).map(op=>op.registroId);
  },
  estadoIdentificaciones(){
    const {pendientes,conflictos}=abrir().estado();
    return {
      pendientes:new Set(pendientes.filter(op=>op.entidad==='animales').map(op=>op.registroId)),
      conflictos:new Set(Object.keys(conflictos).map(clave=>JSON.parse(clave)).filter(([entidad])=>entidad==='animales').map(([,id])=>id))
    };
  },
  listar(entidad){
    const cache=abrir();
    const registros=cache.listar(entidad);
    if(entidad!=='sanidad')return registros;
    const guardados=cache.estado().registros;
    return [...registros,...obtenerSanidadHistorica().filter(registro=>!guardados[JSON.stringify(['sanidad',registro.id])])];
  },
  guardar(entidad,registros){
    if(!escritor)throw new Error('Edición bloqueada: usá una sola pestaña con Web Locks disponible');
    const cache=abrir();
    if(entidad==='sanidad')adoptarSanidadHistorica(cache);
    try { cache.guardarColeccion(entidad,registros); }
    catch(error) {
      if (error instanceof DatosInvalidos) throw new Error(`Datos inválidos en ${etiquetaCampo(error.campo).toLowerCase()}. ${error.message}`);
      throw error;
    }
    notificarDatos();mostrarEstado('pendiente');
  },
  async sincronizar(){
    await inicio;
    if(!escritor)return;
    try{
      const cache=abrir();
      adoptarSanidadHistorica(cache);
      const actual=sincronizador;
      const proceso=actual.sincronizar();
      notificarDatos();
      await proceso;
    }catch{sincronizador?.invalidarSanidad?.();mostrarEstado('deshabilitado');}
    finally{notificarDatos();}
  }
};
document.dispatchEvent(new Event('ruraldata:lista'));
document.addEventListener('DOMContentLoaded',()=>{
  if(paginaPublica || !obtenerSesion()?.autenticacionMvp)return;
  const panel=document.createElement('aside');panel.id='estadoSincronizacionMvp';panel.className='alert alert-light m-2';
  const estado=document.createElement('span');estado.dataset.estado='';estado.setAttribute('role','status');panel.append(estado);
  const boton=document.createElement('button');boton.type='button';boton.className='btn btn-sm btn-outline-success ms-2';boton.textContent='Sincronizar';
  boton.onclick=()=>window.RuralDataMvp.sincronizar();panel.append(boton);
  const login=document.createElement('a');login.href=location.pathname.includes('/pages/')?'../login.html':'login.html';login.textContent=' Iniciar sesión';panel.append(login);
  const rechazos=document.createElement('div');rechazos.dataset.rechazos='';panel.append(rechazos);
  const conflictos=document.createElement('div');conflictos.dataset.conflictos='';panel.append(conflictos);
  document.body.append(panel);mostrarEstado(estadoActual);
  void inicio.then(()=>{
    if(!paginaActiva)return;
    mostrarEstado(estadoActual);
    return window.RuralDataMvp.sincronizar();
  });
  // Solo pide API autenticada; todos los fallos conservan la cola.
  setInterval(()=>window.RuralDataMvp.sincronizar(),60000);
  let sanidadVerificada=window.RuralDataMvp.sanidadVerificada;
  setInterval(()=>{
    const vigente=window.RuralDataMvp.sanidadVerificada;
    if(vigente!==sanidadVerificada){sanidadVerificada=vigente;notificarDatos();}
  },5000);
});
window.addEventListener('online',()=>window.RuralDataMvp.sincronizar());
window.addEventListener('offline',()=>{sincronizador?.invalidarSanidad?.();notificarDatos();});
// Errores de cuota/JSON/edición se informan sin afirmar que hubo guardado.
window.addEventListener('error',event=>{
  if(/Quota|JSON|Edición bloqueada|Datos inválidos|almacenamiento offline/.test(event.message))alert('No se pudo guardar: '+event.message);
});
window.addEventListener('unhandledrejection',event=>{
  const mensaje=event.reason?.message || '';
  if(/Quota|JSON|Edición bloqueada|Datos inválidos|almacenamiento offline/.test(mensaje))alert('No se pudo guardar: '+mensaje);
});
