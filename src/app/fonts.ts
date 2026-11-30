import { Gabarito, Manrope } from "next/font/google";

/**
 * The prototype's two faces — `hallmark/tokens.css` sets `--font-display` to
 * Gabarito and `--font-body` to Manrope.
 *
 * Both are on Google Fonts, and `next/font/google` downloads them at build time
 * and serves them from this app, so no font request reaches a third-party host
 * at runtime. That is what the workspace default asks for, and it is why this
 * project needs no `fetch-fonts` script of the kind `tiny-url` has — General
 * Sans is from Fontshare and cannot be fetched this way; these two can.
 */
export const gabarito = Gabarito({
  subsets: ["latin"],
  weight: ["400", "600", "700", "800"],
  variable: "--font-gabarito",
  display: "swap",
});

export const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-manrope",
  display: "swap",
});
