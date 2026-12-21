import ts from 'typescript-js';

const file = 'UserHeader.ts';

self.addEventListener('message', (event: MessageEvent<{ source: string; id: number }>) => {
  const { source, id } = event.data;
  const input = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const options: ts.CompilerOptions = { noLib: true, noEmit: true, strict: true, types: [] };
  const host: ts.CompilerHost = {
    getSourceFile: (name) => (name === file ? input : undefined),
    getDefaultLibFileName: () => '',
    writeFile: () => {},
    getCurrentDirectory: () => '',
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => name === file,
    readFile: (name) => (name === file ? source : undefined),
  };
  const program = ts.createProgram([file], options, host);
  const error = program.getSemanticDiagnostics(input)[0];
  const message = error
    ? 'TS' + error.code + ' · ' + ts.flattenDiagnosticMessageText(error.messageText, ' ')
    : '';
  self.postMessage({ id, message }, { transfer: [] });
});
