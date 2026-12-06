import { aplicarCorreccion, DatosInvalidos, modelos, prepararRegistro } from './modelos-mvp.js';

const camposCarencia=['tieneCarencia','diasCarencia','fechaAplicacion','fechaLiberacion'];
const normalizaDias=(campo,antes,despues)=>campo==='diasCarencia' && typeof antes==='string' &&
  antes.trim()!=='' && Number(antes)===despues;

// Núcleo local: un único sobre conserva registros, operaciones y conflictos.
export function crearPersistencia({storage,establecimientoId,crearId=()=>crypto.randomUUID(),validarRegistro}) {
  if (!establecimientoId) throw new Error('Falta establecimiento estable');
  const clave='ruraldata_mvp_v1_'+establecimientoId;
  const llave=(entidad,id)=>JSON.stringify([entidad,id]);
  const leer=()=>{
    const texto=storage.getItem(clave);
    return texto ? JSON.parse(texto) : {registros:{},pendientes:[],conflictos:{}};
  };
  const guardar=e=>storage.setItem(clave,JSON.stringify(e));
  function encolar(e,entidad,registro,permitirHistoricoInvalido=false) {
    if (!registro.id) throw new Error('Debe conservarse el ID del registro');
    let rechazo;
    try { validarRegistro?.(entidad,registro); }
    catch(error) {
      if (!permitirHistoricoInvalido || !(error instanceof DatosInvalidos)) throw error;
      rechazo={mensaje:error.message,campo:error.campo};
    }
    const k=llave(entidad,registro.id);
    const anteriores=e.pendientes.filter(p=>p.clave===k);
    const anterior=e.registros[k];
    const op={id:crearId(),clave:k,entidad,registroId:registro.id,
      versionBase:anteriores.length ? null : (anterior?.version ?? null),
      dependeDe:anteriores.at(-1)?.id ?? null,registro:{...registro}};
    rechazo ??= anteriores.find(p=>p.rechazo?.corregido)?.rechazo;
    if (rechazo) op.rechazo=rechazo;
    e.registros[k]={...registro}; e.pendientes.push(op); return op;
  }
  return {
    estado:leer,
    listar(entidad,{incluirBajas=false}={}) {
      return Object.entries(leer().registros).filter(([k,r])=>JSON.parse(k)[0]===entidad && (incluirBajas || !r.eliminado_en)).map(([,r])=>r);
    },
    cambiar(entidad,registro) {const e=leer(); const op=encolar(e,entidad,registro); guardar(e);return op;},
    guardarColeccion(entidad,registros) {
      const e=leer();const ids=new Set();
      for(const r of registros) {
        if(!r.id || ids.has(r.id)) throw new Error('ID ausente o duplicado'); ids.add(r.id);
        const anterior=e.registros[llave(entidad,r.id)];
        if(JSON.stringify(anterior)!==JSON.stringify(r)) encolar(e,entidad,r);
      }
      for(const [k,r] of Object.entries(e.registros)) {
        if(JSON.parse(k)[0]===entidad && !r.eliminado_en && !ids.has(r.id)) {
          encolar(e,entidad,{...r,eliminado_en:new Date().toISOString()});
        }
      }
      guardar(e);
    },
    adoptar(entidad,registros) {
      const e=leer();
      for(const r of registros) if(!e.registros[llave(entidad,r.id)]) {
        // Los datos antiguos no tienen una versión remota comprobada.
        const copia={...r};delete copia.version;encolar(e,entidad,copia,true);
      }
      guardar(e);
    },
    recibir(entidad,remoto) {
      if(!remoto.id || !Number.isInteger(remoto.version) || remoto.version<1) throw new Error('Registro remoto inválido');
      const e=leer(),k=llave(entidad,remoto.id);
      const pendiente=e.pendientes.find(p=>p.clave===k);
      if(pendiente) {
        if(remoto.version>(pendiente.versionBase ?? 0) && remoto.version>(e.conflictos[k]?.version ?? 0)) e.conflictos[k]={...remoto};
      } else if(!e.registros[k] || remoto.version>e.registros[k].version) e.registros[k]={...e.registros[k],...remoto};
      guardar(e);
    },
    conflicto(opId,remoto,mensaje) {
      const e=leer(),op=e.pendientes.find(p=>p.id===opId);if(!op)return;
      e.conflictos[op.clave]=remoto ? {...remoto,mensaje} : {id:op.registroId,mensaje,sinVersion:true};guardar(e);
    },
    rechazar(opId,mensaje,campo) {
      const e=leer(),op=e.pendientes.find(p=>p.id===opId);if(!op)return;
      op.rechazo={mensaje,campo};guardar(e);
    },
    corregirRechazo(opId,cambios) {
      const e=leer(),indice=e.pendientes.findIndex(p=>p.id===opId);
      const op=e.pendientes[indice];
      if (!op?.rechazo || op.rechazo.corregido) throw new Error('El rechazo ya no está pendiente de corrección');
      for (const campo of Object.keys(cambios)) {
        if (!Object.hasOwn(modelos[op.entidad],campo)) throw new Error('Este campo requiere revisión');
      }
      let anterior=op.registro;
      const corregido=aplicarCorreccion(op.entidad,anterior,cambios);
      prepararRegistro(op.entidad,corregido);
      if (op.entidad==='sanidad' && camposCarencia.some(campo=>Object.hasOwn(cambios,campo)) &&
          (corregido.tieneCarencia || corregido.diasCarencia>0 || corregido.fechaLiberacion)) {
        if (!corregido.fechaAplicacion) throw new DatosInvalidos('fechaAplicacion','Indicá la fecha de aplicación');
        const calculada=aplicarCorreccion('sanidad',corregido,{diasCarencia:corregido.diasCarencia}).fechaLiberacion;
        if (!calculada) throw new DatosInvalidos('diasCarencia','Ingresá los días de carencia que permitan calcular la fecha de liberación');
        if (calculada!==corregido.fechaLiberacion) throw new DatosInvalidos('fechaLiberacion',`La fecha de liberación calculada es ${calculada}`);
      }
      if (JSON.stringify(anterior)===JSON.stringify(corregido)) throw new Error('Corregí el dato antes de volver a sincronizar');
      // Incluye las fechas calculadas al corregir, sin volver a calcularlas sobre versiones posteriores.
      let heredados=Object.entries(corregido).filter(([campo,valor])=>!Object.is(anterior[campo],valor));
      const ediciones=[];
      for (const siguiente of e.pendientes.slice(indice+1)) {
        if (siguiente.clave!==op.clave) continue;
        heredados=heredados.filter(([campo])=>Object.is(siguiente.registro[campo],anterior[campo]));
        if (op.entidad==='sanidad' && camposCarencia.some(campo=>!Object.is(siguiente.registro[campo],anterior[campo])) &&
            heredados.some(([campo,valor])=>camposCarencia.includes(campo) && !normalizaDias(campo,anterior[campo],valor))) {
          op.rechazo.conflicto='Conflicto de carencia. La corrección afecta datos sanitarios editados después. Se conservaron ambas operaciones y la aptitud sigue bloqueada.';
          guardar(e);
          return false;
        }
        anterior=siguiente.registro;
        ediciones.push([siguiente,{...anterior,...Object.fromEntries(heredados)}]);
      }
      // El 400 ocurre antes de escribir. Se conserva la operación y su cadena.
      op.registro=corregido;
      op.rechazo.corregido=true;
      delete op.rechazo.conflicto;
      let ultimo=op;
      for (const [siguiente,registro] of ediciones) {
        siguiente.registro=registro;
        siguiente.rechazo ??= {...op.rechazo};
        ultimo=siguiente;
      }
      const local=e.registros[op.clave];
      e.registros[op.clave]={...local,...ultimo.registro,version:local.version};
      guardar(e);
      return true;
    },
    resolver(k,usarLocal) {
      const e=leer(),remoto=e.conflictos[k];
      if(!remoto || remoto.sinVersion) throw new Error('Este conflicto requiere revisar identificación o dependencia');
      const ops=e.pendientes.filter(p=>p.clave===k);
      if(!ops.length)return;
      if(ops.some(op=>op.rechazo && !op.rechazo.corregido)) throw new Error('Corregí los datos rechazados antes de resolver el conflicto');
      if(usarLocal) {
        const viejo=ops[0].id;ops[0].id=crearId();ops[0].versionBase=remoto.version;
        for(const op of ops)if(op.dependeDe===viejo)op.dependeDe=ops[0].id;
      } else {
        e.historialResuelto ??=[];
        e.historialResuelto.push({fecha:new Date().toISOString(),operaciones:ops});
        e.pendientes=e.pendientes.filter(p=>p.clave!==k);
        e.registros[k]={...e.registros[k],...remoto};
      }
      delete e.conflictos[k];guardar(e);
    },
    confirmar(opId,remoto) {
      const e=leer(),op=e.pendientes.find(p=>p.id===opId);if(!op)return;
      if(op.dependeDe)throw new Error('Confirmación fuera de orden');
      if(op.rechazo && !op.rechazo.corregido)throw new Error('La operación tiene un rechazo pendiente');
      if(remoto.id!==op.registroId)throw new Error('El servidor intentó cambiar el ID');
      if(!Number.isInteger(remoto.version) || remoto.version<=(op.versionBase ?? 0))throw new Error('Confirmación sin versión nueva');
      e.pendientes=e.pendientes.filter(p=>p.id!==opId);
      const siguientes=e.pendientes.filter(p=>p.clave===op.clave);
      for(const siguiente of siguientes)if(siguiente.dependeDe===opId){siguiente.dependeDe=null;siguiente.versionBase=remoto.version;}
      // Un ACK del primer cambio nunca pisa la segunda edición local.
      e.registros[op.clave]=siguientes.length ? {...e.registros[op.clave],version:remoto.version} : {...e.registros[op.clave],...remoto};
      if(!siguientes.length && e.conflictos[op.clave]?.version>remoto.version) {
        e.registros[op.clave]={...e.registros[op.clave],...e.conflictos[op.clave]};
        delete e.conflictos[op.clave];
      }
      if((e.conflictos[op.clave]?.version ?? 0)<=remoto.version)delete e.conflictos[op.clave];
      guardar(e);
    }
  };
}
