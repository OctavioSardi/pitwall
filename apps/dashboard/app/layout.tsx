import type { Metadata } from "next";
import { Barlow_Condensed, Source_Sans_3 } from "next/font/google";
import "./globals.css";

const display = Barlow_Condensed({
  subsets: ["latin"],
  variable: "--font-display",
  weight: ["500", "600", "700"],
});
const text = Source_Sans_3({
  subsets: ["latin"],
  variable: "--font-text",
  weight: ["400", "600", "700"],
});

export const metadata: Metadata = {
  title: "Pitwall",
  description: "Single-screen timing workbench for Formula 1",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32" },
    ],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${display.variable} ${text.variable}`} style={{ fontFamily: "var(--font-text), sans-serif" }}>
        {children}
      </body>
    </html>
  );
}
