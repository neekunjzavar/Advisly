"use client";
import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type Theme = "system" | "light" | "dark";
const KEY = "magellan.theme";

/** Runs before the page paints, so a saved theme never flashes the other one first. */
export const themeScript = `try{var t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

function apply(theme: Theme) {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  try {
    if (theme === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

const OPTIONS: { value: Theme; label: string; Icon: typeof Sun }[] = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "Match system", Icon: Monitor },
];

export function ThemeSwitch({ className }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    const saved = document.documentElement.dataset.theme;
    setTheme(saved === "light" || saved === "dark" ? saved : "system");
  }, []);
  return (
    <div role="radiogroup" aria-label="Colour theme" className={cn("inline-flex rounded-lg border border-line bg-surface-2 p-0.5", className)}>
      {OPTIONS.map(({ value, label, Icon }) => (
        <button key={value} type="button" role="radio" aria-checked={theme === value} title={label} aria-label={label}
          onClick={() => { setTheme(value); apply(value); }}
          className={cn("flex size-7 items-center justify-center rounded-md transition",
            theme === value ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink")}>
          <Icon className="size-3.5" aria-hidden />
        </button>
      ))}
    </div>
  );
}
