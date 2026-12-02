import { getServerLandingPageSettings } from "@/lib/landing-page-server";
import { LandingPage } from "@/features/landing/landing-page";

/** Public introduction page; signed-out visitors are sent here instead of the login form. */
export default async function WelcomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const [{ locale }, images] = await Promise.all([
    params,
    getServerLandingPageSettings(),
  ]);
  return <LandingPage locale={locale === "en" ? "en" : "vi"} initialImages={images} />;
}
