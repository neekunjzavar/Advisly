// Colours and type for the Merchant's Ledger, matching the web app's tokens so both products are one book:
// ruled turmeric paper by day, leather by night, a red cloth binding, ink-black actions, indigo for the human hand
// and red only for rules, losses and anything critical. Every text pair is checked to WCAG AA in both themes.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { storage } from "./api";

const light = {
  bg: "#f6e4ac", surface: "#fefaee", surface2: "#f4ebd1", surface3: "#eaddbd", line: "#e2d3b3", lineStrong: "#c5ad86",
  ink: "#231813", ink2: "#4a392f", ink3: "#6b5648",
  brand: "#3644a0", brandStrong: "#242e82", brandInk: "#fefaee", brandSoft: "#e2e6ff", brandLine: "#b0bbeb",
  accent: "#b7760f", accentSoft: "#f7e6c3", headerTint: "#f6e4ac", glow: "#dea143", shadow: "#23181324",
  cloth: "#921b14", clothDeep: "#650f0c", clothInk: "#fbeee0", thread: "#ebbc63", rule: "#c52c2a", ruleSoft: "#e5b8a9",
  ruling: "#c5ad8647", press: "#231813", pressInk: "#fefaee", mark: "#4a392f",
  good: "#195c2e", goodSoft: "#d4f1d8", warning: "#7b5117", warningSoft: "#fceabe",
  serious: "#97400d", seriousSoft: "#ffe1cc", critical: "#a51f1e", criticalSoft: "#ffdedb", criticalFill: "#c52c2a",
  criticalFillInk: "#fefaee", band: "#e0cfac",
};

const dark: typeof light = {
  bg: "#160d09", surface: "#201511", surface2: "#2a1d18", surface3: "#392a23", line: "#3b2c26", lineStrong: "#5b493f",
  ink: "#f2e7ce", ink2: "#cec2af", ink3: "#ab9c8b",
  brand: "#a0adeb", brandStrong: "#bdc8f9", brandInk: "#160d09", brandSoft: "#222741", brandLine: "#414978",
  accent: "#ebbc63", accentSoft: "#3c2a0e", headerTint: "#160d09", glow: "#ebbc63", shadow: "#00000099",
  cloth: "#72130d", clothDeep: "#460a08", clothInk: "#fbeee0", thread: "#ebbc63", rule: "#d95448", ruleSoft: "#6a2c25",
  ruling: "#5b493f38", press: "#f2e7ce", pressInk: "#160d09", mark: "#ebbc63",
  good: "#83d494", goodSoft: "#0f2e1b", warning: "#f2c86c", warningSoft: "#38280a",
  serious: "#f7a97c", seriousSoft: "#402315", critical: "#fb9890", criticalSoft: "#451e1c", criticalFill: "#e86156",
  criticalFillInk: "#160d09", band: "#4a392f",
};

export type Palette = typeof light;
export type ThemeChoice = "system" | "light" | "dark";

/** The display face, loaded in App.tsx. Used for titles and headline figures; the system face carries the UI. */
export const DISPLAY = "RozhaOne";

/** Fixed colour per asset class, the same as the web charts: colour follows the class, never its rank. */
export const SERIES: Record<string, string> = { equity: "#3c4ba2", debt: "#b77610", alternatives: "#177c52", cash: "#815849" };
export const SERIES_DARK: Record<string, string> = { equity: "#869ae3", debt: "#dda552", alternatives: "#59b387", cash: "#bf9380" };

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
