/** @type {import('next').NextConfig} */
const nextConfig = {
  // Los paquetes del monorepo se publican como TypeScript sin compilar: Next los
  // transpila. Es lo que permite que el MISMO motor corra en el servidor (rutas de
  // API) y en el navegador (laboratorio), que era el argumento decisivo para elegir
  // TypeScript en todo el producto (doc 01.3).
  transpilePackages: ['@are/engine', '@are/render', '@are/persistence'],
  webpack: (config) => {
    // El código fuente usa extensiones .js en los imports (estilo NodeNext);
    // esto le dice al resolvedor que busque el .ts correspondiente.
    config.resolve.extensionAlias = { '.js': ['.ts', '.tsx', '.js'] };
    return config;
  },
};
export default nextConfig;
