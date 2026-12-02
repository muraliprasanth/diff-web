/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

// mammoth's prebuilt browser bundle (UMD); typed where it is used.
declare module 'mammoth/mammoth.browser.min.js' {
  const mammoth: unknown;
  export default mammoth;
}
