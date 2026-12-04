import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'

// Le site est servi depuis un sous-chemin sur GitHub Pages
// (https://<user>.github.io/budget-personnel/). Le `base` doit donc être identique en
// dev et en build : le scope du service worker et le `start_url` du manifest en
// dépendent, et une incohérence casserait l'installation en écran d'accueil.
// Surchargeable par VITE_BASE pour un domaine personnalisé ou un autre dépôt.
const base = process.env.VITE_BASE ?? '/budget-personnel/'

export default defineConfig({
  base,
  // Date de construction, affichée dans les Réglages : savoir quelle version
  // tourne sur le téléphone, sans deviner.
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  plugins: [
    react(),
    VitePWA({
      // « prompt » et non « autoUpdate » : la mise à jour est appliquée par
      // `UpdatePrompt`, qui attend que rien ne soit en cours de saisie.
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Budget Personnel',
        short_name: 'Budget',
        description:
          'Suivi de budget personnel, 100 % hors ligne. Vos données restent sur votre appareil.',
        lang: 'fr',
        dir: 'ltr',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0A0B0F',
        theme_color: '#0A0B0F',
        categories: ['finance', 'productivity'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Moteur OCR auto-hébergé : volumineux, jamais nécessaire avant un
        // import, mis en cache à la demande via `runtimeCaching` ci-dessous.
        globIgnores: ['**/tesseract/**', '**/tessdata/**'],
        // L'app est une SPA : toute navigation retombe sur index.html, ce qui
        // la rend utilisable hors ligne quelle que soit l'URL ouverte.
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [/^\/api/],
        cleanupOutdatedCaches: true,
        // Une nouvelle version prend la main dès son installation, sans
        // attendre qu'on touche « Mettre à jour » : sur iPhone, une version en
        // attente pouvait le rester des jours. `UpdatePrompt` recharge ensuite
        // la page au premier moment où rien n'est en cours de saisie.
        skipWaiting: true,
        clientsClaim: true,
        // Les moteurs OCR (wasm) et le modèle de langue française sont volumineux
        // (~7 Mo) : on ne les précache pas à l'installation, mais on les met en
        // cache dès leur premier téléchargement pour un import hors ligne ensuite.
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname.includes('/tesseract/') || url.pathname.includes('/tessdata/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'ocr-engine',
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
  },
} as Parameters<typeof defineConfig>[0])
