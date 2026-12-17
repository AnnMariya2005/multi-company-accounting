import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#f1f5f9",
          100: "#e2e8f0",
          600: "#1e3a5f",
          700: "#172d4a",
          800: "#102036",
        },
      },
    },
  },
  plugins: [],
};

export default config;
