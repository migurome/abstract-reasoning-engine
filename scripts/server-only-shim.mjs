// `server-only` es un marcador de Next.js: existe para que el empaquetador falle
// si un módulo de servidor se importa desde el cliente. Fuera de Next no se puede
// resolver, y sin este puente ningún guion puede ejercitar `apps/web/lib/bank.ts`
// —el único sitio donde un ejercicio entra en la base—. Aquí no hay cliente que
// proteger, así que el marcador no hace falta: basta con que exista.
export {};
