import { useEffect, useState } from "react";

export type Theme = "dark" | "light";

const storageKey = "canopy-studio.theme";

function initialTheme(): Theme {
  const saved = window.localStorage.getItem(storageKey);
  return saved === "light" ? "light" : "dark";
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(initialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  const setTheme = (next: Theme) => {
    window.localStorage.setItem(storageKey, next);
    setThemeState(next);
  };

  return { theme, setTheme };
}
