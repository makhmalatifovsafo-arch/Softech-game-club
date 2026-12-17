// Run from the repository root after changing cashier utility classes:
// npx --yes tailwindcss@3.4.17 -c scripts/cashier-tailwind.cjs -o NetCafeServer/public/cashier-utilities.css --minify
module.exports = {
  content: ['NetCafeServer/public/index.html', 'NetCafeServer/public/*.js'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
    },
  },
};
