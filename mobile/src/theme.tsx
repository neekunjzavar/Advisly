// Colours and type, matching the web app's tokens so both products look like one system.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { storage } from "./api";

const light = {
  bg: "#f3f6fa", surface: "#ffffff", surface2: "#f1f4f9", surface3: "#e4e9f1", line: "#dfe5ee", lineStrong: "#c8d1de",
  ink: "#111827", ink2: "#414b5c", ink3: "#5f6b7e",
  brand: "#0d6274", brandStrong: "#0a4c5b", brandInk: "#ffffff", brandSoft: "#e0f1f4", brandLine: "#b4d9e0",
  accent: "#5b4bd6", accentSoft: "#ebe9fb", headerTint: "#e6f1f5", glow: "#eb6834", shadow: "#0d627433",
  good: "#006300", goodSoft: "#e6f5ea", warning: "#7a5200", warningSoft: "#fdf3dc",
  serious: "#a23b12", seriousSoft: "#fcebe3", critical: "#b02a2a", criticalSoft: "#fbe7e7", criticalFill: "#d03b3b",
  band: "#d5dbe5",
};

const dark: typeof light = {
  bg: "#070d19", surface: "#0f182b", surface2: "#172339", surface3: "#22314e", line: "#223049", lineStrong: "#344869",
  ink: "#eef2f9", ink2: "#bcc6d8", ink3: "#8e9bb3",
  brand: "#56c8d8", brandStrong: "#7ddbe8", brandInk: "#05222a", brandSoft: "#123442", brandLine: "#1f5868",
  accent: "#a497ff", accentSoft: "#231f4a", headerTint: "#0f1d33", glow: "#f0785a", shadow: "#00000088",
  good: "#4fd08a", goodSoft: "#0f2b24", warning: "#fbbf3c", warningSoft: "#2f2712",
  serious: "#f2916a", seriousSoft: "#35211b", critical: "#f58e98", criticalSoft: "#381a25", criticalFill: "#d03b3b",
  band: "#344869",
};

export type Palette = typeof light;
export type ThemeChoice = "system" | "light" | "dark";

/** Fixed colour per asset class, the same as the web charts: colour follows the class, never its rank. */
export const SERIES: Record<string, string> = { equity: "#2a78d6", debt: "#eb6834", alternatives: "#1baf7a", cash: "#eda100" };
export const SERIES_DARK: Record<string, string> = { equity: "#3987e5", debt: "#d95926", alternatives: "#199e70", cash: "#c98500" };

const ThemeContext = createContext<{ c: Palette; dark: boolean; choice: ThemeChoice; setChoice: (t: ThemeChoice) => void; series: Record<string, string> }>({
  c: light, dark: false, choice: "system", setChoice: () => undefined, series: SERIES,
});

const KEY = "magellan.theme";

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [choice, setChoiceState] = useState<ThemeChoice>("system");
  useEffect(() => {
    storage.getItemAsync(KEY).then((v) => { if (v === "light" || v === "dark") setChoiceState(v); });
  }, []);
  const setChoice = (t: ThemeChoice) => {
    setChoiceState(t);
    void (t === "system" ? storage.deleteItemAsync(KEY) : storage.setItemAsync(KEY, t));
  };
  const isDark = choice === "system" ? system === "dark" : choice === "dark";
  return (
    <ThemeContext.Provider value={{ c: isDark ? dark : light, dark: isDark, choice, setChoice, series: isDark ? SERIES_DARK : SERIES }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
