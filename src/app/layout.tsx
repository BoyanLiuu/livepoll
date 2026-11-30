import type { Metadata } from "next";
import { gabarito, manrope } from "@/app/fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Livepoll",
  description:
    "Ask a question, share a link, and watch a room answer it. No accounts.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${gabarito.variable} ${manrope.variable}`}>
      <body>{children}</body>
    </html>
  );
}
