/// <reference types="vite/client" />

/** This build's id (vite.config.ts). The precache manifest carries the newest one. */
declare const __BUILD_ID__: string

/**
 * True only in the public build (`vite build --mode public` into dist-public/): no sync, no service worker, files
 * instead. False everywhere else (dev and the self-hosted build). Never read it in a module the Node tests import
 * (tokenize, font, glyph): Node has no build step to replace it.
 */
declare const __PUBLIC__: boolean

/**
 * True only in the public build with Help on (`npm run build:public:help`, mode public-help), the build the live copy
 * uses. `npm run build:public` leaves Help out. The self-hosted build never has it.
 */
declare const __PUBLIC_HELP__: boolean
