import { pluginModuleFederation } from '@module-federation/rsbuild-plugin';
import { defineConfig } from '@rsbuild/core';
import { pluginBabel } from '@rsbuild/plugin-babel';
import { pluginReact } from '@rsbuild/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import reactCompiler from 'babel-plugin-react-compiler';
// What web shares. The host provides each one (`import: false`), so the plugin
// never bundles a second React, router, query client or erxes-ui.
import { SHARED } from 'erxes-ui/federation';

export default defineConfig({
  plugins: [
    // Web's released build shares react/jsx-runtime but not jsx-dev-runtime, so dev compiles JSX
    // as production does; web reloads on a change instead of Fast Refresh.
    pluginReact({ swcReactOptions: { development: false }, fastRefresh: false }),
    // The React Compiler memoizes components and hooks; it runs on our source before SWC.
    pluginBabel({
      include: /[\\/]src[\\/]/,
      babelLoaderOptions: (options) => {
        options.plugins ??= [];
        options.plugins.unshift(reactCompiler);
      },
    }),
    pluginModuleFederation({
      name: 'frontline_ui',
      filename: 'remoteEntry.js',
      exposes: { './config': './src/config.tsx', './frontline': './src/Frontline.tsx' },
      dts: false,
      shared: Object.fromEntries(
        SHARED.map((name) => [name, { singleton: true, requiredVersion: false, import: false }]),
      ),
    }),
  ],
  // Web loads ./config and ./frontline from remoteEntry.js. The one page of its own runs WhatsApp
  // signup at a fixed address, since Meta allows its SDK only on domains listed one by one.
  source: { entry: { 'whatsapp-signup': './src/modules/integrations/signupWindow.ts' } },
  html: { template: './src/modules/integrations/signupWindow.html' },
  // As tsconfig.json's paths: @/ is a feature in src/modules, ~/ anything else in src.
  resolve: { alias: { '@': './src/modules', '~': './src' } },
  // Chunks load from wherever remoteEntry.js came from, not from web's origin.
  output: { assetPrefix: 'auto' },
  dev: { assetPrefix: true, lazyCompilation: false },
  server: { port: Number(process.env.UI_PORT) || 3099, cors: { origin: '*' } },
  tools: {
    // src/styles.css: the plugin's own Tailwind utilities.
    postcss: (_options, { addPlugins }) => addPlugins(tailwindcss()),
    // `?url` on a script or a wasm binary emits it as a file of its own and gives its address,
    // as an AudioWorklet module and its binary need (softphone/microphone.ts).
    rspack: {
      module: {
        rules: [
          {
            test: /\.(?:js|wasm)$/,
            resourceQuery: /[?&]url(?:&|=|$)/,
            type: 'asset/resource',
            generator: { filename: 'static/media/[name].[contenthash:8][ext]' },
          },
        ],
      },
    },
  },
});
