export const THEME_CHOICES = ["light", "dark", "system"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export const THEME_LABELS: Record<ThemeChoice, string> = { light: "Light", dark: "Dark", system: "System" };
export type AppliedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "talos-theme";
export const DEFAULT_THEME_CHOICE: ThemeChoice = "system";

// Must match --background in globals.css (light's is in slag.css), so the browser's bar (or the
// installed app's title bar) blends into the page.
export const THEME_BAR_COLORS: Record<AppliedTheme, string> = { light: "#f0f0f0", dark: "#0a0a0a" };

export const DARK_MODE_QUERY = "(prefers-color-scheme: dark)";

// "system" follows the computer's own light or dark setting.
export const resolveTheme = (choice: ThemeChoice, prefersDark: boolean): AppliedTheme => {
  if (choice === "system") return prefersDark ? "dark" : "light";
  return choice;
};

export const parseThemeChoice = (storedValue: string | null): ThemeChoice =>
  THEME_CHOICES.find((choice) => choice === storedValue) ?? DEFAULT_THEME_CHOICE;
