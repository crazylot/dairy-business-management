import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { ServiceWorker } from "@/components/ServiceWorker";
import "./globals.css";

// Fonts live in the repo so builds never depend on Google Fonts (it sometimes returns font URLs without a file extension, which crashes `next build`).
// adjustFontFallback is off so ₹ comes from Noto Sans Devanagari, not from an Arial fallback placed before it.
const noto = localFont({ src: "../fonts/NotoSans-latin.woff2", weight: "100 900", variable: "--font-noto", display: "swap", adjustFontFallback: false });
const notoDeva = localFont({ src: "../fonts/NotoSansDevanagari.woff2", weight: "100 900", variable: "--font-noto-deva", display: "swap", adjustFontFallback: false });

export const metadata: Metadata = {
  title: "Dairy Bill",
  description: "Simple dairy billing, Jama and customer khata",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Dairy Bill", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#166534",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${noto.variable} ${notoDeva.variable}`}>
      <body className="font-sans">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
