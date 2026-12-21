import { withJsonSchema } from "@acid-cat/core-ts";
import type { StandardSchemaV1 } from "@acid-cat/core-ts";
import type { JsonObject } from "@acid-cat/spec-ts";

type Path = readonly PropertyKey[];

type Issues = { readonly message: string; readonly path: Path }[];

function report(issues: Issues, path: Path, message: string): void {
  issues.push({ message, path });
}

function isJsonObject(value: unknown): value is { readonly [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function equalJson(left: unknown, right: unknown): boolean {
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) if (!equalJson(left[index], right[index])) return false;
    return true;
  }
  if (!isJsonObject(left)) return left === right;
  const prototype: unknown = Object.getPrototypeOf(left);
  if (!isJsonObject(right) || (prototype !== null && !(isJsonObject(prototype) && prototype.constructor === Object))) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && equalJson(left[key], right[key]));
}

function equalsOneOf(value: unknown, values: readonly unknown[]): boolean {
  return values.some((each) => equalJson(value, each));
}

type Check<T> = (value: unknown, path: Path, issues: Issues) => value is T;

function standard<T>(check: Check<T>, jsonSchema: JsonObject) {
  const schema: StandardSchemaV1<T> = {
    "~standard": {
      version: 1,
      vendor: "acid-cat",
      validate: (value) => {
        const issues: Issues = [];
        return check(value, [], issues) ? { value } : { issues };
      },
    },
  };
  return withJsonSchema(schema, jsonSchema);
}

const $def_ArtifactKind = {
  "enum": [
    "query",
    "mutation",
    "subscription",
    "fragment"
  ]
} as const;

const $def_CompileFailed = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "CompileFailed"
    },
    "diagnostics": {
      "items": {
        "$ref": "#/$defs/Diagnostic"
      },
      "type": "array"
    },
    "message": {
      "type": "string"
    }
  },
  "required": [
    "_tag",
    "message",
    "diagnostics"
  ],
  "type": "object"
} as const;

const $def_ConfigError = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "ConfigError"
    },
    "code": {
      "type": "string"
    },
    "message": {
      "type": "string"
    }
  },
  "required": [
    "_tag",
    "code",
    "message"
  ],
  "type": "object"
} as const;

const $def_Diagnostic = {
  "additionalProperties": false,
  "properties": {
    "client": {
      "type": [
        "string",
        "null"
      ]
    },
    "code": {
      "description": "Flamme diagnostic code.",
      "type": "string"
    },
    "column": {
      "minimum": 1,
      "type": "integer"
    },
    "file": {
      "type": "string"
    },
    "hint": {
      "type": [
        "string",
        "null"
      ]
    },
    "line": {
      "minimum": 1,
      "type": "integer"
    },
    "message": {
      "type": "string"
    },
    "severity": {
      "enum": [
        "error",
        "warning",
        "info"
      ]
    }
  },
  "required": [
    "code",
    "severity",
    "message",
    "file",
    "line",
    "column",
    "hint"
  ],
  "type": "object"
} as const;

const $def_DocumentExplanation = {
  "properties": {
    "hash": {
      "type": "string"
    },
    "keys": {
      "items": {
        "$ref": "#/$defs/ExplainKey"
      },
      "type": "array"
    },
    "kind": {
      "$ref": "#/$defs/ArtifactKind"
    },
    "lists": {
      "items": {
        "$ref": "#/$defs/ExplainList"
      },
      "type": "array"
    },
    "loading": {
      "enum": [
        "local",
        "global"
      ]
    },
    "name": {
      "type": "string"
    },
    "paginated": {
      "items": {
        "items": {
          "type": "string"
        },
        "type": "array"
      },
      "type": "array"
    },
    "partial": {
      "type": "boolean"
    },
    "policy": {
      "enum": [
        "CacheOrNetwork",
        "CacheAndNetwork",
        "NetworkOnly",
        "CacheOnly"
      ]
    },
    "raw": {
      "type": "string"
    },
    "refetch": {
      "type": "object"
    },
    "rootType": {
      "type": "string"
    },
    "selection": {
      "items": {
        "$ref": "#/$defs/ExplainSelection"
      },
      "type": "array"
    },
    "source": {
      "type": "string"
    },
    "types": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "variables": {
      "items": {
        "$ref": "#/$defs/ExplainVariable"
      },
      "type": "array"
    }
  },
  "required": [
    "name",
    "kind",
    "rootType",
    "hash",
    "source",
    "raw",
    "selection",
    "keys",
    "lists",
    "paginated",
    "variables",
    "types"
  ],
  "type": "object"
} as const;

const $def_ExplainKey = {
  "additionalProperties": false,
  "properties": {
    "fields": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "injected": {
      "type": "boolean"
    },
    "path": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "type": {
      "type": "string"
    }
  },
  "required": [
    "path",
    "type",
    "fields",
    "injected"
  ],
  "type": "object"
} as const;

const $def_ExplainList = {
  "additionalProperties": false,
  "properties": {
    "connection": {
      "type": "boolean"
    },
    "name": {
      "type": "string"
    },
    "type": {
      "type": "string"
    }
  },
  "required": [
    "name",
    "type",
    "connection"
  ],
  "type": "object"
} as const;

const $def_ExplainSelection = {
  "properties": {
    "arguments": {
      "type": "object"
    },
    "fields": {
      "items": {
        "$ref": "#/$defs/ExplainSelection"
      },
      "type": "array"
    },
    "fragment": {
      "type": "string"
    },
    "inlined": {
      "type": "boolean"
    },
    "isKey": {
      "type": "boolean"
    },
    "key": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "field",
        "fragment",
        "inline"
      ]
    },
    "list": {
      "type": "object"
    },
    "loading": {
      "type": "object"
    },
    "modifiers": {
      "type": "string"
    },
    "nullable": {
      "type": "boolean"
    },
    "pagination": {
      "type": "object"
    },
    "type": {
      "type": "string"
    },
    "updates": {
      "items": {
        "enum": [
          "append",
          "prepend"
        ]
      },
      "type": "array"
    },
    "visible": {
      "type": "boolean"
    }
  },
  "required": [
    "key",
    "kind",
    "type",
    "modifiers",
    "visible",
    "nullable"
  ],
  "type": "object"
} as const;

const $def_ExplainVariable = {
  "additionalProperties": false,
  "properties": {
    "hasDefault": {
      "type": "boolean"
    },
    "name": {
      "type": "string"
    },
    "type": {
      "type": "string"
    }
  },
  "required": [
    "name",
    "type",
    "hasDefault"
  ],
  "type": "object"
} as const;

const $def_FragmentDefinitionSite = {
  "additionalProperties": false,
  "properties": {
    "column": {
      "minimum": 1,
      "type": "integer"
    },
    "file": {
      "type": "string"
    },
    "line": {
      "minimum": 1,
      "type": "integer"
    },
    "onType": {
      "type": "string"
    }
  },
  "required": [
    "file",
    "line",
    "column",
    "onType"
  ],
  "type": "object"
} as const;

const $def_FragmentSpreadSite = {
  "additionalProperties": false,
  "properties": {
    "column": {
      "minimum": 1,
      "type": "integer"
    },
    "document": {
      "type": "string"
    },
    "file": {
      "type": "string"
    },
    "kind": {
      "$ref": "#/$defs/ArtifactKind"
    },
    "line": {
      "minimum": 1,
      "type": "integer"
    }
  },
  "required": [
    "document",
    "kind",
    "file",
    "line",
    "column"
  ],
  "type": "object"
} as const;

const $def_InitChange = {
  "additionalProperties": false,
  "properties": {
    "diff": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "kind": {
      "enum": [
        "create",
        "update"
      ]
    },
    "path": {
      "type": "string"
    }
  },
  "required": [
    "path",
    "kind"
  ],
  "type": "object"
} as const;

const $def_NativeUnavailable = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "NativeUnavailable"
    },
    "code": {
      "type": "string"
    },
    "message": {
      "type": "string"
    }
  },
  "required": [
    "_tag",
    "code",
    "message"
  ],
  "type": "object"
} as const;

const $def_NotFound = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "NotFound"
    },
    "available": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "kind": {
      "enum": [
        "document",
        "fragment"
      ]
    },
    "name": {
      "type": "string"
    }
  },
  "required": [
    "_tag",
    "kind",
    "name",
    "available"
  ],
  "type": "object"
} as const;

const $def_SchemaError = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "SchemaError"
    },
    "code": {
      "type": "string"
    },
    "message": {
      "type": "string"
    }
  },
  "required": [
    "_tag",
    "code",
    "message"
  ],
  "type": "object"
} as const;

export const $defs = {
  "ArtifactKind": $def_ArtifactKind,
  "CompileFailed": $def_CompileFailed,
  "ConfigError": $def_ConfigError,
  "Diagnostic": $def_Diagnostic,
  "DocumentExplanation": $def_DocumentExplanation,
  "ExplainKey": $def_ExplainKey,
  "ExplainList": $def_ExplainList,
  "ExplainSelection": $def_ExplainSelection,
  "ExplainVariable": $def_ExplainVariable,
  "FragmentDefinitionSite": $def_FragmentDefinitionSite,
  "FragmentSpreadSite": $def_FragmentSpreadSite,
  "InitChange": $def_InitChange,
  "NativeUnavailable": $def_NativeUnavailable,
  "NotFound": $def_NotFound,
  "SchemaError": $def_SchemaError,
} as const;

export type ArtifactKind = "query" | "mutation" | "subscription" | "fragment";
function checkArtifactKind(value: unknown, path: Path, issues: Issues): value is ArtifactKind {
  const count = issues.length;
  if (!(value === "query" || value === "mutation" || value === "subscription" || value === "fragment")) report(issues, path, "must be one of \"query\", \"mutation\", \"subscription\", \"fragment\"");
  return issues.length === count;
}
export const ArtifactKind = standard(checkArtifactKind, { "$ref":"#/$defs/ArtifactKind", $defs: { "ArtifactKind": $def_ArtifactKind } });

export type CompileFailed = { readonly "_tag": "CompileFailed"; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "message": string };
function checkCompileFailed(value: unknown, path: Path, issues: Issues): value is CompileFailed {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["CompileFailed"])) report(issues, [...path, "_tag"], "must be \"CompileFailed\"");
    }
    if (Object.hasOwn(value, "diagnostics")) {
      const value2 = value["diagnostics"];
      if (!Array.isArray(value2)) report(issues, [...path, "diagnostics"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          checkDiagnostic(item4, [...path, "diagnostics", index3], issues);
        }
      }
    }
    if (Object.hasOwn(value, "message")) {
      const value5 = value["message"];
      if (!(typeof value5 === "string")) report(issues, [...path, "message"], "must be a string");
    }
    for (const key6 of Object.keys(value)) {
      if (!(["_tag","diagnostics","message"].includes(key6))) {
        report(issues, [...path, key6], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const CompileFailed = standard(checkCompileFailed, { "$ref":"#/$defs/CompileFailed", $defs: { "CompileFailed": $def_CompileFailed, "Diagnostic": $def_Diagnostic } });

export type ConfigError = { readonly "_tag": "ConfigError"; readonly "code": string; readonly "message": string };
function checkConfigError(value: unknown, path: Path, issues: Issues): value is ConfigError {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["ConfigError"])) report(issues, [...path, "_tag"], "must be \"ConfigError\"");
    }
    if (Object.hasOwn(value, "code")) {
      const value2 = value["code"];
      if (!(typeof value2 === "string")) report(issues, [...path, "code"], "must be a string");
    }
    if (Object.hasOwn(value, "message")) {
      const value3 = value["message"];
      if (!(typeof value3 === "string")) report(issues, [...path, "message"], "must be a string");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["_tag","code","message"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ConfigError = standard(checkConfigError, { "$ref":"#/$defs/ConfigError", $defs: { "ConfigError": $def_ConfigError } });

export type Diagnostic = { readonly "client"?: string | null; readonly "code": string; readonly "column": number; readonly "file": string; readonly "hint": string | null; readonly "line": number; readonly "message": string; readonly "severity": "error" | "warning" | "info" };
function checkDiagnostic(value: unknown, path: Path, issues: Issues): value is Diagnostic {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "severity")) report(issues, path, "must have the property \"severity\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "line")) report(issues, path, "must have the property \"line\"");
    if (!Object.hasOwn(value, "column")) report(issues, path, "must have the property \"column\"");
    if (!Object.hasOwn(value, "hint")) report(issues, path, "must have the property \"hint\"");
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string" || value1 === null)) report(issues, [...path, "client"], "must be a string or null");
    }
    if (Object.hasOwn(value, "code")) {
      const value2 = value["code"];
      if (!(typeof value2 === "string")) report(issues, [...path, "code"], "must be a string");
    }
    if (Object.hasOwn(value, "column")) {
      const value3 = value["column"];
      if (!Number.isInteger(value3)) report(issues, [...path, "column"], "must be an integer");
      if (typeof value3 === "number") {
        if (value3 < 1) report(issues, [...path, "column"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "file")) {
      const value4 = value["file"];
      if (!(typeof value4 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "hint")) {
      const value5 = value["hint"];
      if (!(typeof value5 === "string" || value5 === null)) report(issues, [...path, "hint"], "must be a string or null");
    }
    if (Object.hasOwn(value, "line")) {
      const value6 = value["line"];
      if (!Number.isInteger(value6)) report(issues, [...path, "line"], "must be an integer");
      if (typeof value6 === "number") {
        if (value6 < 1) report(issues, [...path, "line"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "message")) {
      const value7 = value["message"];
      if (!(typeof value7 === "string")) report(issues, [...path, "message"], "must be a string");
    }
    if (Object.hasOwn(value, "severity")) {
      const value8 = value["severity"];
      if (!(value8 === "error" || value8 === "warning" || value8 === "info")) report(issues, [...path, "severity"], "must be one of \"error\", \"warning\", \"info\"");
    }
    for (const key9 of Object.keys(value)) {
      if (!(["client","code","column","file","hint","line","message","severity"].includes(key9))) {
        report(issues, [...path, key9], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const Diagnostic = standard(checkDiagnostic, { "$ref":"#/$defs/Diagnostic", $defs: { "Diagnostic": $def_Diagnostic } });

export type DocumentExplanation = { readonly "hash": string; readonly "keys": ReadonlyArray<ExplainKey>; readonly "kind": ArtifactKind; readonly "lists": ReadonlyArray<ExplainList>; readonly "loading"?: "local" | "global"; readonly "name": string; readonly "paginated": ReadonlyArray<ReadonlyArray<string>>; readonly "partial"?: boolean; readonly "policy"?: "CacheOrNetwork" | "CacheAndNetwork" | "NetworkOnly" | "CacheOnly"; readonly "raw": string; readonly "refetch"?: JsonObject; readonly "rootType": string; readonly "selection": ReadonlyArray<ExplainSelection>; readonly "source": string; readonly "types": ReadonlyArray<string>; readonly "variables": ReadonlyArray<ExplainVariable> };
function checkDocumentExplanation(value: unknown, path: Path, issues: Issues): value is DocumentExplanation {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "rootType")) report(issues, path, "must have the property \"rootType\"");
    if (!Object.hasOwn(value, "hash")) report(issues, path, "must have the property \"hash\"");
    if (!Object.hasOwn(value, "source")) report(issues, path, "must have the property \"source\"");
    if (!Object.hasOwn(value, "raw")) report(issues, path, "must have the property \"raw\"");
    if (!Object.hasOwn(value, "selection")) report(issues, path, "must have the property \"selection\"");
    if (!Object.hasOwn(value, "keys")) report(issues, path, "must have the property \"keys\"");
    if (!Object.hasOwn(value, "lists")) report(issues, path, "must have the property \"lists\"");
    if (!Object.hasOwn(value, "paginated")) report(issues, path, "must have the property \"paginated\"");
    if (!Object.hasOwn(value, "variables")) report(issues, path, "must have the property \"variables\"");
    if (!Object.hasOwn(value, "types")) report(issues, path, "must have the property \"types\"");
    if (Object.hasOwn(value, "hash")) {
      const value1 = value["hash"];
      if (!(typeof value1 === "string")) report(issues, [...path, "hash"], "must be a string");
    }
    if (Object.hasOwn(value, "keys")) {
      const value2 = value["keys"];
      if (!Array.isArray(value2)) report(issues, [...path, "keys"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          checkExplainKey(item4, [...path, "keys", index3], issues);
        }
      }
    }
    if (Object.hasOwn(value, "kind")) {
      const value5 = value["kind"];
      checkArtifactKind(value5, [...path, "kind"], issues);
    }
    if (Object.hasOwn(value, "lists")) {
      const value6 = value["lists"];
      if (!Array.isArray(value6)) report(issues, [...path, "lists"], "must be an array");
      if (Array.isArray(value6)) {
        for (const [index7, item8] of value6.entries()) {
          checkExplainList(item8, [...path, "lists", index7], issues);
        }
      }
    }
    if (Object.hasOwn(value, "loading")) {
      const value9 = value["loading"];
      if (!(value9 === "local" || value9 === "global")) report(issues, [...path, "loading"], "must be one of \"local\", \"global\"");
    }
    if (Object.hasOwn(value, "name")) {
      const value10 = value["name"];
      if (!(typeof value10 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "paginated")) {
      const value11 = value["paginated"];
      if (!Array.isArray(value11)) report(issues, [...path, "paginated"], "must be an array");
      if (Array.isArray(value11)) {
        for (const [index12, item13] of value11.entries()) {
          if (!Array.isArray(item13)) report(issues, [...path, "paginated", index12], "must be an array");
          if (Array.isArray(item13)) {
            for (const [index14, item15] of item13.entries()) {
              if (!(typeof item15 === "string")) report(issues, [...path, "paginated", index12, index14], "must be a string");
            }
          }
        }
      }
    }
    if (Object.hasOwn(value, "partial")) {
      const value16 = value["partial"];
      if (!(typeof value16 === "boolean")) report(issues, [...path, "partial"], "must be a boolean");
    }
    if (Object.hasOwn(value, "policy")) {
      const value17 = value["policy"];
      if (!(value17 === "CacheOrNetwork" || value17 === "CacheAndNetwork" || value17 === "NetworkOnly" || value17 === "CacheOnly")) report(issues, [...path, "policy"], "must be one of \"CacheOrNetwork\", \"CacheAndNetwork\", \"NetworkOnly\", \"CacheOnly\"");
    }
    if (Object.hasOwn(value, "raw")) {
      const value18 = value["raw"];
      if (!(typeof value18 === "string")) report(issues, [...path, "raw"], "must be a string");
    }
    if (Object.hasOwn(value, "refetch")) {
      const value19 = value["refetch"];
      if (!isJsonObject(value19)) report(issues, [...path, "refetch"], "must be an object");
    }
    if (Object.hasOwn(value, "rootType")) {
      const value20 = value["rootType"];
      if (!(typeof value20 === "string")) report(issues, [...path, "rootType"], "must be a string");
    }
    if (Object.hasOwn(value, "selection")) {
      const value21 = value["selection"];
      if (!Array.isArray(value21)) report(issues, [...path, "selection"], "must be an array");
      if (Array.isArray(value21)) {
        for (const [index22, item23] of value21.entries()) {
          checkExplainSelection(item23, [...path, "selection", index22], issues);
        }
      }
    }
    if (Object.hasOwn(value, "source")) {
      const value24 = value["source"];
      if (!(typeof value24 === "string")) report(issues, [...path, "source"], "must be a string");
    }
    if (Object.hasOwn(value, "types")) {
      const value25 = value["types"];
      if (!Array.isArray(value25)) report(issues, [...path, "types"], "must be an array");
      if (Array.isArray(value25)) {
        for (const [index26, item27] of value25.entries()) {
          if (!(typeof item27 === "string")) report(issues, [...path, "types", index26], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "variables")) {
      const value28 = value["variables"];
      if (!Array.isArray(value28)) report(issues, [...path, "variables"], "must be an array");
      if (Array.isArray(value28)) {
        for (const [index29, item30] of value28.entries()) {
          checkExplainVariable(item30, [...path, "variables", index29], issues);
        }
      }
    }
  }
  return issues.length === count;
}
export const DocumentExplanation = standard(checkDocumentExplanation, { "$ref":"#/$defs/DocumentExplanation", $defs: { "ArtifactKind": $def_ArtifactKind, "DocumentExplanation": $def_DocumentExplanation, "ExplainKey": $def_ExplainKey, "ExplainList": $def_ExplainList, "ExplainSelection": $def_ExplainSelection, "ExplainVariable": $def_ExplainVariable } });

export type ExplainKey = { readonly "fields": ReadonlyArray<string>; readonly "injected": boolean; readonly "path": ReadonlyArray<string>; readonly "type": string };
function checkExplainKey(value: unknown, path: Path, issues: Issues): value is ExplainKey {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "path")) report(issues, path, "must have the property \"path\"");
    if (!Object.hasOwn(value, "type")) report(issues, path, "must have the property \"type\"");
    if (!Object.hasOwn(value, "fields")) report(issues, path, "must have the property \"fields\"");
    if (!Object.hasOwn(value, "injected")) report(issues, path, "must have the property \"injected\"");
    if (Object.hasOwn(value, "fields")) {
      const value1 = value["fields"];
      if (!Array.isArray(value1)) report(issues, [...path, "fields"], "must be an array");
      if (Array.isArray(value1)) {
        for (const [index2, item3] of value1.entries()) {
          if (!(typeof item3 === "string")) report(issues, [...path, "fields", index2], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "injected")) {
      const value4 = value["injected"];
      if (!(typeof value4 === "boolean")) report(issues, [...path, "injected"], "must be a boolean");
    }
    if (Object.hasOwn(value, "path")) {
      const value5 = value["path"];
      if (!Array.isArray(value5)) report(issues, [...path, "path"], "must be an array");
      if (Array.isArray(value5)) {
        for (const [index6, item7] of value5.entries()) {
          if (!(typeof item7 === "string")) report(issues, [...path, "path", index6], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "type")) {
      const value8 = value["type"];
      if (!(typeof value8 === "string")) report(issues, [...path, "type"], "must be a string");
    }
    for (const key9 of Object.keys(value)) {
      if (!(["fields","injected","path","type"].includes(key9))) {
        report(issues, [...path, key9], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ExplainKey = standard(checkExplainKey, { "$ref":"#/$defs/ExplainKey", $defs: { "ExplainKey": $def_ExplainKey } });

export type ExplainList = { readonly "connection": boolean; readonly "name": string; readonly "type": string };
function checkExplainList(value: unknown, path: Path, issues: Issues): value is ExplainList {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "type")) report(issues, path, "must have the property \"type\"");
    if (!Object.hasOwn(value, "connection")) report(issues, path, "must have the property \"connection\"");
    if (Object.hasOwn(value, "connection")) {
      const value1 = value["connection"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "connection"], "must be a boolean");
    }
    if (Object.hasOwn(value, "name")) {
      const value2 = value["name"];
      if (!(typeof value2 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "type")) {
      const value3 = value["type"];
      if (!(typeof value3 === "string")) report(issues, [...path, "type"], "must be a string");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["connection","name","type"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ExplainList = standard(checkExplainList, { "$ref":"#/$defs/ExplainList", $defs: { "ExplainList": $def_ExplainList } });

export type ExplainSelection = { readonly "arguments"?: JsonObject; readonly "fields"?: ReadonlyArray<ExplainSelection>; readonly "fragment"?: string; readonly "inlined"?: boolean; readonly "isKey"?: boolean; readonly "key": string; readonly "kind": "field" | "fragment" | "inline"; readonly "list"?: JsonObject; readonly "loading"?: JsonObject; readonly "modifiers": string; readonly "nullable": boolean; readonly "pagination"?: JsonObject; readonly "type": string; readonly "updates"?: ReadonlyArray<"append" | "prepend">; readonly "visible": boolean };
function checkExplainSelection(value: unknown, path: Path, issues: Issues): value is ExplainSelection {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "key")) report(issues, path, "must have the property \"key\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "type")) report(issues, path, "must have the property \"type\"");
    if (!Object.hasOwn(value, "modifiers")) report(issues, path, "must have the property \"modifiers\"");
    if (!Object.hasOwn(value, "visible")) report(issues, path, "must have the property \"visible\"");
    if (!Object.hasOwn(value, "nullable")) report(issues, path, "must have the property \"nullable\"");
    if (Object.hasOwn(value, "arguments")) {
      const value1 = value["arguments"];
      if (!isJsonObject(value1)) report(issues, [...path, "arguments"], "must be an object");
    }
    if (Object.hasOwn(value, "fields")) {
      const value2 = value["fields"];
      if (!Array.isArray(value2)) report(issues, [...path, "fields"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          checkExplainSelection(item4, [...path, "fields", index3], issues);
        }
      }
    }
    if (Object.hasOwn(value, "fragment")) {
      const value5 = value["fragment"];
      if (!(typeof value5 === "string")) report(issues, [...path, "fragment"], "must be a string");
    }
    if (Object.hasOwn(value, "inlined")) {
      const value6 = value["inlined"];
      if (!(typeof value6 === "boolean")) report(issues, [...path, "inlined"], "must be a boolean");
    }
    if (Object.hasOwn(value, "isKey")) {
      const value7 = value["isKey"];
      if (!(typeof value7 === "boolean")) report(issues, [...path, "isKey"], "must be a boolean");
    }
    if (Object.hasOwn(value, "key")) {
      const value8 = value["key"];
      if (!(typeof value8 === "string")) report(issues, [...path, "key"], "must be a string");
    }
    if (Object.hasOwn(value, "kind")) {
      const value9 = value["kind"];
      if (!(value9 === "field" || value9 === "fragment" || value9 === "inline")) report(issues, [...path, "kind"], "must be one of \"field\", \"fragment\", \"inline\"");
    }
    if (Object.hasOwn(value, "list")) {
      const value10 = value["list"];
      if (!isJsonObject(value10)) report(issues, [...path, "list"], "must be an object");
    }
    if (Object.hasOwn(value, "loading")) {
      const value11 = value["loading"];
      if (!isJsonObject(value11)) report(issues, [...path, "loading"], "must be an object");
    }
    if (Object.hasOwn(value, "modifiers")) {
      const value12 = value["modifiers"];
      if (!(typeof value12 === "string")) report(issues, [...path, "modifiers"], "must be a string");
    }
    if (Object.hasOwn(value, "nullable")) {
      const value13 = value["nullable"];
      if (!(typeof value13 === "boolean")) report(issues, [...path, "nullable"], "must be a boolean");
    }
    if (Object.hasOwn(value, "pagination")) {
      const value14 = value["pagination"];
      if (!isJsonObject(value14)) report(issues, [...path, "pagination"], "must be an object");
    }
    if (Object.hasOwn(value, "type")) {
      const value15 = value["type"];
      if (!(typeof value15 === "string")) report(issues, [...path, "type"], "must be a string");
    }
    if (Object.hasOwn(value, "updates")) {
      const value16 = value["updates"];
      if (!Array.isArray(value16)) report(issues, [...path, "updates"], "must be an array");
      if (Array.isArray(value16)) {
        for (const [index17, item18] of value16.entries()) {
          if (!(item18 === "append" || item18 === "prepend")) report(issues, [...path, "updates", index17], "must be one of \"append\", \"prepend\"");
        }
      }
    }
    if (Object.hasOwn(value, "visible")) {
      const value19 = value["visible"];
      if (!(typeof value19 === "boolean")) report(issues, [...path, "visible"], "must be a boolean");
    }
  }
  return issues.length === count;
}
export const ExplainSelection = standard(checkExplainSelection, { "$ref":"#/$defs/ExplainSelection", $defs: { "ExplainSelection": $def_ExplainSelection } });

export type ExplainVariable = { readonly "hasDefault": boolean; readonly "name": string; readonly "type": string };
function checkExplainVariable(value: unknown, path: Path, issues: Issues): value is ExplainVariable {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "type")) report(issues, path, "must have the property \"type\"");
    if (!Object.hasOwn(value, "hasDefault")) report(issues, path, "must have the property \"hasDefault\"");
    if (Object.hasOwn(value, "hasDefault")) {
      const value1 = value["hasDefault"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "hasDefault"], "must be a boolean");
    }
    if (Object.hasOwn(value, "name")) {
      const value2 = value["name"];
      if (!(typeof value2 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "type")) {
      const value3 = value["type"];
      if (!(typeof value3 === "string")) report(issues, [...path, "type"], "must be a string");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["hasDefault","name","type"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ExplainVariable = standard(checkExplainVariable, { "$ref":"#/$defs/ExplainVariable", $defs: { "ExplainVariable": $def_ExplainVariable } });

export type FragmentDefinitionSite = { readonly "column": number; readonly "file": string; readonly "line": number; readonly "onType": string };
function checkFragmentDefinitionSite(value: unknown, path: Path, issues: Issues): value is FragmentDefinitionSite {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "line")) report(issues, path, "must have the property \"line\"");
    if (!Object.hasOwn(value, "column")) report(issues, path, "must have the property \"column\"");
    if (!Object.hasOwn(value, "onType")) report(issues, path, "must have the property \"onType\"");
    if (Object.hasOwn(value, "column")) {
      const value1 = value["column"];
      if (!Number.isInteger(value1)) report(issues, [...path, "column"], "must be an integer");
      if (typeof value1 === "number") {
        if (value1 < 1) report(issues, [...path, "column"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "file")) {
      const value2 = value["file"];
      if (!(typeof value2 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "line")) {
      const value3 = value["line"];
      if (!Number.isInteger(value3)) report(issues, [...path, "line"], "must be an integer");
      if (typeof value3 === "number") {
        if (value3 < 1) report(issues, [...path, "line"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "onType")) {
      const value4 = value["onType"];
      if (!(typeof value4 === "string")) report(issues, [...path, "onType"], "must be a string");
    }
    for (const key5 of Object.keys(value)) {
      if (!(["column","file","line","onType"].includes(key5))) {
        report(issues, [...path, key5], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const FragmentDefinitionSite = standard(checkFragmentDefinitionSite, { "$ref":"#/$defs/FragmentDefinitionSite", $defs: { "FragmentDefinitionSite": $def_FragmentDefinitionSite } });

export type FragmentSpreadSite = { readonly "column": number; readonly "document": string; readonly "file": string; readonly "kind": ArtifactKind; readonly "line": number };
function checkFragmentSpreadSite(value: unknown, path: Path, issues: Issues): value is FragmentSpreadSite {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "document")) report(issues, path, "must have the property \"document\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "line")) report(issues, path, "must have the property \"line\"");
    if (!Object.hasOwn(value, "column")) report(issues, path, "must have the property \"column\"");
    if (Object.hasOwn(value, "column")) {
      const value1 = value["column"];
      if (!Number.isInteger(value1)) report(issues, [...path, "column"], "must be an integer");
      if (typeof value1 === "number") {
        if (value1 < 1) report(issues, [...path, "column"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "document")) {
      const value2 = value["document"];
      if (!(typeof value2 === "string")) report(issues, [...path, "document"], "must be a string");
    }
    if (Object.hasOwn(value, "file")) {
      const value3 = value["file"];
      if (!(typeof value3 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "kind")) {
      const value4 = value["kind"];
      checkArtifactKind(value4, [...path, "kind"], issues);
    }
    if (Object.hasOwn(value, "line")) {
      const value5 = value["line"];
      if (!Number.isInteger(value5)) report(issues, [...path, "line"], "must be an integer");
      if (typeof value5 === "number") {
        if (value5 < 1) report(issues, [...path, "line"], "must be at least 1");
      }
    }
    for (const key6 of Object.keys(value)) {
      if (!(["column","document","file","kind","line"].includes(key6))) {
        report(issues, [...path, key6], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const FragmentSpreadSite = standard(checkFragmentSpreadSite, { "$ref":"#/$defs/FragmentSpreadSite", $defs: { "ArtifactKind": $def_ArtifactKind, "FragmentSpreadSite": $def_FragmentSpreadSite } });

export type InitChange = { readonly "diff"?: ReadonlyArray<string>; readonly "kind": "create" | "update"; readonly "path": string };
function checkInitChange(value: unknown, path: Path, issues: Issues): value is InitChange {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "path")) report(issues, path, "must have the property \"path\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (Object.hasOwn(value, "diff")) {
      const value1 = value["diff"];
      if (!Array.isArray(value1)) report(issues, [...path, "diff"], "must be an array");
      if (Array.isArray(value1)) {
        for (const [index2, item3] of value1.entries()) {
          if (!(typeof item3 === "string")) report(issues, [...path, "diff", index2], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "kind")) {
      const value4 = value["kind"];
      if (!(value4 === "create" || value4 === "update")) report(issues, [...path, "kind"], "must be one of \"create\", \"update\"");
    }
    if (Object.hasOwn(value, "path")) {
      const value5 = value["path"];
      if (!(typeof value5 === "string")) report(issues, [...path, "path"], "must be a string");
    }
    for (const key6 of Object.keys(value)) {
      if (!(["diff","kind","path"].includes(key6))) {
        report(issues, [...path, key6], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const InitChange = standard(checkInitChange, { "$ref":"#/$defs/InitChange", $defs: { "InitChange": $def_InitChange } });

export type NativeUnavailable = { readonly "_tag": "NativeUnavailable"; readonly "code": string; readonly "message": string };
function checkNativeUnavailable(value: unknown, path: Path, issues: Issues): value is NativeUnavailable {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["NativeUnavailable"])) report(issues, [...path, "_tag"], "must be \"NativeUnavailable\"");
    }
    if (Object.hasOwn(value, "code")) {
      const value2 = value["code"];
      if (!(typeof value2 === "string")) report(issues, [...path, "code"], "must be a string");
    }
    if (Object.hasOwn(value, "message")) {
      const value3 = value["message"];
      if (!(typeof value3 === "string")) report(issues, [...path, "message"], "must be a string");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["_tag","code","message"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const NativeUnavailable = standard(checkNativeUnavailable, { "$ref":"#/$defs/NativeUnavailable", $defs: { "NativeUnavailable": $def_NativeUnavailable } });

export type NotFound = { readonly "_tag": "NotFound"; readonly "available": ReadonlyArray<string>; readonly "kind": "document" | "fragment"; readonly "name": string };
function checkNotFound(value: unknown, path: Path, issues: Issues): value is NotFound {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "available")) report(issues, path, "must have the property \"available\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["NotFound"])) report(issues, [...path, "_tag"], "must be \"NotFound\"");
    }
    if (Object.hasOwn(value, "available")) {
      const value2 = value["available"];
      if (!Array.isArray(value2)) report(issues, [...path, "available"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          if (!(typeof item4 === "string")) report(issues, [...path, "available", index3], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "kind")) {
      const value5 = value["kind"];
      if (!(value5 === "document" || value5 === "fragment")) report(issues, [...path, "kind"], "must be one of \"document\", \"fragment\"");
    }
    if (Object.hasOwn(value, "name")) {
      const value6 = value["name"];
      if (!(typeof value6 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    for (const key7 of Object.keys(value)) {
      if (!(["_tag","available","kind","name"].includes(key7))) {
        report(issues, [...path, key7], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const NotFound = standard(checkNotFound, { "$ref":"#/$defs/NotFound", $defs: { "NotFound": $def_NotFound } });

export type SchemaError = { readonly "_tag": "SchemaError"; readonly "code": string; readonly "message": string };
function checkSchemaError(value: unknown, path: Path, issues: Issues): value is SchemaError {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["SchemaError"])) report(issues, [...path, "_tag"], "must be \"SchemaError\"");
    }
    if (Object.hasOwn(value, "code")) {
      const value2 = value["code"];
      if (!(typeof value2 === "string")) report(issues, [...path, "code"], "must be a string");
    }
    if (Object.hasOwn(value, "message")) {
      const value3 = value["message"];
      if (!(typeof value3 === "string")) report(issues, [...path, "message"], "must be a string");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["_tag","code","message"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const SchemaError = standard(checkSchemaError, { "$ref":"#/$defs/SchemaError", $defs: { "SchemaError": $def_SchemaError } });

export type DocumentExplainInput = { readonly "client"?: string; readonly "config"?: string; readonly "fragment"?: boolean; readonly "name": string };
function checkDocumentExplainInput(value: unknown, path: Path, issues: Issues): value is DocumentExplainInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
      if (typeof value1 === "string") {
        if (Array.from(value1).length < 1) report(issues, [...path, "client"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "config")) {
      const value2 = value["config"];
      if (!(typeof value2 === "string")) report(issues, [...path, "config"], "must be a string");
      if (typeof value2 === "string") {
        if (Array.from(value2).length < 1) report(issues, [...path, "config"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "fragment")) {
      const value3 = value["fragment"];
      if (!(typeof value3 === "boolean")) report(issues, [...path, "fragment"], "must be a boolean");
    }
    if (Object.hasOwn(value, "name")) {
      const value4 = value["name"];
      if (!(typeof value4 === "string")) report(issues, [...path, "name"], "must be a string");
      if (typeof value4 === "string") {
        if (Array.from(value4).length < 1) report(issues, [...path, "name"], "must have at least 1 characters");
      }
    }
    for (const key5 of Object.keys(value)) {
      if (!(["client","config","fragment","name"].includes(key5))) {
        report(issues, [...path, key5], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const DocumentExplainInput = standard(checkDocumentExplainInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"fragment":{"description":"Inspect a fragment instead of an operation.","type":"boolean"},"name":{"description":"Document or fragment name to inspect.","minLength":1,"type":"string"}},"required":["name"],"type":"object"});

export type DocumentExplainOutput = { readonly "client"?: string; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "document": DocumentExplanation };
function checkDocumentExplainOutput(value: unknown, path: Path, issues: Issues): value is DocumentExplainOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "document")) report(issues, path, "must have the property \"document\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
    }
    if (Object.hasOwn(value, "diagnostics")) {
      const value2 = value["diagnostics"];
      if (!Array.isArray(value2)) report(issues, [...path, "diagnostics"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          checkDiagnostic(item4, [...path, "diagnostics", index3], issues);
        }
      }
    }
    if (Object.hasOwn(value, "document")) {
      const value5 = value["document"];
      checkDocumentExplanation(value5, [...path, "document"], issues);
    }
    for (const key6 of Object.keys(value)) {
      if (!(["client","diagnostics","document"].includes(key6))) {
        report(issues, [...path, key6], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const DocumentExplainOutput = standard(checkDocumentExplainOutput, { "additionalProperties":false,"properties":{"client":{"type":"string"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"document":{"$ref":"#/$defs/DocumentExplanation"}},"required":["document","diagnostics"],"type":"object", $defs: { "ArtifactKind": $def_ArtifactKind, "Diagnostic": $def_Diagnostic, "DocumentExplanation": $def_DocumentExplanation, "ExplainKey": $def_ExplainKey, "ExplainList": $def_ExplainList, "ExplainSelection": $def_ExplainSelection, "ExplainVariable": $def_ExplainVariable } });

export type FailureCompileFailed = CompileFailed;
function checkFailureCompileFailed(value: unknown, path: Path, issues: Issues): value is FailureCompileFailed {
  const count = issues.length;
  checkCompileFailed(value, path, issues);
  return issues.length === count;
}
export const FailureCompileFailed = standard(checkFailureCompileFailed, { "$ref":"#/$defs/CompileFailed", $defs: { "CompileFailed": $def_CompileFailed, "Diagnostic": $def_Diagnostic } });

export type FailureConfigError = ConfigError;
function checkFailureConfigError(value: unknown, path: Path, issues: Issues): value is FailureConfigError {
  const count = issues.length;
  checkConfigError(value, path, issues);
  return issues.length === count;
}
export const FailureConfigError = standard(checkFailureConfigError, { "$ref":"#/$defs/ConfigError", $defs: { "ConfigError": $def_ConfigError } });

export type FailureNotFound = NotFound;
function checkFailureNotFound(value: unknown, path: Path, issues: Issues): value is FailureNotFound {
  const count = issues.length;
  checkNotFound(value, path, issues);
  return issues.length === count;
}
export const FailureNotFound = standard(checkFailureNotFound, { "$ref":"#/$defs/NotFound", $defs: { "NotFound": $def_NotFound } });

export type FailureSchemaError = SchemaError;
function checkFailureSchemaError(value: unknown, path: Path, issues: Issues): value is FailureSchemaError {
  const count = issues.length;
  checkSchemaError(value, path, issues);
  return issues.length === count;
}
export const FailureSchemaError = standard(checkFailureSchemaError, { "$ref":"#/$defs/SchemaError", $defs: { "SchemaError": $def_SchemaError } });

export type FragmentRefsInput = { readonly "client"?: string; readonly "config"?: string; readonly "fragment": string };
function checkFragmentRefsInput(value: unknown, path: Path, issues: Issues): value is FragmentRefsInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "fragment")) report(issues, path, "must have the property \"fragment\"");
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
      if (typeof value1 === "string") {
        if (Array.from(value1).length < 1) report(issues, [...path, "client"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "config")) {
      const value2 = value["config"];
      if (!(typeof value2 === "string")) report(issues, [...path, "config"], "must be a string");
      if (typeof value2 === "string") {
        if (Array.from(value2).length < 1) report(issues, [...path, "config"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "fragment")) {
      const value3 = value["fragment"];
      if (!(typeof value3 === "string")) report(issues, [...path, "fragment"], "must be a string");
      if (typeof value3 === "string") {
        if (Array.from(value3).length < 1) report(issues, [...path, "fragment"], "must have at least 1 characters");
      }
    }
    for (const key4 of Object.keys(value)) {
      if (!(["client","config","fragment"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const FragmentRefsInput = standard(checkFragmentRefsInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"fragment":{"description":"Fragment name to find spreaders of.","minLength":1,"type":"string"}},"required":["fragment"],"type":"object"});

export type FragmentRefsOutput = { readonly "client"?: string; readonly "definition": FragmentDefinitionSite; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "fragment": string; readonly "references": ReadonlyArray<FragmentSpreadSite> };
function checkFragmentRefsOutput(value: unknown, path: Path, issues: Issues): value is FragmentRefsOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "fragment")) report(issues, path, "must have the property \"fragment\"");
    if (!Object.hasOwn(value, "definition")) report(issues, path, "must have the property \"definition\"");
    if (!Object.hasOwn(value, "references")) report(issues, path, "must have the property \"references\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
    }
    if (Object.hasOwn(value, "definition")) {
      const value2 = value["definition"];
      checkFragmentDefinitionSite(value2, [...path, "definition"], issues);
    }
    if (Object.hasOwn(value, "diagnostics")) {
      const value3 = value["diagnostics"];
      if (!Array.isArray(value3)) report(issues, [...path, "diagnostics"], "must be an array");
      if (Array.isArray(value3)) {
        for (const [index4, item5] of value3.entries()) {
          checkDiagnostic(item5, [...path, "diagnostics", index4], issues);
        }
      }
    }
    if (Object.hasOwn(value, "fragment")) {
      const value6 = value["fragment"];
      if (!(typeof value6 === "string")) report(issues, [...path, "fragment"], "must be a string");
    }
    if (Object.hasOwn(value, "references")) {
      const value7 = value["references"];
      if (!Array.isArray(value7)) report(issues, [...path, "references"], "must be an array");
      if (Array.isArray(value7)) {
        for (const [index8, item9] of value7.entries()) {
          checkFragmentSpreadSite(item9, [...path, "references", index8], issues);
        }
      }
    }
    for (const key10 of Object.keys(value)) {
      if (!(["client","definition","diagnostics","fragment","references"].includes(key10))) {
        report(issues, [...path, key10], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const FragmentRefsOutput = standard(checkFragmentRefsOutput, { "additionalProperties":false,"properties":{"client":{"type":"string"},"definition":{"$ref":"#/$defs/FragmentDefinitionSite"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"fragment":{"type":"string"},"references":{"items":{"$ref":"#/$defs/FragmentSpreadSite"},"type":"array"}},"required":["fragment","definition","references","diagnostics"],"type":"object", $defs: { "ArtifactKind": $def_ArtifactKind, "Diagnostic": $def_Diagnostic, "FragmentDefinitionSite": $def_FragmentDefinitionSite, "FragmentSpreadSite": $def_FragmentSpreadSite } });

export type LspServeInput = { readonly "client"?: string; readonly "config"?: string; readonly "stdio"?: boolean };
function checkLspServeInput(value: unknown, path: Path, issues: Issues): value is LspServeInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
      if (typeof value1 === "string") {
        if (Array.from(value1).length < 1) report(issues, [...path, "client"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "config")) {
      const value2 = value["config"];
      if (!(typeof value2 === "string")) report(issues, [...path, "config"], "must be a string");
      if (typeof value2 === "string") {
        if (Array.from(value2).length < 1) report(issues, [...path, "config"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "stdio")) {
      const value3 = value["stdio"];
      if (!(typeof value3 === "boolean")) report(issues, [...path, "stdio"], "must be a boolean");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["client","config","stdio"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const LspServeInput = standard(checkLspServeInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"stdio":{"description":"Communicate with the editor over stdin/stdout (default).","type":"boolean"}},"type":"object"});

export type FailureNativeUnavailable = NativeUnavailable;
function checkFailureNativeUnavailable(value: unknown, path: Path, issues: Issues): value is FailureNativeUnavailable {
  const count = issues.length;
  checkNativeUnavailable(value, path, issues);
  return issues.length === count;
}
export const FailureNativeUnavailable = standard(checkFailureNativeUnavailable, { "$ref":"#/$defs/NativeUnavailable", $defs: { "NativeUnavailable": $def_NativeUnavailable } });

export type ProjectCheckInput = { readonly "client"?: string; readonly "config"?: string; readonly "persisted"?: boolean };
function checkProjectCheckInput(value: unknown, path: Path, issues: Issues): value is ProjectCheckInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
      if (typeof value1 === "string") {
        if (Array.from(value1).length < 1) report(issues, [...path, "client"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "config")) {
      const value2 = value["config"];
      if (!(typeof value2 === "string")) report(issues, [...path, "config"], "must be a string");
      if (typeof value2 === "string") {
        if (Array.from(value2).length < 1) report(issues, [...path, "config"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "persisted")) {
      const value3 = value["persisted"];
      if (!(typeof value3 === "boolean")) report(issues, [...path, "persisted"], "must be a boolean");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["client","config","persisted"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectCheckInput = standard(checkProjectCheckInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"persisted":{"description":"Fail when a committed persisted-query manifest is missing or stale.","type":"boolean"}},"type":"object"});

export type ProjectCheckOutput = { readonly "client"?: string; readonly "clients"?: ReadonlyArray<string>; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "documents": number; readonly "ok": boolean };
function checkProjectCheckOutput(value: unknown, path: Path, issues: Issues): value is ProjectCheckOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "ok")) report(issues, path, "must have the property \"ok\"");
    if (!Object.hasOwn(value, "documents")) report(issues, path, "must have the property \"documents\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
    }
    if (Object.hasOwn(value, "clients")) {
      const value2 = value["clients"];
      if (!Array.isArray(value2)) report(issues, [...path, "clients"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          if (!(typeof item4 === "string")) report(issues, [...path, "clients", index3], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "diagnostics")) {
      const value5 = value["diagnostics"];
      if (!Array.isArray(value5)) report(issues, [...path, "diagnostics"], "must be an array");
      if (Array.isArray(value5)) {
        for (const [index6, item7] of value5.entries()) {
          checkDiagnostic(item7, [...path, "diagnostics", index6], issues);
        }
      }
    }
    if (Object.hasOwn(value, "documents")) {
      const value8 = value["documents"];
      if (!Number.isInteger(value8)) report(issues, [...path, "documents"], "must be an integer");
      if (typeof value8 === "number") {
        if (value8 < 0) report(issues, [...path, "documents"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "ok")) {
      const value9 = value["ok"];
      if (!(typeof value9 === "boolean")) report(issues, [...path, "ok"], "must be a boolean");
    }
    for (const key10 of Object.keys(value)) {
      if (!(["client","clients","diagnostics","documents","ok"].includes(key10))) {
        report(issues, [...path, key10], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectCheckOutput = standard(checkProjectCheckOutput, { "additionalProperties":false,"properties":{"client":{"type":"string"},"clients":{"items":{"type":"string"},"type":"array"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"documents":{"minimum":0,"type":"integer"},"ok":{"type":"boolean"}},"required":["ok","documents","diagnostics"],"type":"object", $defs: { "Diagnostic": $def_Diagnostic } });

export type ProjectGenerateInput = { readonly "client"?: string; readonly "config"?: string; readonly "declarations"?: boolean; readonly "force"?: boolean; readonly "persisted"?: boolean };
function checkProjectGenerateInput(value: unknown, path: Path, issues: Issues): value is ProjectGenerateInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
      if (typeof value1 === "string") {
        if (Array.from(value1).length < 1) report(issues, [...path, "client"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "config")) {
      const value2 = value["config"];
      if (!(typeof value2 === "string")) report(issues, [...path, "config"], "must be a string");
      if (typeof value2 === "string") {
        if (Array.from(value2).length < 1) report(issues, [...path, "config"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "declarations")) {
      const value3 = value["declarations"];
      if (!(typeof value3 === "boolean")) report(issues, [...path, "declarations"], "must be a boolean");
    }
    if (Object.hasOwn(value, "force")) {
      const value4 = value["force"];
      if (!(typeof value4 === "boolean")) report(issues, [...path, "force"], "must be a boolean");
    }
    if (Object.hasOwn(value, "persisted")) {
      const value5 = value["persisted"];
      if (!(typeof value5 === "boolean")) report(issues, [...path, "persisted"], "must be a boolean");
    }
    for (const key6 of Object.keys(value)) {
      if (!(["client","config","declarations","force","persisted"].includes(key6))) {
        report(issues, [...path, key6], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectGenerateInput = standard(checkProjectGenerateInput, {"additionalProperties":false,"properties":{"client":{"description":"Report one client of a multi-client project while still writing the full tree.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"declarations":{"description":"Emit *.d.gql.ts / *.d.graphql.ts sidecars and .flamme/project.d.ts.","type":"boolean"},"force":{"description":"Clear the generated directory and rewrite every file.","type":"boolean"},"persisted":{"description":"Also write and register persisted.json.","type":"boolean"}},"type":"object"});

export type ProjectGenerateOutput = { readonly "declarations"?: boolean; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "written": ReadonlyArray<string> };
function checkProjectGenerateOutput(value: unknown, path: Path, issues: Issues): value is ProjectGenerateOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "written")) report(issues, path, "must have the property \"written\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "declarations")) {
      const value1 = value["declarations"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "declarations"], "must be a boolean");
    }
    if (Object.hasOwn(value, "diagnostics")) {
      const value2 = value["diagnostics"];
      if (!Array.isArray(value2)) report(issues, [...path, "diagnostics"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          checkDiagnostic(item4, [...path, "diagnostics", index3], issues);
        }
      }
    }
    if (Object.hasOwn(value, "written")) {
      const value5 = value["written"];
      if (!Array.isArray(value5)) report(issues, [...path, "written"], "must be an array");
      if (Array.isArray(value5)) {
        for (const [index6, item7] of value5.entries()) {
          if (!(typeof item7 === "string")) report(issues, [...path, "written", index6], "must be a string");
        }
      }
    }
    for (const key8 of Object.keys(value)) {
      if (!(["declarations","diagnostics","written"].includes(key8))) {
        report(issues, [...path, key8], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectGenerateOutput = standard(checkProjectGenerateOutput, { "additionalProperties":false,"properties":{"declarations":{"type":"boolean"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"written":{"items":{"type":"string"},"type":"array"}},"required":["written","diagnostics"],"type":"object", $defs: { "Diagnostic": $def_Diagnostic } });

export type ProjectInitInput = { readonly "dryRun"?: boolean };
function checkProjectInitInput(value: unknown, path: Path, issues: Issues): value is ProjectInitInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (Object.hasOwn(value, "dryRun")) {
      const value1 = value["dryRun"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "dryRun"], "must be a boolean");
    }
    for (const key2 of Object.keys(value)) {
      if (!(["dryRun"].includes(key2))) {
        report(issues, [...path, key2], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectInitInput = standard(checkProjectInitInput, {"additionalProperties":false,"properties":{"dryRun":{"description":"Return the planned diff and write nothing.","type":"boolean"}},"type":"object"});

export type ProjectInitOutput = { readonly "changes": ReadonlyArray<InitChange>; readonly "dryRun": boolean };
function checkProjectInitOutput(value: unknown, path: Path, issues: Issues): value is ProjectInitOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "dryRun")) report(issues, path, "must have the property \"dryRun\"");
    if (!Object.hasOwn(value, "changes")) report(issues, path, "must have the property \"changes\"");
    if (Object.hasOwn(value, "changes")) {
      const value1 = value["changes"];
      if (!Array.isArray(value1)) report(issues, [...path, "changes"], "must be an array");
      if (Array.isArray(value1)) {
        for (const [index2, item3] of value1.entries()) {
          checkInitChange(item3, [...path, "changes", index2], issues);
        }
      }
    }
    if (Object.hasOwn(value, "dryRun")) {
      const value4 = value["dryRun"];
      if (!(typeof value4 === "boolean")) report(issues, [...path, "dryRun"], "must be a boolean");
    }
    for (const key5 of Object.keys(value)) {
      if (!(["changes","dryRun"].includes(key5))) {
        report(issues, [...path, key5], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectInitOutput = standard(checkProjectInitOutput, { "additionalProperties":false,"properties":{"changes":{"items":{"$ref":"#/$defs/InitChange"},"type":"array"},"dryRun":{"type":"boolean"}},"required":["dryRun","changes"],"type":"object", $defs: { "InitChange": $def_InitChange } });

export const documentExplain = {
  id: "document.explain",
  "description": "Inspect a compiled GraphQL operation or fragment, including its hash, keys, types, and wire document.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: DocumentExplainInput,
  output: DocumentExplainOutput,
  failures: { "CompileFailed": FailureCompileFailed, "ConfigError": FailureConfigError, "NotFound": FailureNotFound, "SchemaError": FailureSchemaError },
} as const;

export const fragmentRefs = {
  id: "fragment.refs",
  "description": "Find the definition and every spread site of a GraphQL fragment.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: FragmentRefsInput,
  output: FragmentRefsOutput,
  failures: { "CompileFailed": FailureCompileFailed, "ConfigError": FailureConfigError, "NotFound": FailureNotFound, "SchemaError": FailureSchemaError },
} as const;

export const lspServe = {
  id: "lsp.serve",
  "description": "Run the Flamme GraphQL Language Server over stdio.",
  "audience": ["cli"],
  input: LspServeInput,
  failures: { "CompileFailed": FailureCompileFailed, "ConfigError": FailureConfigError, "NativeUnavailable": FailureNativeUnavailable, "SchemaError": FailureSchemaError },
} as const;

export const mcpServe = {
  id: "mcp.serve",
  "description": "Serve Flamme capabilities to an agent over MCP through standard input and output.",
  "audience": ["cli"],
} as const;

export const projectCheck = {
  id: "project.check",
  "description": "Validate GraphQL documents and schema without writing generated files.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: ProjectCheckInput,
  output: ProjectCheckOutput,
  failures: { "ConfigError": FailureConfigError, "SchemaError": FailureSchemaError },
} as const;

export const projectGenerate = {
  id: "project.generate",
  "description": "Compile GraphQL documents and write generated artifacts or declarations.",
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: ProjectGenerateInput,
  output: ProjectGenerateOutput,
  failures: { "CompileFailed": FailureCompileFailed, "ConfigError": FailureConfigError, "SchemaError": FailureSchemaError },
} as const;

export const projectInit = {
  id: "project.init",
  "description": "Create flamme.config.ts, extend tsconfig.json, and ignore .flamme/ in .gitignore.",
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: ProjectInitInput,
  output: ProjectInitOutput,
  failures: { "ConfigError": FailureConfigError },
} as const;

export const declarations = {
  capabilities: [documentExplain, fragmentRefs, lspServe, mcpServe, projectCheck, projectGenerate, projectInit],
} as const;

export const application = {
  "title": "Flamme",
  "description": "GraphQL compiler, diagnostics, and inspection tools for Vue.",
  "targets": {
    "cli": {
      "surfaces": [
        "cli"
      ],
      "description": "The flamme command line.",
      "options": {
        "cli": {
          "aliases": {
            "check": {
              "capability": "project.check"
            },
            "explain": {
              "arguments": [
                "name"
              ],
              "capability": "document.explain"
            },
            "generate": {
              "capability": "project.generate"
            },
            "init": {
              "capability": "project.init"
            },
            "lsp": {
              "capability": "lsp.serve"
            },
            "mcp": {
              "capability": "mcp.serve"
            },
            "refs": {
              "arguments": [
                "fragment"
              ],
              "capability": "fragment.refs"
            }
          },
          "flagCase": "kebab"
        }
      }
    },
    "mcp": {
      "surfaces": [
        "mcp"
      ],
      "description": "The MCP server served by flamme mcp for coding agents."
    }
  }
} as const;
