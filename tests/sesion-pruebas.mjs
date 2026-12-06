import { runInContext } from 'node:vm';

// Las pruebas de módulos empiezan después de la verificación de sesión.
export function simularSesionVerificada(contexto, perfil) {
  runInContext('sesionVerificada = ' + JSON.stringify(perfil), contexto);
}
