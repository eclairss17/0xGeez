/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: {
          DEFAULT: "#0a0b0f",
          raised: "#111218",
          card: "#13151d",
          hover: "#181b24",
        },
        line: "#23262f",
        ink: {
          DEFAULT: "#e7e9ee",
          dim: "#9aa0ad",
          faint: "#636a78",
        },
        brand: {
          DEFAULT: "#7c5cff",
          soft: "#a48bff",
          glow: "#9f85ff",
        },
        state: {
          locked: "#f5a524",
          released: "#30d158",
          refunded: "#ff6b6b",
          slashed: "#ff453a",
        },
        guardian: {
          normal: "#30d158",
          aggregating: "#0a84ff",
          migrating: "#f5a524",
          alert: "#ff453a",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        card: "0 1px 0 0 rgba(255,255,255,0.03) inset, 0 8px 24px -12px rgba(0,0,0,0.6)",
        glow: "0 0 0 1px rgba(124,92,255,0.4), 0 0 28px -4px rgba(124,92,255,0.45)",
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "pulse-ring": {
          "0%": { boxShadow: "0 0 0 0 rgba(124,92,255,0.5)" },
          "100%": { boxShadow: "0 0 0 12px rgba(124,92,255,0)" },
        },
        shimmer: {
          "100%": { transform: "translateX(100%)" },
        },
      },
      animation: {
        "fade-up": "fade-up 0.5s ease-out both",
        "pulse-ring": "pulse-ring 1.8s ease-out infinite",
      },
    },
  },
  plugins: [],
};
