/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const webBase = '/quran-halaqa/v4/';

export default defineConfig(({ mode }) => {
  const android = mode === 'android';
  return {
    plugins: [
      preact(),
      tailwindcss(),
      // With viewport-fit=auto Capacitor handles insets for the whole WebView,
      // including fixed controls, dialogs and the on-screen keyboard.
      android && {
        name: 'android-viewport',
        transformIndexHtml(html) {
          return html.replace('viewport-fit=cover', 'viewport-fit=auto');
        },
      },
      VitePWA({
        // Android already serves a versioned, local copy. Never cache it again.
        disable: android,
        registerType: 'autoUpdate', // new deploys activate immediately, no prompt
        // Only the admin entry becomes the installable app; the parent page
        // (child.html) is intentionally excluded — parents open a one-off report
        // link, they don't install an app.
        filename: 'sw.js',
        includeAssets: ['icons/apple-touch-icon.png'],
        manifest: {
          name: 'متابعة حفظ القرآن',
          short_name: 'متابعة الحفظ',
          description: 'متابعة حفظ وتسميع حلقة القرآن',
          lang: 'ar',
          dir: 'rtl',
          id: webBase,
          scope: webBase,
          start_url: webBase,
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#FAF7F0',
          theme_color: '#0F3D2E',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            {
              src: 'icons/maskable-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: 'icons/maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
          navigateFallback: webBase + 'index.html',
          navigateFallbackDenylist: [/\/child\.html(\?.*)?$/],
        },
        devOptions: { enabled: false },
      }),
    ],
    base: android ? '/' : webBase,
    build: {
      outDir: android ? 'dist-android' : 'dist',
      // Parent reports are shared via the existing public web URL.
      rollupOptions: {
        input: android ? 'index.html' : { main: 'index.html', child: 'child.html' },
      },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
    },
  };
});
