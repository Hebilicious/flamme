/**
 * `@flamme-graphql/content-mapper` — TypeScript 7.1 Content Mapper for Flamme `.gql` and `.graphql`
 * documents and schemas.
 */

export {
  createContentMapper,
  type ContentMapperDeps,
  type ContentMapperServer,
  type FlammeContentMapperOptions,
} from './mapper.js';
export {
  FrameDecoder,
  encodeFrame,
  type CloseProjectParams,
  type InitializeParams,
  type InitializeResult,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type MapperDiagnostic,
  type OpenProjectParams,
  type OpenProjectResult,
  type OptionDiagnosticResult,
  type PositionEncoding,
  type SpanMapSegment,
  type TransformParams,
  type TransformResult,
} from './protocol.js';
export {
  registerFlammeNodeLoader,
  type FlammeNodeLoader,
  type NodeLoaderOptions,
} from './node-loader.js';
export type {
  ConfigWorkerInput,
  ConfigWorkerOutput,
  ResolvedMapperClient,
} from './config-worker.js';
