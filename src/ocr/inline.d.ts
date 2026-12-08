// Files that esbuild bundles as text (see `inlineText` in esbuild.config.mjs).
declare module 'inline:*' {
  const text: string;
  export default text;
}
