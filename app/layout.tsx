import "@fontsource-variable/outfit";
import "@fontsource-variable/instrument-sans";
import "./globals.css";
import "./controls.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Kawansela Operations",
  description: "Dashboard operasional internal Kawansela.",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
