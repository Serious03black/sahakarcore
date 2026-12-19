/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: { 50: '#eef6ff', 100: '#d9eaff', 200: '#bcd9ff', 500: '#2f74d0', 600: '#1f5fb8', 700: '#1a4c93', 800: '#173f78', 900: '#12305a' },
      },
      fontFamily: { sans: ['"Noto Sans"', '"Noto Sans Devanagari"', 'system-ui', 'Segoe UI', 'sans-serif'] },
    },
  },
  plugins: [],
};
