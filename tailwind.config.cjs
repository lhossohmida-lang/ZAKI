/** @type {import('tailwindcss').Config} */
// Tailwind v3 on purpose: v4 relies on color-mix()/@property (Chromium 111+), Electron 22 ships Chromium 108.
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
      },
    },
  },
  plugins: [],
};
