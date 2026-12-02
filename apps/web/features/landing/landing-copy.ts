import en from "@/locales/en/landing.json";
import vi from "@/locales/vi/landing.json";

export type LandingLocale = "en" | "vi";
export type LandingCopy = typeof en;

export function getLandingCopy(locale: LandingLocale): LandingCopy {
  return locale === "en" ? en : vi;
}
