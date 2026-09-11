import type { ReactNode } from 'react';
import './globals.css';

export const metadata = {
  title: 'Motor de razonamiento abstracto',
  description: 'Generación, validación y calibración de ejercicios de razonamiento abstracto visual',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>
        <nav className="top">
          <span className="brand">Razonamiento abstracto</span>
          <a href="/">Inicio</a>
          <a href="/practice">Practicar</a>
          <a href="/admin">Revisión</a>
          <a href="/studio">Laboratorio</a>
        </nav>
        {children}
      </body>
    </html>
  );
}
