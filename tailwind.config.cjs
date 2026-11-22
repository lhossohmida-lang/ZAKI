/** @type {import('tailwindcss').Config} */
// Tailwind v3 on purpose: v4 relies on color-mix()/@property (Chromium 111+), Electron 22 ships Chromium 108.
const colors = require('tailwindcss/colors');

module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Cairo', 'Tahoma', 'Arial', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#effaf8',
          100: '#d7f2ec',
          200: '#b0e4da',
          300: '#7fcfc1',
          400: '#4cb3a3',
          500: '#2f9789',
          600: '#22796f',
          700: '#1f625b',
          800: '#1d4f4a',
          900: '#1b423e',
        },
        // Claymorphism: light slates become warm clay neutrals so every existing
        // panel, table row and divider matches the clay surfaces.
        slate: { ...colors.slate, 50: '#f6f2ec', 100: '#efe9e0', 200: '#e5ddd1', 300: '#d6ccbd' },
        clay: {
          bg: '#efeae2',
          surface: '#faf7f2',
          sunken: '#ebe4d9',
          mint: '#bfe9df',
          peach: '#ffd6c2',
          butter: '#ffe9a8',
          lavender: '#d9d2ff',
          coral: '#ffc2b8',
          sky: '#cfe6ff',
        },
      },
      boxShadow: {
        // outer drop + inner shadow (bottom-right) + inner highlight (top-left)
        clay: '12px 14px 28px rgba(140,118,90,.22), inset -6px -7px 12px rgba(120,96,70,.09), inset 6px 6px 12px rgba(255,255,255,.95)',
        'clay-sm': '6px 7px 14px rgba(140,118,90,.20), inset -3px -4px 7px rgba(120,96,70,.08), inset 3px 3px 7px rgba(255,255,255,.95)',
        'clay-lg': '24px 30px 60px rgba(90,70,45,.28), inset -8px -10px 16px rgba(120,96,70,.09), inset 8px 8px 16px rgba(255,255,255,.95)',
        'clay-inset': 'inset 4px 5px 9px rgba(140,118,90,.22), inset -4px -4px 8px rgba(255,255,255,.85)',
        'clay-btn': '6px 8px 16px rgba(60,45,30,.25), inset -4px -5px 9px rgba(0,0,0,.16), inset 4px 4px 8px rgba(255,255,255,.4)',
        'clay-pressed': 'inset 4px 5px 10px rgba(0,0,0,.18), inset -3px -3px 7px rgba(255,255,255,.3)',
      },
      borderRadius: {
        clay: '28px',
      },
    },
  },
  plugins: [],
};
