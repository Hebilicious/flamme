/**
 * A file Nitro bundles as-is: `import file from 'raw:./file'`. A text type (`.txt`, `.sql`) is a
 * string, anything else (a `.graphql` SDL) the file's bytes.
 */
declare module 'raw:*' {
  const content: string | Uint8Array;
  export default content;
}
