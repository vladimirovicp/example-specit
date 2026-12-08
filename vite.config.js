import { fileURLToPath } from 'node:url';

const htmlEntry = (path) => fileURLToPath(new URL(path, import.meta.url));

export default {
  input: {
    home: htmlEntry('./index.html'),
    news: htmlEntry('./news/index.html'),
    'news-kyrgyzstan': htmlEntry('./news/kyrgyzstan-courses/index.html'),
    about: htmlEntry('./about/index.html'),
    education: htmlEntry('./sveden/index.html'),
  },
  appType: 'mpa',
  base: './',
  publicDir: false,
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
};
