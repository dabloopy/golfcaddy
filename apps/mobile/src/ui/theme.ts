/** Minimal shared design tokens. Phase 1 keeps this intentionally small —
 * no theming system, no dark-mode variants yet. */
export const theme = {
  color: {
    background: "#0B1210",
    surface: "#141E1B",
    surfaceAlt: "#1C2925",
    border: "#2A3833",
    text: "#F2F6F4",
    textMuted: "#9FB0AA",
    accent: "#4ADE80", // recommended club
    accentMuted: "#2F5D42",
    warn: "#F5B84C", // toss-up / uncertainty callouts
    danger: "#F26D6D",
  },
  space: (n: number) => n * 4,
  radius: 12,
  font: {
    size: {
      xs: 12,
      sm: 14,
      md: 16,
      lg: 20,
      xl: 28,
    },
  },
} as const;
