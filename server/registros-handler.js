import { modelos, desdeSql, idValido, prepararRegistro, DatosInvalidos } from '../js/modelos-mvp.js';
import { abrirDb } from './db.js';
import { configuracion, autorizar, sinCache, responderError, HttpError } from './auth.js';
import { listarDelEstablecimiento } from './datos-establecimiento.js';
import { createHash } from 'node:crypto';

export function crearRegistrosHandler(entidad,{env=process.env,dbFactory=()=>abrirDb(env)} = {}) {
  if (!modelos[entidad]) throw new Error('Entidad no soportada');
  return async (req,res) => {
    sinCache(res); let db,tx;
    try {
      const config = configuracion(env);
      const sesion = await autorizar(req,config,dbFactory);db=sesion.db;
      const establecimiento = sesion.establecimientoId;
      if (!['GET','POST','PUT','DELETE'].includes(req.method)) throw new HttpError(405,'Método no permitido');
      if (req.method==='DELETE' && entidad==='animales') throw new HttpError(405,'Método no permitido');
      if (req.method==='GET') {
        const result = await listarDelEstablecimiento(sesion,entidad);
        if(result.rows.some(r=>!idValido(r.id))) throw new HttpError(409,'Hay identificadores que requieren revisión; no se modificaron');
        return res.status(200).json({ok:true,[entidad]:result.rows.map(r=>desdeSql(entidad,r))});
      }
      if (!req.headers?.['content-type']?.startsWith('application/json')) throw new HttpError(415,'Se requiere JSON');
      const {operacionId,versionBase,registro} = req.body || {};
      if (!idValido(operacionId) || !registro || !idValido(registro.id) ||
          !(versionBase===null || (Number.isInteger(versionBase) && versionBase>0))) throw new HttpError(400,'Operación inválida');
      if (registro.establecimiento_id!==undefined || registro.establecimientoId!==undefined) throw new HttpError(403,'El establecimiento lo determina el servidor');
      const {valores,eliminado}=prepararRegistro(entidad,registro);
      if (req.method==='DELETE' && !eliminado) throw new HttpError(400,'Falta baja lógica');
      tx = await db.transaction('write');
      const solicitudHash = entidad==='sanidad' ? createHash('sha256').update(JSON.stringify([
        registro.id, versionBase, valores, eliminado, registro.fechaRegistro ?? null
      ])).digest('hex') : null;
      if (solicitudHash) {
        const recibo=(await tx.execute({sql:'SELECT solicitud_hash,respuesta_json FROM sanidad_operaciones WHERE establecimiento_id=? AND operacion_id=?',
          args:[establecimiento,operacionId]})).rows[0];
        if (recibo) {
          if (recibo.solicitud_hash!==solicitudHash) throw new HttpError(409,'Operación sanitaria repetida con contenido diferente');
          const confirmado=JSON.parse(recibo.respuesta_json);
          await tx.commit();
          return res.status(200).json({ok:true,registro:confirmado});
        }
      }
      const actual = (await tx.execute({sql:`SELECT * FROM ${entidad} WHERE id=?`,args:[registro.id]})).rows[0];
      if (actual && actual.establecimiento_id!==establecimiento) throw new HttpError(403,'Registro no autorizado');
      const iguales = actual && Object.entries(valores).every(([k,v]) => (actual[k] ?? '')===v) && (actual.eliminado_en ?? null)===eliminado;
      if (!solicitudHash && actual && ((actual.ultima_operacion_id===operacionId && iguales) || (versionBase===null && iguales))) {
        await tx.commit(); return res.status(200).json({ok:true,registro:desdeSql(entidad,actual)});
      }
      if (actual?.ultima_operacion_id===operacionId) throw new HttpError(409,'Operación repetida con contenido diferente');
      if ((actual && Number(actual.version)!==versionBase) || (!actual && versionBase!==null)) {
        await tx.rollback();
        return res.status(409).json({ok:false,error:'El registro cambió; revisá el conflicto',registro:actual ? desdeSql(entidad,actual) : null});
      }
      if (entidad==='pesajes' || (entidad==='sanidad' && valores.animal_id)) {
        const animal = (await tx.execute({sql:`SELECT id FROM animales WHERE id=? AND establecimiento_id=?${entidad==='pesajes' ? ' AND eliminado_en IS NULL' : ''}`,args:[valores.animal_id,establecimiento]})).rows[0];
        if (!animal) throw new HttpError(409,'El animal debe sincronizarse primero');
      } else if (entidad==='animales' && !eliminado) {
        const duplicado = (await tx.execute({sql:`SELECT id FROM animales WHERE establecimiento_id=? AND id<>? AND eliminado_en IS NULL
          AND ((?<>'' AND LOWER(TRIM(caravana_visual))=LOWER(TRIM(?))) OR (?<>'' AND LOWER(TRIM(codigo_rfid))=LOWER(TRIM(?)))) LIMIT 1`,
          args:[establecimiento,registro.id,valores.caravana_visual,valores.caravana_visual,valores.codigo_rfid,valores.codigo_rfid]})).rows[0];
        if (duplicado) throw new HttpError(409,'Caravana o RFID repetidos; se conservan los IDs para revisión');
      }
      const ahora = new Date().toISOString();
      const campos = solicitudHash ? valores : {...valores,ultima_operacion_id:operacionId};
      const columnasEscritura = Object.keys(campos);
      if (actual) {
        const resultado = await tx.execute({sql:`UPDATE ${entidad} SET ${columnasEscritura.map(c=>c+'=?').join(',')},
          eliminado_en=?,fecha_actualizacion=?,version=version+1 WHERE id=? AND establecimiento_id=? AND version=?`,
          args:[...Object.values(campos),eliminado,ahora,registro.id,establecimiento,versionBase]});
        if (resultado.rowsAffected!==1) throw new HttpError(409,'Conflicto de versión');
      } else {
        const fechaRegistro = typeof registro.fechaRegistro==='string' && Number.isFinite(Date.parse(registro.fechaRegistro)) ? registro.fechaRegistro : ahora;
        await tx.execute({sql:`INSERT INTO ${entidad}(id,establecimiento_id,${columnasEscritura.join(',')},eliminado_en,fecha_registro,fecha_actualizacion,version)
          VALUES (${Array(columnasEscritura.length+5).fill('?').join(',')},1)`,
          args:[registro.id,establecimiento,...Object.values(campos),eliminado,fechaRegistro,ahora]});
      }
      const guardado = (await tx.execute({sql:`SELECT * FROM ${entidad} WHERE id=? AND establecimiento_id=?`,args:[registro.id,establecimiento]})).rows[0];
      const confirmado=desdeSql(entidad,guardado);
      if (solicitudHash) {
        await tx.execute({sql:'INSERT INTO sanidad_operaciones(establecimiento_id,operacion_id,solicitud_hash,respuesta_json) VALUES (?,?,?,?)',
          args:[establecimiento,operacionId,solicitudHash,JSON.stringify(confirmado)]});
      }
      await tx.commit(); return res.status(actual ? 200 : 201).json({ok:true,registro:confirmado});
    } catch(error) {
      if (tx) { try { await tx.rollback(); } catch {} }
      if (error instanceof DatosInvalidos) return res.status(400).json({ok:false,error:error.message,campo:error.campo});
      return responderError(res,error);
    } finally { tx?.close(); db?.close(); }
  };
}
