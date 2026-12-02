import type { Metadata } from "next";
import { Barlow_Condensed, Source_Sans_3 } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const display = Barlow_Condensed({ subsets: ["latin"], variable: "--font-display", weight: ["500", "600"] });
const text = Source_Sans_3({ subsets: ["latin"], variable: "--font-text" });

export const metadata: Metadata = {
  title: "Pitwall",
  description: "Historical results and replayed live timing for Formula 1",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${display.variable} ${text.variable}`} style={{ fontFamily: "var(--font-text), sans-serif" }}>
        <div className="shell">
          <header className="top">
            <div className="brand">
              <strong>PITWALL</strong>
              <span>Live races and the 2026 season</span>
            </div>
            <nav>
              <Link href="/">Standings</Link>
              <Link href="/live">Live timing</Link>
            </nav>
          </header>
          {children}
        </div>
      </body>
    </html>
  );
}
