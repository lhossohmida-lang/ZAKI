// Same clay design tokens as the PC app.
const base = require('../tailwind.config.cjs');
module.exports = { ...base, content: ['./index.html', './src/**/*.{ts,tsx}'] };
