"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Menu, X } from "lucide-react";
import {
  normalizeLandingPageSettings,
  type LandingImageKey,
  type LandingPageSettings,
} from "@repo/shared-types/landing-page";
import { landingPageService } from "@/services/landing-page.service";
import { useSiteSettings } from "@/providers/site-settings-provider";
import { useAppSelector } from "@/redux/hooks";
import { SiteLogo } from "@/components/site-logo";
import LanguageSwitcher from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { LandingCopy, LandingLocale } from "./landing-copy";

const container = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8";

const LandingImagesContext = createContext<LandingPageSettings>(normalizeLandingPageSettings());

export function LandingImagesProvider({ initialImages, children }: {
  initialImages: LandingPageSettings;
  children: ReactNode;
}) {
  const { data } = useQuery({
    queryKey: ["landing-page"],
    queryFn: landingPageService.read,
    initialData: initialImages,
    staleTime: 60_000,
  });

  return (
    <LandingImagesContext.Provider value={normalizeLandingPageSettings(data)}>
      {children}
    </LandingImagesContext.Provider>
  );
}

/**
 * Shows the image configured in admin; falls back to a bundled illustration when
 * nothing is configured or the URL fails to load, so the page never shows a broken image.
 */
export function LandingImage({
  imageKey,
  alt,
  fallback,
  className,
  imgClassName,
  eager = false,
}: {
  imageKey: LandingImageKey;
  alt: string;
  fallback: ReactNode;
  className?: string;
  imgClassName?: string;
  eager?: boolean;
}) {
  const src = useContext(LandingImagesContext)[imageKey];
  const [failedSrc, setFailedSrc] = useState("");
  const usable = Boolean(src) && failedSrc !== src;
  return (
    <div className={cn("relative overflow-hidden", className)}>
      {usable ? (
        <img
          src={src}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailedSrc(src)}
          className={cn("h-full w-full object-cover", imgClassName)}
        />
      ) : (
        fallback
      )}
    </div>
  );
}

function useSignedIn() {
  return useAppSelector((state) => state.auth.isInitialized && state.auth.isAuthenticated);
}

export function LandingModuleLink({ locale, path, className, children }: {
  locale: LandingLocale;
  path: string;
  className: string;
  children: ReactNode;
}) {
  const signedIn = useSignedIn();
  return <Link href={`/${locale}${signedIn ? path : "/register"}`} className={className}>{children}</Link>;
}

export function LandingAccountActions({ locale, primary, secondary, continueLabel, variant }: {
  locale: LandingLocale;
  primary: string;
  secondary: string;
  continueLabel: string;
  variant: "hero" | "final";
}) {
  const signedIn = useSignedIn();
  const href = (path: string) => `/${locale}${path}`;
  if (variant === "hero") {
    return (
    <div className="mt-8 flex flex-col gap-3 sm:flex-row">
      {signedIn ? (
        <Button asChild size="lg" className="h-12 px-7 text-base">
          <Link href={href("")}>
            {continueLabel}
            <ArrowRight />
          </Link>
        </Button>
      ) : (
        <>
          <Button asChild size="lg" className="h-12 px-7 text-base shadow-md shadow-blue-600/20">
            <Link href={href("/register")}>
              {primary}
              <ArrowRight />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="h-12 px-7 text-base">
            <Link href={href("/login")}>{secondary}</Link>
          </Button>
        </>
      )}
    </div>
    );
  }
  return (
      <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
        {signedIn ? (
          <Button asChild size="lg" className="h-12 bg-white px-7 text-base text-blue-700 hover:bg-blue-50">
            <Link href={href("")}>
              {continueLabel}
              <ArrowRight />
            </Link>
          </Button>
        ) : (
          <>
            <Button asChild size="lg" className="h-12 bg-white px-7 text-base text-blue-700 hover:bg-blue-50 focus-visible:ring-white focus-visible:ring-offset-blue-600">
              <Link href={href("/register")}>
                {primary}
                <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="ghost" className="h-12 border border-white/40 px-7 text-base text-white hover:bg-white/10 hover:text-white focus-visible:ring-white focus-visible:ring-offset-blue-600">
              <Link href={href("/login")}>{secondary}</Link>
            </Button>
          </>
        )}
      </div>
  );
}

export function LandingFooter({ rights }: { rights: string }) {
  const settings = useSiteSettings();
  return (
      <footer className="border-t border-slate-100 bg-white">
        <div className={cn(container, "flex flex-col items-center justify-between gap-4 py-8 text-center sm:flex-row sm:text-left")}>
          <div className="flex items-center gap-3">
            <Brand />
            {settings.siteDescription && (
              <p className="hidden max-w-sm text-sm text-slate-500 lg:block">{settings.siteDescription}</p>
            )}
          </div>
          <p className="text-sm text-slate-500">
            © {new Date().getFullYear()} {settings.siteName}. {rights}
          </p>
        </div>
      </footer>
  );
}

function Brand() {
  const settings = useSiteSettings();
  return (
    <span className="flex items-center gap-2">
      <SiteLogo
        className="h-8 max-w-40"
        fallback={
          <>
            <span className="flex size-8 items-center justify-center rounded-lg bg-blue-600 text-sm font-extrabold text-white">
              {settings.siteName.charAt(0).toUpperCase()}
            </span>
            <span className="text-base font-bold tracking-tight text-slate-900">{settings.siteName}</span>
          </>
        }
      />
    </span>
  );
}

export function LandingHeader({ locale, labels }: { locale: LandingLocale; labels: LandingCopy["nav"] }) {
  const signedIn = useSignedIn();
  const href = (path: string) => `/${locale}${path}`;
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const links = [
    { href: "#features", label: labels.features },
    { href: "#how", label: labels.how },
  ];
  const actions = signedIn ? (
    <Button asChild>
      <Link href={href("")}>
        {labels.dashboard}
        <ArrowRight />
      </Link>
    </Button>
  ) : (
    <>
      <Button asChild variant="ghost">
        <Link href={href("/login")}>{labels.login}</Link>
      </Button>
      <Button asChild>
        <Link href={href("/register")}>{labels.register}</Link>
      </Button>
    </>
  );
  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b bg-white/85 backdrop-blur-md transition-colors",
        scrolled || open ? "border-slate-200" : "border-transparent",
      )}
    >
      <div className={cn(container, "flex h-16 items-center justify-between gap-4")}>
        <Link href={href("/welcome")} className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
          <Brand />
        </Link>
        <nav aria-label={labels.main} className="hidden items-center gap-1 md:flex">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {link.label}
            </a>
          ))}
        </nav>
        <div className="hidden items-center gap-2 md:flex">
          <LanguageSwitcher />
          {actions}
        </div>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="landing-mobile-menu"
          aria-label={open ? labels.close : labels.menu}
          className="flex size-10 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 md:hidden"
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>
      {open && (
        <div id="landing-mobile-menu" className="border-t border-slate-100 bg-white md:hidden">
          <div className={cn(container, "space-y-4 py-4")}>
            <nav aria-label={labels.main} className="flex flex-col">
              {links.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className="rounded-lg px-3 py-3 text-base font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="flex flex-col gap-2 [&>a]:h-11 [&>a]:w-full">{actions}</div>
            <div className="flex justify-center pt-1">
              <LanguageSwitcher />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
