/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#0b0d12', 900: '#10131a', 850: '#151923', 800: '#1a1f2b', 700: '#252b3a', 600: '#323a4d', 500: '#4a5470', 400: '#6b7591', 300: '#97a0b8', 200: '#c3c9d9', 100: '#e6e9f1' },
        accent: { DEFAULT: '#7c5cff', 400: '#9a82ff', 600: '#6243f0' },
      },
      fontFamily: { sans: ['Inter', 'system-ui', 'Segoe UI', 'Roboto', 'sans-serif'], mono: ['JetBrains Mono', 'ui-monospace', 'monospace'] },
    },
  },
  plugins: [],
};
