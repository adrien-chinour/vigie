export const LOCALES = ["en", "fr"] as const;
export type Locale = (typeof LOCALES)[number];

/** `vigie.config.ts` of an instance. Everything is optional. */
export interface Config {
  title?: string;
  locale?: Locale;
  /** Style sheet of the instance, loaded after Vigie's own: redefine its colours there. */
  theme?: string;
}

export const defineConfig = (config: Config): Config => config;

/** What the browser needs of it. */
export interface PublicConfig {
  title: string;
  locale: Locale;
}

/** The environment wins over the file: the standard image is set without any code. */
export function publicConfig(config: Config, env: Record<string, string | undefined>): PublicConfig {
  const asked = env.VIGIE_LOCALE ?? config.locale;
  return {
    title: env.VIGIE_TITLE || config.title || "Vigie",
    locale: LOCALES.find((l) => l === asked) ?? "en",
  };
}
