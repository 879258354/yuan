// 元 Theme System

// Theme Interface
export interface Theme {
  name: string
  colors: {
    primary: string
    secondary: string
    success: string
    warning: string
    error: string
    info: string
    muted: string
    background: string
    foreground: string
  }
  symbols: {
    success: string
    error: string
    warning: string
    info: string
    bullet: string
    arrow: string
  }
}

// Predefined themes
export const themes: Record<string, Theme> = {
  default: {
    name: "default",
    colors: {
      primary: "\x1b[35m",    // magenta
      secondary: "\x1b[36m",  // cyan
      success: "\x1b[32m",    // green
      warning: "\x1b[33m",    // yellow
      error: "\x1b[31m",      // red
      info: "\x1b[36m",       // cyan
      muted: "\x1b[90m",      // gray
      background: "\x1b[0m",
      foreground: "\x1b[0m",
    },
    symbols: {
      success: "✓",
      error: "✗",
      warning: "⚠",
      info: "ℹ",
      bullet: "•",
      arrow: "→",
    },
  },
  minimal: {
    name: "minimal",
    colors: {
      primary: "\x1b[0m",
      secondary: "\x1b[0m",
      success: "\x1b[0m",
      warning: "\x1b[0m",
      error: "\x1b[0m",
      info: "\x1b[0m",
      muted: "\x1b[2m",
      background: "\x1b[0m",
      foreground: "\x1b[0m",
    },
    symbols: {
      success: "+",
      error: "x",
      warning: "!",
      info: "-",
      bullet: "*",
      arrow: "->",
    },
  },
  colorful: {
    name: "colorful",
    colors: {
      primary: "\x1b[35;1m",    // bright magenta
      secondary: "\x1b[36;1m",  // bright cyan
      success: "\x1b[32;1m",    // bright green
      warning: "\x1b[33;1m",    // bright yellow
      error: "\x1b[31;1m",      // bright red
      info: "\x1b[34;1m",       // bright blue
      muted: "\x1b[90m",        // gray
      background: "\x1b[0m",
      foreground: "\x1b[0m",
    },
    symbols: {
      success: "✅",
      error: "❌",
      warning: "⚠️",
      info: "ℹ️",
      bullet: "●",
      arrow: "➜",
    },
  },
  dark: {
    name: "dark",
    colors: {
      primary: "\x1b[38;5;141m",    // soft purple
      secondary: "\x1b[38;5;75m",   // soft blue
      success: "\x1b[38;5;114m",    // soft green
      warning: "\x1b[38;5;215m",    // soft orange
      error: "\x1b[38;5;203m",      // soft red
      info: "\x1b[38;66m",          // soft cyan
      muted: "\x1b[38;5;240m",      // dark gray
      background: "\x1b[0m",
      foreground: "\x1b[0m",
    },
    symbols: {
      success: "✓",
      error: "✗",
      warning: "⚠",
      info: "ℹ",
      bullet: "•",
      arrow: "→",
    },
  },
  neon: {
    name: "neon",
    colors: {
      primary: "\x1b[38;5;201m",    // neon pink
      secondary: "\x1b[38;5;51m",   // neon cyan
      success: "\x1b[38;5;46m",     // neon green
      warning: "\x1b[38;5;226m",    // neon yellow
      error: "\x1b[38;5;196m",      // neon red
      info: "\x1b[38;5;39m",        // neon blue
      muted: "\x1b[38;5;240m",      // gray
      background: "\x1b[0m",
      foreground: "\x1b[0m",
    },
    symbols: {
      success: "◆",
      error: "◇",
      warning: "◆",
      info: "◇",
      bullet: "◆",
      arrow: "►",
    },
  },
  retro: {
    name: "retro",
    colors: {
      primary: "\x1b[38;5;130m",    // brown
      secondary: "\x1b[38;5;94m",   // dark brown
      success: "\x1b[38;5;100m",    // olive
      warning: "\x1b[38;5;136m",    // khaki
      error: "\x1b[38;5;124m",      // dark red
      info: "\x1b[38;5;66m",        // teal
      muted: "\x1b[38;5;240m",      // gray
      background: "\x1b[0m",
      foreground: "\x1b[0m",
    },
    symbols: {
      success: "[OK]",
      error: "[!!]",
      warning: "[??]",
      info: "[--]",
      bullet: ">",
      arrow: "=>",
    },
  },
}

// Current theme
let currentTheme: Theme = themes.default

// Get current theme
export function getTheme(): Theme {
  return currentTheme
}

// Set theme
export function setTheme(themeName: string): boolean {
  if (themes[themeName]) {
    currentTheme = themes[themeName]
    return true
  }
  return false
}

// Get theme names
export function getThemeNames(): string[] {
  return Object.keys(themes)
}

// Get color shorthand
export function getColors() {
  return currentTheme.colors
}

// Get symbols
export function getSymbols() {
  return currentTheme.symbols
}
