// Contrato compartido: nombres originales del navegador y columnas SQLite.
export const modelos = {
  animales: {
    caravanaVisual:'caravana_visual',codigoRFID:'codigo_rfid',categoria:'categoria',sexo:'sexo',raza:'raza',
    fechaNacimiento:'fecha_nacimiento',propietario:'propietario',campo:'campo',observaciones:'observaciones',
    origen:'origen',estado:'estado',metodoIngreso:'metodo_ingreso',numeroGuiaImportacion:'numero_guia_importacion',
    fechaLecturaTxt:'fecha_lectura_txt',horaLecturaTxt:'hora_lectura_txt'
  },
  pesajes: {animalId:'animal_id',fecha:'fecha',pesoKg:'peso_kg',observaciones:'observaciones',origen:'origen'},
  sanidad: {
    animalId:'animal_id', identificacion:'identificacion', caravanaVisual:'caravana_visual', codigoRFID:'codigo_rfid',
    categoriaAnimal:'categoria_animal', propietarioAnimal:'propietario_animal', campoAnimal:'campo_animal',
    tipoControl:'tipo_control', producto:'producto', numeroHabilitacion:'numero_habilitacion',
    fechaAplicacion:'fecha_aplicacion', fechaProxima:'fecha_proxima', tieneCarencia:'tiene_carencia',
    diasCarencia:'dias_carencia', fechaLiberacion:'fecha_liberacion', dosis:'dosis',
    viaAdministracion:'via_administracion', veterinarioFirmante:'veterinario_firmante', observaciones:'observaciones'
  }
};

export class DatosInvalidos extends Error {
  constructor(campo,mensaje) {
    super(mensaje);
    this.campo=campo;
  }
}

export const idValido = valor => typeof valor==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(valor);
const fechaValida = valor => typeof valor==='string' && /^\d{4}-\d{2}-\d{2}$/.test(valor) &&
  Number.isFinite(Date.parse(valor)) && new Date(valor).toISOString().slice(0,10)===valor;

export function calcularLiberacionSanitaria(fechaAplicacion,diasCarencia) {
  if (!fechaValida(fechaAplicacion) || !Number.isSafeInteger(diasCarencia) || diasCarencia<1) return '';
  const fecha=new Date(fechaAplicacion+'T00:00:00Z');
  fecha.setUTCDate(fecha.getUTCDate()+diasCarencia);
  return Number.isFinite(fecha.getTime()) && fecha.getUTCFullYear()<=9999 ? fecha.toISOString().slice(0,10) : '';
}

export function problemaCarenciaSanitaria({tieneCarencia,diasCarencia,fechaAplicacion,fechaLiberacion}) {
  if ([false,0].includes(tieneCarencia)) {
    if (diasCarencia!==0) return {campo:'diasCarencia',mensaje:'Un tratamiento sin carencia debe tener cero días'};
    if (fechaLiberacion) return {campo:'fechaLiberacion',mensaje:'Un tratamiento sin carencia no lleva fecha de liberación'};
    return null;
  }
  if (![true,1].includes(tieneCarencia)) return {campo:'tieneCarencia',mensaje:'Confirmá si el tratamiento tiene carencia'};
  if (!fechaValida(fechaAplicacion)) return {campo:'fechaAplicacion',mensaje:'Indicá una fecha de aplicación válida'};
  const calculada=calcularLiberacionSanitaria(fechaAplicacion,diasCarencia);
  if (!calculada) return {campo:'diasCarencia',mensaje:'Ingresá días de carencia enteros y mayores a cero que permitan calcular la liberación'};
  if (fechaLiberacion!==calculada) return {campo:'fechaLiberacion',mensaje:'La fecha de liberación debe coincidir con '+calculada+' según la aplicación y los días de carencia'};
  return null;
}

export function prepararRegistro(entidad,registro) {
  if (!idValido(registro.id)) throw new DatosInvalidos('id','Identificador de registro inválido');
  const valores={};
  for (const [campo,columna] of Object.entries(modelos[entidad])) {
    const valor=registro[campo];
    if (campo==='pesoKg') {
      valores[columna]=Number(valor);
    } else if (campo==='tieneCarencia') {
      if (![true,false,0,1].includes(valor)) throw new DatosInvalidos(campo,'Indicá si el tratamiento tiene carencia');
      valores[columna]=Number(valor);
    } else if (campo==='diasCarencia') {
      if (!Number.isSafeInteger(valor) || valor<0) throw new DatosInvalidos(campo,'Ingresá un número entero de días de carencia');
      valores[columna]=valor;
    } else {
      if (valor!=null && typeof valor!=='string') throw new DatosInvalidos(campo,'Ingresá un valor de texto');
      if (valor?.length>10000) throw new DatosInvalidos(campo,'El campo admite hasta 10.000 caracteres');
      valores[columna]=valor?.trim() ?? '';
    }
  }
  if (entidad==='animales') {
    if (!valores.caravana_visual && !valores.codigo_rfid) throw new DatosInvalidos('caravanaVisual','Ingresá caravana o RFID');
    if (valores.fecha_nacimiento && !fechaValida(valores.fecha_nacimiento)) throw new DatosInvalidos('fechaNacimiento','Ingresá una fecha de nacimiento válida');
  }
  if (entidad==='pesajes') {
    if (!idValido(valores.animal_id)) throw new DatosInvalidos('animalId','Identificador de animal inválido');
    if (!fechaValida(valores.fecha)) throw new DatosInvalidos('fecha','Ingresá una fecha de pesaje válida');
    if (!Number.isFinite(valores.peso_kg) || valores.peso_kg<=0) throw new DatosInvalidos('pesoKg','Ingresá un peso mayor que cero');
  }
  if (entidad==='sanidad') {
    valores.animal_id ||= null;
    if (valores.animal_id!==null && !idValido(valores.animal_id)) throw new DatosInvalidos('animalId','Identificador de animal inválido');
    for (const campo of ['fechaAplicacion','fechaProxima','fechaLiberacion']) {
      const fecha=valores[modelos.sanidad[campo]];
      if (fecha && !fechaValida(fecha)) throw new DatosInvalidos(campo,'Ingresá una fecha sanitaria válida');
    }
    const problema=problemaCarenciaSanitaria({
      tieneCarencia:valores.tiene_carencia,diasCarencia:valores.dias_carencia,
      fechaAplicacion:valores.fecha_aplicacion,fechaLiberacion:valores.fecha_liberacion
    });
    if (problema) throw new DatosInvalidos(problema.campo,problema.mensaje);
  }
  const eliminado=registro.eliminado_en ?? null;
  if (eliminado!==null && (typeof eliminado!=='string' || !Number.isFinite(Date.parse(eliminado)))) {
    throw new DatosInvalidos('eliminado_en','Fecha de baja inválida');
  }
  return {valores,eliminado};
}

export function aplicarCorreccion(entidad,registro,cambios) {
  const corregido={...registro,...cambios};
  if (entidad!=='sanidad' || !['tieneCarencia','diasCarencia','fechaAplicacion'].some(campo=>Object.hasOwn(cambios,campo))) {
    return corregido;
  }
  if (cambios.tieneCarencia===false) return {...corregido,diasCarencia:0,fechaLiberacion:''};
  if (corregido.tieneCarencia===false && !corregido.diasCarencia && !registro.fechaLiberacion) return corregido;
  // Una carencia corregida usa la nueva fecha calculada, nunca la fecha anterior.
  if (!Object.hasOwn(cambios,'fechaLiberacion')) {
    corregido.fechaLiberacion=calcularLiberacionSanitaria(corregido.fechaAplicacion,corregido.diasCarencia);
  }
  return corregido;
}

export function desdeSql(entidad,row) {
  const registro = {id:row.id,version:Number(row.version),eliminado_en:row.eliminado_en ?? null,
    fechaRegistro:row.fecha_registro,fechaActualizacion:row.fecha_actualizacion};
  for (const [local,columna] of Object.entries(modelos[entidad])) {
    if (local==='pesoKg' || local==='diasCarencia') registro[local]=Number(row[columna]);
    else if (local==='tieneCarencia') {
      const valor=Number(row[columna]);
      registro[local]=valor===0 ? false : valor===1 ? true : null;
    }
    else registro[local]=row[columna] ?? '';
  }
  return registro;
}
