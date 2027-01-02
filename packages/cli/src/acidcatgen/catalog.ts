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

const $def_AffectedDeployedOperation = {
  "additionalProperties": false,
  "properties": {
    "deployedOnly": {
      "type": "boolean"
    },
    "errors": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "id": {
      "type": "string"
    },
    "manifest": {
      "type": "string"
    },
    "operation": {
      "type": "string"
    }
  },
  "required": [
    "manifest",
    "operation",
    "deployedOnly",
    "errors"
  ],
  "type": "object"
} as const;

const $def_AffectedSourceSite = {
  "additionalProperties": false,
  "properties": {
    "column": {
      "minimum": 1,
      "type": "integer"
    },
    "document": {
      "type": "string"
    },
    "errors": {
      "items": {
        "type": "string"
      },
      "type": "array"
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
    },
    "operations": {
      "items": {
        "type": "string"
      },
      "type": "array"
    }
  },
  "required": [
    "document",
    "kind",
    "file",
    "line",
    "column",
    "operations",
    "errors"
  ],
  "type": "object"
} as const;

const $def_AppliedFix = {
  "additionalProperties": false,
  "properties": {
    "code": {
      "type": "string"
    },
    "edits": {
      "items": {
        "$ref": "#/$defs/FixEdit"
      },
      "type": "array"
    },
    "file": {
      "type": "string"
    },
    "title": {
      "type": "string"
    }
  },
  "required": [
    "code",
    "title",
    "file",
    "edits"
  ],
  "type": "object"
} as const;

const $def_ArtifactKind = {
  "enum": [
    "query",
    "mutation",
    "subscription",
    "fragment"
  ]
} as const;

const $def_CapabilityAttribution = {
  "additionalProperties": false,
  "properties": {
    "document": {
      "type": "string"
    },
    "file": {
      "type": "string"
    },
    "reason": {
      "type": "string"
    },
    "source": {
      "enum": [
        "compiler",
        "config",
        "source",
        "dependency"
      ]
    }
  },
  "required": [
    "source",
    "file",
    "reason"
  ],
  "type": "object"
} as const;

const $def_CapabilityInspectionEntry = {
  "additionalProperties": false,
  "properties": {
    "capability": {
      "type": "string"
    },
    "cause": {
      "$ref": "#/$defs/CapabilityAttribution"
    },
    "define": {
      "type": "string"
    },
    "enabled": {
      "type": "boolean"
    }
  },
  "required": [
    "capability",
    "define",
    "enabled"
  ],
  "type": "object"
} as const;

const $def_CardinalityBound = {
  "additionalProperties": false,
  "properties": {
    "argument": {
      "type": "string"
    },
    "kind": {
      "enum": [
        "literal",
        "default",
        "variable",
        "unbounded"
      ]
    },
    "value": {
      "minimum": 0,
      "type": "integer"
    },
    "variable": {
      "type": "string"
    }
  },
  "required": [
    "kind"
  ],
  "type": "object"
} as const;

const $def_CardinalityEntry = {
  "additionalProperties": false,
  "properties": {
    "connection": {
      "type": "boolean"
    },
    "depth": {
      "minimum": 1,
      "type": "integer"
    },
    "effectiveBound": {
      "$ref": "#/$defs/CardinalityBound"
    },
    "fieldType": {
      "type": "string"
    },
    "ownBound": {
      "$ref": "#/$defs/CardinalityBound"
    },
    "path": {
      "items": {
        "type": "string"
      },
      "type": "array"
    }
  },
  "required": [
    "path",
    "fieldType",
    "connection",
    "depth",
    "ownBound",
    "effectiveBound"
  ],
  "type": "object"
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

const $def_CustomScalarFixture = {
  "additionalProperties": false,
  "properties": {
    "example": {},
    "name": {
      "type": "string"
    },
    "tsType": {
      "type": "string"
    }
  },
  "required": [
    "name",
    "example"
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

const $def_DiffOperationEntry = {
  "additionalProperties": false,
  "properties": {
    "afterCardinality": {
      "$ref": "#/$defs/DocumentCardinality"
    },
    "beforeCardinality": {
      "$ref": "#/$defs/DocumentCardinality"
    },
    "kind": {
      "$ref": "#/$defs/ArtifactKind"
    },
    "name": {
      "type": "string"
    },
    "regression": {
      "type": "string"
    },
    "status": {
      "enum": [
        "added",
        "removed",
        "changed"
      ]
    }
  },
  "required": [
    "name",
    "kind",
    "status"
  ],
  "type": "object"
} as const;

const $def_DocumentCardinality = {
  "additionalProperties": false,
  "properties": {
    "defaultCount": {
      "minimum": 0,
      "type": "integer"
    },
    "lists": {
      "items": {
        "$ref": "#/$defs/CardinalityEntry"
      },
      "type": "array"
    },
    "literalCount": {
      "minimum": 0,
      "type": "integer"
    },
    "maxDepth": {
      "minimum": 0,
      "type": "integer"
    },
    "unboundedCount": {
      "minimum": 0,
      "type": "integer"
    },
    "variableCount": {
      "minimum": 0,
      "type": "integer"
    },
    "worstBound": {
      "$ref": "#/$defs/CardinalityBound"
    }
  },
  "required": [
    "lists",
    "maxDepth",
    "literalCount",
    "defaultCount",
    "variableCount",
    "unboundedCount"
  ],
  "type": "object"
} as const;

const $def_DocumentExplanation = {
  "properties": {
    "cardinality": {
      "$ref": "#/$defs/DocumentCardinality"
    },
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
      "$ref": "#/$defs/RefetchSpec"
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
    "cardinality",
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
      "additionalProperties": {
        "$ref": "#/$defs/GraphQLValue"
      },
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
      "$ref": "#/$defs/ListSpec"
    },
    "loading": {
      "$ref": "#/$defs/LoadingSpec"
    },
    "modifiers": {
      "type": "string"
    },
    "nullable": {
      "type": "boolean"
    },
    "pagination": {
      "$ref": "#/$defs/PaginationSpec"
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

const $def_FixConflictError = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "FixConflictError"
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

const $def_FixEdit = {
  "additionalProperties": false,
  "properties": {
    "endColumn": {
      "minimum": 0,
      "type": "integer"
    },
    "endLine": {
      "minimum": 0,
      "type": "integer"
    },
    "file": {
      "type": "string"
    },
    "newText": {
      "type": "string"
    },
    "startColumn": {
      "minimum": 0,
      "type": "integer"
    },
    "startLine": {
      "minimum": 0,
      "type": "integer"
    }
  },
  "required": [
    "file",
    "startLine",
    "startColumn",
    "endLine",
    "endColumn",
    "newText"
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

const $def_GitError = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "GitError"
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

const $def_GraphQLValue = {
  "oneOf": [
    {
      "properties": {
        "kind": {
          "const": "Variable"
        },
        "name": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "name"
      ],
      "type": "object"
    },
    {
      "properties": {
        "kind": {
          "enum": [
            "IntValue",
            "FloatValue",
            "StringValue",
            "EnumValue"
          ]
        },
        "value": {
          "type": "string"
        }
      },
      "required": [
        "kind",
        "value"
      ],
      "type": "object"
    },
    {
      "properties": {
        "kind": {
          "const": "BooleanValue"
        },
        "value": {
          "type": "boolean"
        }
      },
      "required": [
        "kind",
        "value"
      ],
      "type": "object"
    },
    {
      "properties": {
        "kind": {
          "const": "NullValue"
        }
      },
      "required": [
        "kind"
      ],
      "type": "object"
    },
    {
      "properties": {
        "kind": {
          "const": "ListValue"
        },
        "values": {
          "items": {
            "$ref": "#/$defs/GraphQLValue"
          },
          "type": "array"
        }
      },
      "required": [
        "kind",
        "values"
      ],
      "type": "object"
    },
    {
      "properties": {
        "fields": {
          "additionalProperties": {
            "$ref": "#/$defs/GraphQLValue"
          },
          "type": "object"
        },
        "kind": {
          "const": "ObjectValue"
        }
      },
      "required": [
        "kind",
        "fields"
      ],
      "type": "object"
    }
  ]
} as const;

const $def_ImpactChange = {
  "additionalProperties": false,
  "properties": {
    "affectedDeployed": {
      "items": {
        "$ref": "#/$defs/AffectedDeployedOperation"
      },
      "type": "array"
    },
    "affectedSource": {
      "items": {
        "$ref": "#/$defs/AffectedSourceSite"
      },
      "type": "array"
    },
    "coordinate": {
      "type": "string"
    },
    "kind": {
      "type": "string"
    },
    "message": {
      "type": "string"
    },
    "severity": {
      "enum": [
        "breaking",
        "risk",
        "deprecated",
        "safe"
      ]
    }
  },
  "required": [
    "severity",
    "kind",
    "coordinate",
    "message",
    "affectedSource",
    "affectedDeployed"
  ],
  "type": "object"
} as const;

const $def_ImpactSummary = {
  "additionalProperties": false,
  "properties": {
    "breaking": {
      "minimum": 0,
      "type": "integer"
    },
    "deployedOnlyOperations": {
      "minimum": 0,
      "type": "integer"
    },
    "deployedOperations": {
      "minimum": 0,
      "type": "integer"
    },
    "deprecated": {
      "minimum": 0,
      "type": "integer"
    },
    "risk": {
      "minimum": 0,
      "type": "integer"
    },
    "safe": {
      "minimum": 0,
      "type": "integer"
    },
    "sourceDocuments": {
      "minimum": 0,
      "type": "integer"
    }
  },
  "required": [
    "breaking",
    "risk",
    "deprecated",
    "safe",
    "sourceDocuments",
    "deployedOperations",
    "deployedOnlyOperations"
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

const $def_ListSpec = {
  "properties": {
    "connection": {
      "type": "boolean"
    },
    "includeListID": {
      "type": "boolean"
    },
    "insert": {
      "enum": [
        "boundary",
        "visible"
      ]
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
    "connection",
    "type"
  ],
  "type": "object"
} as const;

const $def_LoadingSpec = {
  "properties": {
    "kind": {
      "enum": [
        "value",
        "continue"
      ]
    },
    "list": {
      "properties": {
        "count": {
          "type": "integer"
        },
        "depth": {
          "minimum": 0,
          "type": "integer"
        }
      },
      "required": [
        "depth",
        "count"
      ],
      "type": "object"
    }
  },
  "required": [
    "kind"
  ],
  "type": "object"
} as const;

const $def_ManifestError = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "ManifestError"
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
        "fragment",
        "type"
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

const $def_OperationsDiffSummary = {
  "additionalProperties": false,
  "properties": {
    "added": {
      "minimum": 0,
      "type": "integer"
    },
    "changed": {
      "minimum": 0,
      "type": "integer"
    },
    "regressions": {
      "minimum": 0,
      "type": "integer"
    },
    "removed": {
      "minimum": 0,
      "type": "integer"
    },
    "renamed": {
      "minimum": 0,
      "type": "integer"
    },
    "unbounded": {
      "minimum": 0,
      "type": "integer"
    },
    "unchanged": {
      "minimum": 0,
      "type": "integer"
    }
  },
  "required": [
    "added",
    "removed",
    "changed",
    "unchanged",
    "renamed",
    "regressions",
    "unbounded"
  ],
  "type": "object"
} as const;

const $def_PaginationSpec = {
  "properties": {
    "cursorType": {
      "type": "string"
    },
    "direction": {
      "enum": [
        "forward",
        "backward",
        "both"
      ]
    },
    "embedded": {
      "type": "boolean"
    },
    "method": {
      "enum": [
        "cursor",
        "offset"
      ]
    },
    "mode": {
      "enum": [
        "SinglePage",
        "Infinite"
      ]
    },
    "pageSize": {
      "type": "integer"
    },
    "paginated": {
      "type": "boolean"
    },
    "path": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "supportsBackward": {
      "type": "boolean"
    },
    "supportsForward": {
      "type": "boolean"
    },
    "targetType": {
      "type": "string"
    }
  },
  "required": [
    "path",
    "method",
    "mode",
    "pageSize",
    "embedded",
    "targetType",
    "paginated",
    "direction",
    "supportsForward",
    "supportsBackward"
  ],
  "type": "object"
} as const;

const $def_RefetchSpec = {
  "properties": {
    "direction": {
      "enum": [
        "forward",
        "backward",
        "both"
      ]
    },
    "embedded": {
      "type": "boolean"
    },
    "method": {
      "enum": [
        "cursor",
        "offset"
      ]
    },
    "mode": {
      "enum": [
        "SinglePage",
        "Infinite"
      ]
    },
    "pageSize": {
      "type": "integer"
    },
    "paginated": {
      "type": "boolean"
    },
    "path": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "targetType": {
      "type": "string"
    }
  },
  "required": [
    "path",
    "method",
    "mode",
    "pageSize",
    "embedded",
    "targetType",
    "paginated",
    "direction"
  ],
  "type": "object"
} as const;

const $def_RootFieldOverlap = {
  "additionalProperties": false,
  "properties": {
    "canonicalArgs": {
      "type": "string"
    },
    "client": {
      "type": "string"
    },
    "equality": {
      "enum": [
        "exact",
        "conditional"
      ]
    },
    "field": {
      "type": "string"
    },
    "operations": {
      "items": {
        "$ref": "#/$defs/RootFieldSelectionSite"
      },
      "type": "array"
    }
  },
  "required": [
    "field",
    "equality",
    "canonicalArgs",
    "operations"
  ],
  "type": "object"
} as const;

const $def_RootFieldSelectionSite = {
  "additionalProperties": false,
  "properties": {
    "alias": {
      "type": "string"
    },
    "args": {
      "type": "string"
    },
    "column": {
      "minimum": 1,
      "type": "integer"
    },
    "file": {
      "type": "string"
    },
    "hasVariables": {
      "type": "boolean"
    },
    "line": {
      "minimum": 1,
      "type": "integer"
    },
    "operation": {
      "type": "string"
    }
  },
  "required": [
    "operation",
    "file",
    "line",
    "column",
    "args",
    "hasVariables"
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

const $def_SkippedFragment = {
  "additionalProperties": false,
  "properties": {
    "file": {
      "type": "string"
    },
    "fragment": {
      "type": "string"
    },
    "owner": {
      "type": "string"
    },
    "reason": {
      "type": "string"
    }
  },
  "required": [
    "fragment",
    "file",
    "owner",
    "reason"
  ],
  "type": "object"
} as const;

const $def_TsDiagnostic = {
  "additionalProperties": false,
  "properties": {
    "category": {
      "enum": [
        "error",
        "warning",
        "suggestion",
        "message"
      ]
    },
    "code": {
      "type": "integer"
    },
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
    "message": {
      "type": "string"
    },
    "project": {
      "type": "string"
    },
    "source": {
      "type": "string"
    }
  },
  "required": [
    "code",
    "category",
    "source",
    "message"
  ],
  "type": "object"
} as const;

const $def_TypeScriptUnavailable = {
  "additionalProperties": false,
  "properties": {
    "_tag": {
      "const": "TypeScriptUnavailable"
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

const $def_UnreadFieldsSummary = {
  "additionalProperties": false,
  "properties": {
    "enabled": {
      "type": "boolean"
    },
    "fragmentsAnalyzed": {
      "minimum": 0,
      "type": "integer"
    },
    "fragmentsSkipped": {
      "minimum": 0,
      "type": "integer"
    },
    "skipReason": {
      "type": "string"
    },
    "skipped": {
      "type": "boolean"
    },
    "skippedFragments": {
      "items": {
        "$ref": "#/$defs/SkippedFragment"
      },
      "type": "array"
    },
    "suppressed": {
      "minimum": 0,
      "type": "integer"
    },
    "warnings": {
      "minimum": 0,
      "type": "integer"
    }
  },
  "required": [
    "enabled",
    "skipped",
    "fragmentsAnalyzed",
    "fragmentsSkipped",
    "warnings",
    "suppressed"
  ],
  "type": "object"
} as const;

const $def_UsageEntry = {
  "additionalProperties": false,
  "properties": {
    "aliases": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "client": {
      "type": "string"
    },
    "coordinate": {
      "type": "string"
    },
    "deprecated": {
      "type": "boolean"
    },
    "deprecationReason": {
      "type": "string"
    },
    "memberKind": {
      "enum": [
        "field",
        "inputField",
        "enumValue",
        "unionMember"
      ]
    },
    "name": {
      "type": "string"
    },
    "operations": {
      "items": {
        "type": "string"
      },
      "type": "array"
    },
    "parentKind": {
      "enum": [
        "object",
        "interface",
        "union",
        "enum",
        "input"
      ]
    },
    "parentType": {
      "type": "string"
    },
    "sites": {
      "items": {
        "$ref": "#/$defs/UsageSite"
      },
      "type": "array"
    },
    "type": {
      "type": "string"
    },
    "used": {
      "type": "boolean"
    }
  },
  "required": [
    "coordinate",
    "parentType",
    "parentKind",
    "name",
    "memberKind",
    "type",
    "deprecated",
    "used",
    "aliases",
    "operations",
    "sites"
  ],
  "type": "object"
} as const;

const $def_UsageSite = {
  "additionalProperties": false,
  "properties": {
    "alias": {
      "type": "string"
    },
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
    },
    "operations": {
      "items": {
        "type": "string"
      },
      "type": "array"
    }
  },
  "required": [
    "document",
    "kind",
    "file",
    "line",
    "column",
    "operations"
  ],
  "type": "object"
} as const;

export const $defs = {
  "AffectedDeployedOperation": $def_AffectedDeployedOperation,
  "AffectedSourceSite": $def_AffectedSourceSite,
  "AppliedFix": $def_AppliedFix,
  "ArtifactKind": $def_ArtifactKind,
  "CapabilityAttribution": $def_CapabilityAttribution,
  "CapabilityInspectionEntry": $def_CapabilityInspectionEntry,
  "CardinalityBound": $def_CardinalityBound,
  "CardinalityEntry": $def_CardinalityEntry,
  "CompileFailed": $def_CompileFailed,
  "ConfigError": $def_ConfigError,
  "CustomScalarFixture": $def_CustomScalarFixture,
  "Diagnostic": $def_Diagnostic,
  "DiffOperationEntry": $def_DiffOperationEntry,
  "DocumentCardinality": $def_DocumentCardinality,
  "DocumentExplanation": $def_DocumentExplanation,
  "ExplainKey": $def_ExplainKey,
  "ExplainList": $def_ExplainList,
  "ExplainSelection": $def_ExplainSelection,
  "ExplainVariable": $def_ExplainVariable,
  "FixConflictError": $def_FixConflictError,
  "FixEdit": $def_FixEdit,
  "FragmentDefinitionSite": $def_FragmentDefinitionSite,
  "FragmentSpreadSite": $def_FragmentSpreadSite,
  "GitError": $def_GitError,
  "GraphQLValue": $def_GraphQLValue,
  "ImpactChange": $def_ImpactChange,
  "ImpactSummary": $def_ImpactSummary,
  "InitChange": $def_InitChange,
  "ListSpec": $def_ListSpec,
  "LoadingSpec": $def_LoadingSpec,
  "ManifestError": $def_ManifestError,
  "NativeUnavailable": $def_NativeUnavailable,
  "NotFound": $def_NotFound,
  "OperationsDiffSummary": $def_OperationsDiffSummary,
  "PaginationSpec": $def_PaginationSpec,
  "RefetchSpec": $def_RefetchSpec,
  "RootFieldOverlap": $def_RootFieldOverlap,
  "RootFieldSelectionSite": $def_RootFieldSelectionSite,
  "SchemaError": $def_SchemaError,
  "SkippedFragment": $def_SkippedFragment,
  "TsDiagnostic": $def_TsDiagnostic,
  "TypeScriptUnavailable": $def_TypeScriptUnavailable,
  "UnreadFieldsSummary": $def_UnreadFieldsSummary,
  "UsageEntry": $def_UsageEntry,
  "UsageSite": $def_UsageSite,
} as const;

export type AffectedDeployedOperation = { readonly "deployedOnly": boolean; readonly "errors": ReadonlyArray<string>; readonly "id"?: string; readonly "manifest": string; readonly "operation": string };
function checkAffectedDeployedOperation(value: unknown, path: Path, issues: Issues): value is AffectedDeployedOperation {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "manifest")) report(issues, path, "must have the property \"manifest\"");
    if (!Object.hasOwn(value, "operation")) report(issues, path, "must have the property \"operation\"");
    if (!Object.hasOwn(value, "deployedOnly")) report(issues, path, "must have the property \"deployedOnly\"");
    if (!Object.hasOwn(value, "errors")) report(issues, path, "must have the property \"errors\"");
    if (Object.hasOwn(value, "deployedOnly")) {
      const value1 = value["deployedOnly"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "deployedOnly"], "must be a boolean");
    }
    if (Object.hasOwn(value, "errors")) {
      const value2 = value["errors"];
      if (!Array.isArray(value2)) report(issues, [...path, "errors"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          if (!(typeof item4 === "string")) report(issues, [...path, "errors", index3], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "id")) {
      const value5 = value["id"];
      if (!(typeof value5 === "string")) report(issues, [...path, "id"], "must be a string");
    }
    if (Object.hasOwn(value, "manifest")) {
      const value6 = value["manifest"];
      if (!(typeof value6 === "string")) report(issues, [...path, "manifest"], "must be a string");
    }
    if (Object.hasOwn(value, "operation")) {
      const value7 = value["operation"];
      if (!(typeof value7 === "string")) report(issues, [...path, "operation"], "must be a string");
    }
    for (const key8 of Object.keys(value)) {
      if (!(["deployedOnly","errors","id","manifest","operation"].includes(key8))) {
        report(issues, [...path, key8], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const AffectedDeployedOperation = standard(checkAffectedDeployedOperation, { "$ref":"#/$defs/AffectedDeployedOperation", $defs: { "AffectedDeployedOperation": $def_AffectedDeployedOperation } });

export type AffectedSourceSite = { readonly "column": number; readonly "document": string; readonly "errors": ReadonlyArray<string>; readonly "file": string; readonly "kind": ArtifactKind; readonly "line": number; readonly "operations": ReadonlyArray<string> };
function checkAffectedSourceSite(value: unknown, path: Path, issues: Issues): value is AffectedSourceSite {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "document")) report(issues, path, "must have the property \"document\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "line")) report(issues, path, "must have the property \"line\"");
    if (!Object.hasOwn(value, "column")) report(issues, path, "must have the property \"column\"");
    if (!Object.hasOwn(value, "operations")) report(issues, path, "must have the property \"operations\"");
    if (!Object.hasOwn(value, "errors")) report(issues, path, "must have the property \"errors\"");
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
    if (Object.hasOwn(value, "errors")) {
      const value3 = value["errors"];
      if (!Array.isArray(value3)) report(issues, [...path, "errors"], "must be an array");
      if (Array.isArray(value3)) {
        for (const [index4, item5] of value3.entries()) {
          if (!(typeof item5 === "string")) report(issues, [...path, "errors", index4], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "file")) {
      const value6 = value["file"];
      if (!(typeof value6 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "kind")) {
      const value7 = value["kind"];
      checkArtifactKind(value7, [...path, "kind"], issues);
    }
    if (Object.hasOwn(value, "line")) {
      const value8 = value["line"];
      if (!Number.isInteger(value8)) report(issues, [...path, "line"], "must be an integer");
      if (typeof value8 === "number") {
        if (value8 < 1) report(issues, [...path, "line"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "operations")) {
      const value9 = value["operations"];
      if (!Array.isArray(value9)) report(issues, [...path, "operations"], "must be an array");
      if (Array.isArray(value9)) {
        for (const [index10, item11] of value9.entries()) {
          if (!(typeof item11 === "string")) report(issues, [...path, "operations", index10], "must be a string");
        }
      }
    }
    for (const key12 of Object.keys(value)) {
      if (!(["column","document","errors","file","kind","line","operations"].includes(key12))) {
        report(issues, [...path, key12], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const AffectedSourceSite = standard(checkAffectedSourceSite, { "$ref":"#/$defs/AffectedSourceSite", $defs: { "AffectedSourceSite": $def_AffectedSourceSite, "ArtifactKind": $def_ArtifactKind } });

export type AppliedFix = { readonly "code": string; readonly "edits": ReadonlyArray<FixEdit>; readonly "file": string; readonly "title": string };
function checkAppliedFix(value: unknown, path: Path, issues: Issues): value is AppliedFix {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "title")) report(issues, path, "must have the property \"title\"");
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "edits")) report(issues, path, "must have the property \"edits\"");
    if (Object.hasOwn(value, "code")) {
      const value1 = value["code"];
      if (!(typeof value1 === "string")) report(issues, [...path, "code"], "must be a string");
    }
    if (Object.hasOwn(value, "edits")) {
      const value2 = value["edits"];
      if (!Array.isArray(value2)) report(issues, [...path, "edits"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          checkFixEdit(item4, [...path, "edits", index3], issues);
        }
      }
    }
    if (Object.hasOwn(value, "file")) {
      const value5 = value["file"];
      if (!(typeof value5 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "title")) {
      const value6 = value["title"];
      if (!(typeof value6 === "string")) report(issues, [...path, "title"], "must be a string");
    }
    for (const key7 of Object.keys(value)) {
      if (!(["code","edits","file","title"].includes(key7))) {
        report(issues, [...path, key7], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const AppliedFix = standard(checkAppliedFix, { "$ref":"#/$defs/AppliedFix", $defs: { "AppliedFix": $def_AppliedFix, "FixEdit": $def_FixEdit } });

export type ArtifactKind = "query" | "mutation" | "subscription" | "fragment";
function checkArtifactKind(value: unknown, path: Path, issues: Issues): value is ArtifactKind {
  const count = issues.length;
  if (!(value === "query" || value === "mutation" || value === "subscription" || value === "fragment")) report(issues, path, "must be one of \"query\", \"mutation\", \"subscription\", \"fragment\"");
  return issues.length === count;
}
export const ArtifactKind = standard(checkArtifactKind, { "$ref":"#/$defs/ArtifactKind", $defs: { "ArtifactKind": $def_ArtifactKind } });

export type CapabilityAttribution = { readonly "document"?: string; readonly "file": string; readonly "reason": string; readonly "source": "compiler" | "config" | "source" | "dependency" };
function checkCapabilityAttribution(value: unknown, path: Path, issues: Issues): value is CapabilityAttribution {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "source")) report(issues, path, "must have the property \"source\"");
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "reason")) report(issues, path, "must have the property \"reason\"");
    if (Object.hasOwn(value, "document")) {
      const value1 = value["document"];
      if (!(typeof value1 === "string")) report(issues, [...path, "document"], "must be a string");
    }
    if (Object.hasOwn(value, "file")) {
      const value2 = value["file"];
      if (!(typeof value2 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "reason")) {
      const value3 = value["reason"];
      if (!(typeof value3 === "string")) report(issues, [...path, "reason"], "must be a string");
    }
    if (Object.hasOwn(value, "source")) {
      const value4 = value["source"];
      if (!(value4 === "compiler" || value4 === "config" || value4 === "source" || value4 === "dependency")) report(issues, [...path, "source"], "must be one of \"compiler\", \"config\", \"source\", \"dependency\"");
    }
    for (const key5 of Object.keys(value)) {
      if (!(["document","file","reason","source"].includes(key5))) {
        report(issues, [...path, key5], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const CapabilityAttribution = standard(checkCapabilityAttribution, { "$ref":"#/$defs/CapabilityAttribution", $defs: { "CapabilityAttribution": $def_CapabilityAttribution } });

export type CapabilityInspectionEntry = { readonly "capability": string; readonly "cause"?: CapabilityAttribution; readonly "define": string; readonly "enabled": boolean };
function checkCapabilityInspectionEntry(value: unknown, path: Path, issues: Issues): value is CapabilityInspectionEntry {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "capability")) report(issues, path, "must have the property \"capability\"");
    if (!Object.hasOwn(value, "define")) report(issues, path, "must have the property \"define\"");
    if (!Object.hasOwn(value, "enabled")) report(issues, path, "must have the property \"enabled\"");
    if (Object.hasOwn(value, "capability")) {
      const value1 = value["capability"];
      if (!(typeof value1 === "string")) report(issues, [...path, "capability"], "must be a string");
    }
    if (Object.hasOwn(value, "cause")) {
      const value2 = value["cause"];
      checkCapabilityAttribution(value2, [...path, "cause"], issues);
    }
    if (Object.hasOwn(value, "define")) {
      const value3 = value["define"];
      if (!(typeof value3 === "string")) report(issues, [...path, "define"], "must be a string");
    }
    if (Object.hasOwn(value, "enabled")) {
      const value4 = value["enabled"];
      if (!(typeof value4 === "boolean")) report(issues, [...path, "enabled"], "must be a boolean");
    }
    for (const key5 of Object.keys(value)) {
      if (!(["capability","cause","define","enabled"].includes(key5))) {
        report(issues, [...path, key5], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const CapabilityInspectionEntry = standard(checkCapabilityInspectionEntry, { "$ref":"#/$defs/CapabilityInspectionEntry", $defs: { "CapabilityAttribution": $def_CapabilityAttribution, "CapabilityInspectionEntry": $def_CapabilityInspectionEntry } });

export type CardinalityBound = { readonly "argument"?: string; readonly "kind": "literal" | "default" | "variable" | "unbounded"; readonly "value"?: number; readonly "variable"?: string };
function checkCardinalityBound(value: unknown, path: Path, issues: Issues): value is CardinalityBound {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (Object.hasOwn(value, "argument")) {
      const value1 = value["argument"];
      if (!(typeof value1 === "string")) report(issues, [...path, "argument"], "must be a string");
    }
    if (Object.hasOwn(value, "kind")) {
      const value2 = value["kind"];
      if (!(value2 === "literal" || value2 === "default" || value2 === "variable" || value2 === "unbounded")) report(issues, [...path, "kind"], "must be one of \"literal\", \"default\", \"variable\", \"unbounded\"");
    }
    if (Object.hasOwn(value, "value")) {
      const value3 = value["value"];
      if (!Number.isInteger(value3)) report(issues, [...path, "value"], "must be an integer");
      if (typeof value3 === "number") {
        if (value3 < 0) report(issues, [...path, "value"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "variable")) {
      const value4 = value["variable"];
      if (!(typeof value4 === "string")) report(issues, [...path, "variable"], "must be a string");
    }
    for (const key5 of Object.keys(value)) {
      if (!(["argument","kind","value","variable"].includes(key5))) {
        report(issues, [...path, key5], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const CardinalityBound = standard(checkCardinalityBound, { "$ref":"#/$defs/CardinalityBound", $defs: { "CardinalityBound": $def_CardinalityBound } });

export type CardinalityEntry = { readonly "connection": boolean; readonly "depth": number; readonly "effectiveBound": CardinalityBound; readonly "fieldType": string; readonly "ownBound": CardinalityBound; readonly "path": ReadonlyArray<string> };
function checkCardinalityEntry(value: unknown, path: Path, issues: Issues): value is CardinalityEntry {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "path")) report(issues, path, "must have the property \"path\"");
    if (!Object.hasOwn(value, "fieldType")) report(issues, path, "must have the property \"fieldType\"");
    if (!Object.hasOwn(value, "connection")) report(issues, path, "must have the property \"connection\"");
    if (!Object.hasOwn(value, "depth")) report(issues, path, "must have the property \"depth\"");
    if (!Object.hasOwn(value, "ownBound")) report(issues, path, "must have the property \"ownBound\"");
    if (!Object.hasOwn(value, "effectiveBound")) report(issues, path, "must have the property \"effectiveBound\"");
    if (Object.hasOwn(value, "connection")) {
      const value1 = value["connection"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "connection"], "must be a boolean");
    }
    if (Object.hasOwn(value, "depth")) {
      const value2 = value["depth"];
      if (!Number.isInteger(value2)) report(issues, [...path, "depth"], "must be an integer");
      if (typeof value2 === "number") {
        if (value2 < 1) report(issues, [...path, "depth"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "effectiveBound")) {
      const value3 = value["effectiveBound"];
      checkCardinalityBound(value3, [...path, "effectiveBound"], issues);
    }
    if (Object.hasOwn(value, "fieldType")) {
      const value4 = value["fieldType"];
      if (!(typeof value4 === "string")) report(issues, [...path, "fieldType"], "must be a string");
    }
    if (Object.hasOwn(value, "ownBound")) {
      const value5 = value["ownBound"];
      checkCardinalityBound(value5, [...path, "ownBound"], issues);
    }
    if (Object.hasOwn(value, "path")) {
      const value6 = value["path"];
      if (!Array.isArray(value6)) report(issues, [...path, "path"], "must be an array");
      if (Array.isArray(value6)) {
        for (const [index7, item8] of value6.entries()) {
          if (!(typeof item8 === "string")) report(issues, [...path, "path", index7], "must be a string");
        }
      }
    }
    for (const key9 of Object.keys(value)) {
      if (!(["connection","depth","effectiveBound","fieldType","ownBound","path"].includes(key9))) {
        report(issues, [...path, key9], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const CardinalityEntry = standard(checkCardinalityEntry, { "$ref":"#/$defs/CardinalityEntry", $defs: { "CardinalityBound": $def_CardinalityBound, "CardinalityEntry": $def_CardinalityEntry } });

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

export type CustomScalarFixture = { readonly "example": unknown; readonly "name": string; readonly "tsType"?: string };
function checkCustomScalarFixture(value: unknown, path: Path, issues: Issues): value is CustomScalarFixture {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "example")) report(issues, path, "must have the property \"example\"");
    if (Object.hasOwn(value, "name")) {
      const value2 = value["name"];
      if (!(typeof value2 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "tsType")) {
      const value3 = value["tsType"];
      if (!(typeof value3 === "string")) report(issues, [...path, "tsType"], "must be a string");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["example","name","tsType"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const CustomScalarFixture = standard(checkCustomScalarFixture, { "$ref":"#/$defs/CustomScalarFixture", $defs: { "CustomScalarFixture": $def_CustomScalarFixture } });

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

export type DiffOperationEntry = { readonly "afterCardinality"?: DocumentCardinality; readonly "beforeCardinality"?: DocumentCardinality; readonly "kind": ArtifactKind; readonly "name": string; readonly "regression"?: string; readonly "status": "added" | "removed" | "changed" };
function checkDiffOperationEntry(value: unknown, path: Path, issues: Issues): value is DiffOperationEntry {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "status")) report(issues, path, "must have the property \"status\"");
    if (Object.hasOwn(value, "afterCardinality")) {
      const value1 = value["afterCardinality"];
      checkDocumentCardinality(value1, [...path, "afterCardinality"], issues);
    }
    if (Object.hasOwn(value, "beforeCardinality")) {
      const value2 = value["beforeCardinality"];
      checkDocumentCardinality(value2, [...path, "beforeCardinality"], issues);
    }
    if (Object.hasOwn(value, "kind")) {
      const value3 = value["kind"];
      checkArtifactKind(value3, [...path, "kind"], issues);
    }
    if (Object.hasOwn(value, "name")) {
      const value4 = value["name"];
      if (!(typeof value4 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "regression")) {
      const value5 = value["regression"];
      if (!(typeof value5 === "string")) report(issues, [...path, "regression"], "must be a string");
    }
    if (Object.hasOwn(value, "status")) {
      const value6 = value["status"];
      if (!(value6 === "added" || value6 === "removed" || value6 === "changed")) report(issues, [...path, "status"], "must be one of \"added\", \"removed\", \"changed\"");
    }
    for (const key7 of Object.keys(value)) {
      if (!(["afterCardinality","beforeCardinality","kind","name","regression","status"].includes(key7))) {
        report(issues, [...path, key7], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const DiffOperationEntry = standard(checkDiffOperationEntry, { "$ref":"#/$defs/DiffOperationEntry", $defs: { "ArtifactKind": $def_ArtifactKind, "CardinalityBound": $def_CardinalityBound, "CardinalityEntry": $def_CardinalityEntry, "DiffOperationEntry": $def_DiffOperationEntry, "DocumentCardinality": $def_DocumentCardinality } });

export type DocumentCardinality = { readonly "defaultCount": number; readonly "lists": ReadonlyArray<CardinalityEntry>; readonly "literalCount": number; readonly "maxDepth": number; readonly "unboundedCount": number; readonly "variableCount": number; readonly "worstBound"?: CardinalityBound };
function checkDocumentCardinality(value: unknown, path: Path, issues: Issues): value is DocumentCardinality {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "lists")) report(issues, path, "must have the property \"lists\"");
    if (!Object.hasOwn(value, "maxDepth")) report(issues, path, "must have the property \"maxDepth\"");
    if (!Object.hasOwn(value, "literalCount")) report(issues, path, "must have the property \"literalCount\"");
    if (!Object.hasOwn(value, "defaultCount")) report(issues, path, "must have the property \"defaultCount\"");
    if (!Object.hasOwn(value, "variableCount")) report(issues, path, "must have the property \"variableCount\"");
    if (!Object.hasOwn(value, "unboundedCount")) report(issues, path, "must have the property \"unboundedCount\"");
    if (Object.hasOwn(value, "defaultCount")) {
      const value1 = value["defaultCount"];
      if (!Number.isInteger(value1)) report(issues, [...path, "defaultCount"], "must be an integer");
      if (typeof value1 === "number") {
        if (value1 < 0) report(issues, [...path, "defaultCount"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "lists")) {
      const value2 = value["lists"];
      if (!Array.isArray(value2)) report(issues, [...path, "lists"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          checkCardinalityEntry(item4, [...path, "lists", index3], issues);
        }
      }
    }
    if (Object.hasOwn(value, "literalCount")) {
      const value5 = value["literalCount"];
      if (!Number.isInteger(value5)) report(issues, [...path, "literalCount"], "must be an integer");
      if (typeof value5 === "number") {
        if (value5 < 0) report(issues, [...path, "literalCount"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "maxDepth")) {
      const value6 = value["maxDepth"];
      if (!Number.isInteger(value6)) report(issues, [...path, "maxDepth"], "must be an integer");
      if (typeof value6 === "number") {
        if (value6 < 0) report(issues, [...path, "maxDepth"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "unboundedCount")) {
      const value7 = value["unboundedCount"];
      if (!Number.isInteger(value7)) report(issues, [...path, "unboundedCount"], "must be an integer");
      if (typeof value7 === "number") {
        if (value7 < 0) report(issues, [...path, "unboundedCount"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "variableCount")) {
      const value8 = value["variableCount"];
      if (!Number.isInteger(value8)) report(issues, [...path, "variableCount"], "must be an integer");
      if (typeof value8 === "number") {
        if (value8 < 0) report(issues, [...path, "variableCount"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "worstBound")) {
      const value9 = value["worstBound"];
      checkCardinalityBound(value9, [...path, "worstBound"], issues);
    }
    for (const key10 of Object.keys(value)) {
      if (!(["defaultCount","lists","literalCount","maxDepth","unboundedCount","variableCount","worstBound"].includes(key10))) {
        report(issues, [...path, key10], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const DocumentCardinality = standard(checkDocumentCardinality, { "$ref":"#/$defs/DocumentCardinality", $defs: { "CardinalityBound": $def_CardinalityBound, "CardinalityEntry": $def_CardinalityEntry, "DocumentCardinality": $def_DocumentCardinality } });

export type DocumentExplanation = { readonly "cardinality": DocumentCardinality; readonly "hash": string; readonly "keys": ReadonlyArray<ExplainKey>; readonly "kind": ArtifactKind; readonly "lists": ReadonlyArray<ExplainList>; readonly "loading"?: "local" | "global"; readonly "name": string; readonly "paginated": ReadonlyArray<ReadonlyArray<string>>; readonly "partial"?: boolean; readonly "policy"?: "CacheOrNetwork" | "CacheAndNetwork" | "NetworkOnly" | "CacheOnly"; readonly "raw": string; readonly "refetch"?: RefetchSpec; readonly "rootType": string; readonly "selection": ReadonlyArray<ExplainSelection>; readonly "source": string; readonly "types": ReadonlyArray<string>; readonly "variables": ReadonlyArray<ExplainVariable> };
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
    if (!Object.hasOwn(value, "cardinality")) report(issues, path, "must have the property \"cardinality\"");
    if (!Object.hasOwn(value, "types")) report(issues, path, "must have the property \"types\"");
    if (Object.hasOwn(value, "cardinality")) {
      const value1 = value["cardinality"];
      checkDocumentCardinality(value1, [...path, "cardinality"], issues);
    }
    if (Object.hasOwn(value, "hash")) {
      const value2 = value["hash"];
      if (!(typeof value2 === "string")) report(issues, [...path, "hash"], "must be a string");
    }
    if (Object.hasOwn(value, "keys")) {
      const value3 = value["keys"];
      if (!Array.isArray(value3)) report(issues, [...path, "keys"], "must be an array");
      if (Array.isArray(value3)) {
        for (const [index4, item5] of value3.entries()) {
          checkExplainKey(item5, [...path, "keys", index4], issues);
        }
      }
    }
    if (Object.hasOwn(value, "kind")) {
      const value6 = value["kind"];
      checkArtifactKind(value6, [...path, "kind"], issues);
    }
    if (Object.hasOwn(value, "lists")) {
      const value7 = value["lists"];
      if (!Array.isArray(value7)) report(issues, [...path, "lists"], "must be an array");
      if (Array.isArray(value7)) {
        for (const [index8, item9] of value7.entries()) {
          checkExplainList(item9, [...path, "lists", index8], issues);
        }
      }
    }
    if (Object.hasOwn(value, "loading")) {
      const value10 = value["loading"];
      if (!(value10 === "local" || value10 === "global")) report(issues, [...path, "loading"], "must be one of \"local\", \"global\"");
    }
    if (Object.hasOwn(value, "name")) {
      const value11 = value["name"];
      if (!(typeof value11 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "paginated")) {
      const value12 = value["paginated"];
      if (!Array.isArray(value12)) report(issues, [...path, "paginated"], "must be an array");
      if (Array.isArray(value12)) {
        for (const [index13, item14] of value12.entries()) {
          if (!Array.isArray(item14)) report(issues, [...path, "paginated", index13], "must be an array");
          if (Array.isArray(item14)) {
            for (const [index15, item16] of item14.entries()) {
              if (!(typeof item16 === "string")) report(issues, [...path, "paginated", index13, index15], "must be a string");
            }
          }
        }
      }
    }
    if (Object.hasOwn(value, "partial")) {
      const value17 = value["partial"];
      if (!(typeof value17 === "boolean")) report(issues, [...path, "partial"], "must be a boolean");
    }
    if (Object.hasOwn(value, "policy")) {
      const value18 = value["policy"];
      if (!(value18 === "CacheOrNetwork" || value18 === "CacheAndNetwork" || value18 === "NetworkOnly" || value18 === "CacheOnly")) report(issues, [...path, "policy"], "must be one of \"CacheOrNetwork\", \"CacheAndNetwork\", \"NetworkOnly\", \"CacheOnly\"");
    }
    if (Object.hasOwn(value, "raw")) {
      const value19 = value["raw"];
      if (!(typeof value19 === "string")) report(issues, [...path, "raw"], "must be a string");
    }
    if (Object.hasOwn(value, "refetch")) {
      const value20 = value["refetch"];
      checkRefetchSpec(value20, [...path, "refetch"], issues);
    }
    if (Object.hasOwn(value, "rootType")) {
      const value21 = value["rootType"];
      if (!(typeof value21 === "string")) report(issues, [...path, "rootType"], "must be a string");
    }
    if (Object.hasOwn(value, "selection")) {
      const value22 = value["selection"];
      if (!Array.isArray(value22)) report(issues, [...path, "selection"], "must be an array");
      if (Array.isArray(value22)) {
        for (const [index23, item24] of value22.entries()) {
          checkExplainSelection(item24, [...path, "selection", index23], issues);
        }
      }
    }
    if (Object.hasOwn(value, "source")) {
      const value25 = value["source"];
      if (!(typeof value25 === "string")) report(issues, [...path, "source"], "must be a string");
    }
    if (Object.hasOwn(value, "types")) {
      const value26 = value["types"];
      if (!Array.isArray(value26)) report(issues, [...path, "types"], "must be an array");
      if (Array.isArray(value26)) {
        for (const [index27, item28] of value26.entries()) {
          if (!(typeof item28 === "string")) report(issues, [...path, "types", index27], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "variables")) {
      const value29 = value["variables"];
      if (!Array.isArray(value29)) report(issues, [...path, "variables"], "must be an array");
      if (Array.isArray(value29)) {
        for (const [index30, item31] of value29.entries()) {
          checkExplainVariable(item31, [...path, "variables", index30], issues);
        }
      }
    }
  }
  return issues.length === count;
}
export const DocumentExplanation = standard(checkDocumentExplanation, { "$ref":"#/$defs/DocumentExplanation", $defs: { "ArtifactKind": $def_ArtifactKind, "CardinalityBound": $def_CardinalityBound, "CardinalityEntry": $def_CardinalityEntry, "DocumentCardinality": $def_DocumentCardinality, "DocumentExplanation": $def_DocumentExplanation, "ExplainKey": $def_ExplainKey, "ExplainList": $def_ExplainList, "ExplainSelection": $def_ExplainSelection, "ExplainVariable": $def_ExplainVariable, "GraphQLValue": $def_GraphQLValue, "ListSpec": $def_ListSpec, "LoadingSpec": $def_LoadingSpec, "PaginationSpec": $def_PaginationSpec, "RefetchSpec": $def_RefetchSpec } });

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

export type ExplainSelection = { readonly "arguments"?: { readonly [key: string]: GraphQLValue }; readonly "fields"?: ReadonlyArray<ExplainSelection>; readonly "fragment"?: string; readonly "inlined"?: boolean; readonly "isKey"?: boolean; readonly "key": string; readonly "kind": "field" | "fragment" | "inline"; readonly "list"?: ListSpec; readonly "loading"?: LoadingSpec; readonly "modifiers": string; readonly "nullable": boolean; readonly "pagination"?: PaginationSpec; readonly "type": string; readonly "updates"?: ReadonlyArray<"append" | "prepend">; readonly "visible": boolean };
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
      if (isJsonObject(value1)) {
        for (const [key2, value3] of Object.entries(value1)) {
          checkGraphQLValue(value3, [...path, "arguments", key2], issues);
        }
      }
    }
    if (Object.hasOwn(value, "fields")) {
      const value4 = value["fields"];
      if (!Array.isArray(value4)) report(issues, [...path, "fields"], "must be an array");
      if (Array.isArray(value4)) {
        for (const [index5, item6] of value4.entries()) {
          checkExplainSelection(item6, [...path, "fields", index5], issues);
        }
      }
    }
    if (Object.hasOwn(value, "fragment")) {
      const value7 = value["fragment"];
      if (!(typeof value7 === "string")) report(issues, [...path, "fragment"], "must be a string");
    }
    if (Object.hasOwn(value, "inlined")) {
      const value8 = value["inlined"];
      if (!(typeof value8 === "boolean")) report(issues, [...path, "inlined"], "must be a boolean");
    }
    if (Object.hasOwn(value, "isKey")) {
      const value9 = value["isKey"];
      if (!(typeof value9 === "boolean")) report(issues, [...path, "isKey"], "must be a boolean");
    }
    if (Object.hasOwn(value, "key")) {
      const value10 = value["key"];
      if (!(typeof value10 === "string")) report(issues, [...path, "key"], "must be a string");
    }
    if (Object.hasOwn(value, "kind")) {
      const value11 = value["kind"];
      if (!(value11 === "field" || value11 === "fragment" || value11 === "inline")) report(issues, [...path, "kind"], "must be one of \"field\", \"fragment\", \"inline\"");
    }
    if (Object.hasOwn(value, "list")) {
      const value12 = value["list"];
      checkListSpec(value12, [...path, "list"], issues);
    }
    if (Object.hasOwn(value, "loading")) {
      const value13 = value["loading"];
      checkLoadingSpec(value13, [...path, "loading"], issues);
    }
    if (Object.hasOwn(value, "modifiers")) {
      const value14 = value["modifiers"];
      if (!(typeof value14 === "string")) report(issues, [...path, "modifiers"], "must be a string");
    }
    if (Object.hasOwn(value, "nullable")) {
      const value15 = value["nullable"];
      if (!(typeof value15 === "boolean")) report(issues, [...path, "nullable"], "must be a boolean");
    }
    if (Object.hasOwn(value, "pagination")) {
      const value16 = value["pagination"];
      checkPaginationSpec(value16, [...path, "pagination"], issues);
    }
    if (Object.hasOwn(value, "type")) {
      const value17 = value["type"];
      if (!(typeof value17 === "string")) report(issues, [...path, "type"], "must be a string");
    }
    if (Object.hasOwn(value, "updates")) {
      const value18 = value["updates"];
      if (!Array.isArray(value18)) report(issues, [...path, "updates"], "must be an array");
      if (Array.isArray(value18)) {
        for (const [index19, item20] of value18.entries()) {
          if (!(item20 === "append" || item20 === "prepend")) report(issues, [...path, "updates", index19], "must be one of \"append\", \"prepend\"");
        }
      }
    }
    if (Object.hasOwn(value, "visible")) {
      const value21 = value["visible"];
      if (!(typeof value21 === "boolean")) report(issues, [...path, "visible"], "must be a boolean");
    }
  }
  return issues.length === count;
}
export const ExplainSelection = standard(checkExplainSelection, { "$ref":"#/$defs/ExplainSelection", $defs: { "ExplainSelection": $def_ExplainSelection, "GraphQLValue": $def_GraphQLValue, "ListSpec": $def_ListSpec, "LoadingSpec": $def_LoadingSpec, "PaginationSpec": $def_PaginationSpec } });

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

export type FixConflictError = { readonly "_tag": "FixConflictError"; readonly "code": string; readonly "message": string };
function checkFixConflictError(value: unknown, path: Path, issues: Issues): value is FixConflictError {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["FixConflictError"])) report(issues, [...path, "_tag"], "must be \"FixConflictError\"");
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
export const FixConflictError = standard(checkFixConflictError, { "$ref":"#/$defs/FixConflictError", $defs: { "FixConflictError": $def_FixConflictError } });

export type FixEdit = { readonly "endColumn": number; readonly "endLine": number; readonly "file": string; readonly "newText": string; readonly "startColumn": number; readonly "startLine": number };
function checkFixEdit(value: unknown, path: Path, issues: Issues): value is FixEdit {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "startLine")) report(issues, path, "must have the property \"startLine\"");
    if (!Object.hasOwn(value, "startColumn")) report(issues, path, "must have the property \"startColumn\"");
    if (!Object.hasOwn(value, "endLine")) report(issues, path, "must have the property \"endLine\"");
    if (!Object.hasOwn(value, "endColumn")) report(issues, path, "must have the property \"endColumn\"");
    if (!Object.hasOwn(value, "newText")) report(issues, path, "must have the property \"newText\"");
    if (Object.hasOwn(value, "endColumn")) {
      const value1 = value["endColumn"];
      if (!Number.isInteger(value1)) report(issues, [...path, "endColumn"], "must be an integer");
      if (typeof value1 === "number") {
        if (value1 < 0) report(issues, [...path, "endColumn"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "endLine")) {
      const value2 = value["endLine"];
      if (!Number.isInteger(value2)) report(issues, [...path, "endLine"], "must be an integer");
      if (typeof value2 === "number") {
        if (value2 < 0) report(issues, [...path, "endLine"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "file")) {
      const value3 = value["file"];
      if (!(typeof value3 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "newText")) {
      const value4 = value["newText"];
      if (!(typeof value4 === "string")) report(issues, [...path, "newText"], "must be a string");
    }
    if (Object.hasOwn(value, "startColumn")) {
      const value5 = value["startColumn"];
      if (!Number.isInteger(value5)) report(issues, [...path, "startColumn"], "must be an integer");
      if (typeof value5 === "number") {
        if (value5 < 0) report(issues, [...path, "startColumn"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "startLine")) {
      const value6 = value["startLine"];
      if (!Number.isInteger(value6)) report(issues, [...path, "startLine"], "must be an integer");
      if (typeof value6 === "number") {
        if (value6 < 0) report(issues, [...path, "startLine"], "must be at least 0");
      }
    }
    for (const key7 of Object.keys(value)) {
      if (!(["endColumn","endLine","file","newText","startColumn","startLine"].includes(key7))) {
        report(issues, [...path, key7], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const FixEdit = standard(checkFixEdit, { "$ref":"#/$defs/FixEdit", $defs: { "FixEdit": $def_FixEdit } });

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

export type GitError = { readonly "_tag": "GitError"; readonly "code": string; readonly "message": string };
function checkGitError(value: unknown, path: Path, issues: Issues): value is GitError {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["GitError"])) report(issues, [...path, "_tag"], "must be \"GitError\"");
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
export const GitError = standard(checkGitError, { "$ref":"#/$defs/GitError", $defs: { "GitError": $def_GitError } });

export type GraphQLValue = { readonly "kind": "Variable"; readonly "name": string } | { readonly "kind": "IntValue" | "FloatValue" | "StringValue" | "EnumValue"; readonly "value": string } | { readonly "kind": "BooleanValue"; readonly "value": boolean } | { readonly "kind": "NullValue" } | { readonly "kind": "ListValue"; readonly "values": ReadonlyArray<GraphQLValue> } | { readonly "fields": { readonly [key: string]: GraphQLValue }; readonly "kind": "ObjectValue" };
function checkGraphQLValue(value: unknown, path: Path, issues: Issues): value is GraphQLValue {
  const count = issues.length;
  let matched1 = 0;
  {
    let valid2 = true;
    if (!isJsonObject(value)) valid2 = false;
    if (isJsonObject(value)) {
      if (!Object.hasOwn(value, "kind")) valid2 = false;
      if (!Object.hasOwn(value, "name")) valid2 = false;
      if (Object.hasOwn(value, "kind")) {
        const value3 = value["kind"];
        if (!equalsOneOf(value3, ["Variable"])) valid2 = false;
      }
      if (Object.hasOwn(value, "name")) {
        const value4 = value["name"];
        if (!(typeof value4 === "string")) valid2 = false;
      }
    }
    if (valid2) matched1 += 1;
  }
  {
    let valid5 = true;
    if (!isJsonObject(value)) valid5 = false;
    if (isJsonObject(value)) {
      if (!Object.hasOwn(value, "kind")) valid5 = false;
      if (!Object.hasOwn(value, "value")) valid5 = false;
      if (Object.hasOwn(value, "kind")) {
        const value6 = value["kind"];
        if (!(value6 === "IntValue" || value6 === "FloatValue" || value6 === "StringValue" || value6 === "EnumValue")) valid5 = false;
      }
      if (Object.hasOwn(value, "value")) {
        const value7 = value["value"];
        if (!(typeof value7 === "string")) valid5 = false;
      }
    }
    if (valid5) matched1 += 1;
  }
  {
    let valid8 = true;
    if (!isJsonObject(value)) valid8 = false;
    if (isJsonObject(value)) {
      if (!Object.hasOwn(value, "kind")) valid8 = false;
      if (!Object.hasOwn(value, "value")) valid8 = false;
      if (Object.hasOwn(value, "kind")) {
        const value9 = value["kind"];
        if (!equalsOneOf(value9, ["BooleanValue"])) valid8 = false;
      }
      if (Object.hasOwn(value, "value")) {
        const value10 = value["value"];
        if (!(typeof value10 === "boolean")) valid8 = false;
      }
    }
    if (valid8) matched1 += 1;
  }
  {
    let valid11 = true;
    if (!isJsonObject(value)) valid11 = false;
    if (isJsonObject(value)) {
      if (!Object.hasOwn(value, "kind")) valid11 = false;
      if (Object.hasOwn(value, "kind")) {
        const value12 = value["kind"];
        if (!equalsOneOf(value12, ["NullValue"])) valid11 = false;
      }
    }
    if (valid11) matched1 += 1;
  }
  {
    let valid13 = true;
    if (!isJsonObject(value)) valid13 = false;
    if (isJsonObject(value)) {
      if (!Object.hasOwn(value, "kind")) valid13 = false;
      if (!Object.hasOwn(value, "values")) valid13 = false;
      if (Object.hasOwn(value, "kind")) {
        const value14 = value["kind"];
        if (!equalsOneOf(value14, ["ListValue"])) valid13 = false;
      }
      if (Object.hasOwn(value, "values")) {
        const value15 = value["values"];
        if (!Array.isArray(value15)) valid13 = false;
        if (Array.isArray(value15)) {
          for (const item17 of value15) {
            if (!checkGraphQLValue(item17, [], [])) valid13 = false;
          }
        }
      }
    }
    if (valid13) matched1 += 1;
  }
  {
    let valid18 = true;
    if (!isJsonObject(value)) valid18 = false;
    if (isJsonObject(value)) {
      if (!Object.hasOwn(value, "kind")) valid18 = false;
      if (!Object.hasOwn(value, "fields")) valid18 = false;
      if (Object.hasOwn(value, "fields")) {
        const value19 = value["fields"];
        if (!isJsonObject(value19)) valid18 = false;
        if (isJsonObject(value19)) {
          for (const value21 of Object.values(value19)) {
            if (!checkGraphQLValue(value21, [], [])) valid18 = false;
          }
        }
      }
      if (Object.hasOwn(value, "kind")) {
        const value22 = value["kind"];
        if (!equalsOneOf(value22, ["ObjectValue"])) valid18 = false;
      }
    }
    if (valid18) matched1 += 1;
  }
  if (matched1 !== 1) report(issues, path, "must match exactly one schema of oneOf");
  return issues.length === count;
}
export const GraphQLValue = standard(checkGraphQLValue, { "$ref":"#/$defs/GraphQLValue", $defs: { "GraphQLValue": $def_GraphQLValue } });

export type ImpactChange = { readonly "affectedDeployed": ReadonlyArray<AffectedDeployedOperation>; readonly "affectedSource": ReadonlyArray<AffectedSourceSite>; readonly "coordinate": string; readonly "kind": string; readonly "message": string; readonly "severity": "breaking" | "risk" | "deprecated" | "safe" };
function checkImpactChange(value: unknown, path: Path, issues: Issues): value is ImpactChange {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "severity")) report(issues, path, "must have the property \"severity\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "coordinate")) report(issues, path, "must have the property \"coordinate\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (!Object.hasOwn(value, "affectedSource")) report(issues, path, "must have the property \"affectedSource\"");
    if (!Object.hasOwn(value, "affectedDeployed")) report(issues, path, "must have the property \"affectedDeployed\"");
    if (Object.hasOwn(value, "affectedDeployed")) {
      const value1 = value["affectedDeployed"];
      if (!Array.isArray(value1)) report(issues, [...path, "affectedDeployed"], "must be an array");
      if (Array.isArray(value1)) {
        for (const [index2, item3] of value1.entries()) {
          checkAffectedDeployedOperation(item3, [...path, "affectedDeployed", index2], issues);
        }
      }
    }
    if (Object.hasOwn(value, "affectedSource")) {
      const value4 = value["affectedSource"];
      if (!Array.isArray(value4)) report(issues, [...path, "affectedSource"], "must be an array");
      if (Array.isArray(value4)) {
        for (const [index5, item6] of value4.entries()) {
          checkAffectedSourceSite(item6, [...path, "affectedSource", index5], issues);
        }
      }
    }
    if (Object.hasOwn(value, "coordinate")) {
      const value7 = value["coordinate"];
      if (!(typeof value7 === "string")) report(issues, [...path, "coordinate"], "must be a string");
    }
    if (Object.hasOwn(value, "kind")) {
      const value8 = value["kind"];
      if (!(typeof value8 === "string")) report(issues, [...path, "kind"], "must be a string");
    }
    if (Object.hasOwn(value, "message")) {
      const value9 = value["message"];
      if (!(typeof value9 === "string")) report(issues, [...path, "message"], "must be a string");
    }
    if (Object.hasOwn(value, "severity")) {
      const value10 = value["severity"];
      if (!(value10 === "breaking" || value10 === "risk" || value10 === "deprecated" || value10 === "safe")) report(issues, [...path, "severity"], "must be one of \"breaking\", \"risk\", \"deprecated\", \"safe\"");
    }
    for (const key11 of Object.keys(value)) {
      if (!(["affectedDeployed","affectedSource","coordinate","kind","message","severity"].includes(key11))) {
        report(issues, [...path, key11], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ImpactChange = standard(checkImpactChange, { "$ref":"#/$defs/ImpactChange", $defs: { "AffectedDeployedOperation": $def_AffectedDeployedOperation, "AffectedSourceSite": $def_AffectedSourceSite, "ArtifactKind": $def_ArtifactKind, "ImpactChange": $def_ImpactChange } });

export type ImpactSummary = { readonly "breaking": number; readonly "deployedOnlyOperations": number; readonly "deployedOperations": number; readonly "deprecated": number; readonly "risk": number; readonly "safe": number; readonly "sourceDocuments": number };
function checkImpactSummary(value: unknown, path: Path, issues: Issues): value is ImpactSummary {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "breaking")) report(issues, path, "must have the property \"breaking\"");
    if (!Object.hasOwn(value, "risk")) report(issues, path, "must have the property \"risk\"");
    if (!Object.hasOwn(value, "deprecated")) report(issues, path, "must have the property \"deprecated\"");
    if (!Object.hasOwn(value, "safe")) report(issues, path, "must have the property \"safe\"");
    if (!Object.hasOwn(value, "sourceDocuments")) report(issues, path, "must have the property \"sourceDocuments\"");
    if (!Object.hasOwn(value, "deployedOperations")) report(issues, path, "must have the property \"deployedOperations\"");
    if (!Object.hasOwn(value, "deployedOnlyOperations")) report(issues, path, "must have the property \"deployedOnlyOperations\"");
    if (Object.hasOwn(value, "breaking")) {
      const value1 = value["breaking"];
      if (!Number.isInteger(value1)) report(issues, [...path, "breaking"], "must be an integer");
      if (typeof value1 === "number") {
        if (value1 < 0) report(issues, [...path, "breaking"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "deployedOnlyOperations")) {
      const value2 = value["deployedOnlyOperations"];
      if (!Number.isInteger(value2)) report(issues, [...path, "deployedOnlyOperations"], "must be an integer");
      if (typeof value2 === "number") {
        if (value2 < 0) report(issues, [...path, "deployedOnlyOperations"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "deployedOperations")) {
      const value3 = value["deployedOperations"];
      if (!Number.isInteger(value3)) report(issues, [...path, "deployedOperations"], "must be an integer");
      if (typeof value3 === "number") {
        if (value3 < 0) report(issues, [...path, "deployedOperations"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "deprecated")) {
      const value4 = value["deprecated"];
      if (!Number.isInteger(value4)) report(issues, [...path, "deprecated"], "must be an integer");
      if (typeof value4 === "number") {
        if (value4 < 0) report(issues, [...path, "deprecated"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "risk")) {
      const value5 = value["risk"];
      if (!Number.isInteger(value5)) report(issues, [...path, "risk"], "must be an integer");
      if (typeof value5 === "number") {
        if (value5 < 0) report(issues, [...path, "risk"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "safe")) {
      const value6 = value["safe"];
      if (!Number.isInteger(value6)) report(issues, [...path, "safe"], "must be an integer");
      if (typeof value6 === "number") {
        if (value6 < 0) report(issues, [...path, "safe"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "sourceDocuments")) {
      const value7 = value["sourceDocuments"];
      if (!Number.isInteger(value7)) report(issues, [...path, "sourceDocuments"], "must be an integer");
      if (typeof value7 === "number") {
        if (value7 < 0) report(issues, [...path, "sourceDocuments"], "must be at least 0");
      }
    }
    for (const key8 of Object.keys(value)) {
      if (!(["breaking","deployedOnlyOperations","deployedOperations","deprecated","risk","safe","sourceDocuments"].includes(key8))) {
        report(issues, [...path, key8], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ImpactSummary = standard(checkImpactSummary, { "$ref":"#/$defs/ImpactSummary", $defs: { "ImpactSummary": $def_ImpactSummary } });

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

export type ListSpec = { readonly "connection": boolean; readonly "includeListID"?: boolean; readonly "insert"?: "boundary" | "visible"; readonly "name": string; readonly "type": string };
function checkListSpec(value: unknown, path: Path, issues: Issues): value is ListSpec {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "connection")) report(issues, path, "must have the property \"connection\"");
    if (!Object.hasOwn(value, "type")) report(issues, path, "must have the property \"type\"");
    if (Object.hasOwn(value, "connection")) {
      const value1 = value["connection"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "connection"], "must be a boolean");
    }
    if (Object.hasOwn(value, "includeListID")) {
      const value2 = value["includeListID"];
      if (!(typeof value2 === "boolean")) report(issues, [...path, "includeListID"], "must be a boolean");
    }
    if (Object.hasOwn(value, "insert")) {
      const value3 = value["insert"];
      if (!(value3 === "boundary" || value3 === "visible")) report(issues, [...path, "insert"], "must be one of \"boundary\", \"visible\"");
    }
    if (Object.hasOwn(value, "name")) {
      const value4 = value["name"];
      if (!(typeof value4 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "type")) {
      const value5 = value["type"];
      if (!(typeof value5 === "string")) report(issues, [...path, "type"], "must be a string");
    }
  }
  return issues.length === count;
}
export const ListSpec = standard(checkListSpec, { "$ref":"#/$defs/ListSpec", $defs: { "ListSpec": $def_ListSpec } });

export type LoadingSpec = { readonly "kind": "value" | "continue"; readonly "list"?: { readonly "count": number; readonly "depth": number } };
function checkLoadingSpec(value: unknown, path: Path, issues: Issues): value is LoadingSpec {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (Object.hasOwn(value, "kind")) {
      const value1 = value["kind"];
      if (!(value1 === "value" || value1 === "continue")) report(issues, [...path, "kind"], "must be one of \"value\", \"continue\"");
    }
    if (Object.hasOwn(value, "list")) {
      const value2 = value["list"];
      if (!isJsonObject(value2)) report(issues, [...path, "list"], "must be an object");
      if (isJsonObject(value2)) {
        if (!Object.hasOwn(value2, "depth")) report(issues, [...path, "list"], "must have the property \"depth\"");
        if (!Object.hasOwn(value2, "count")) report(issues, [...path, "list"], "must have the property \"count\"");
        if (Object.hasOwn(value2, "count")) {
          const value3 = value2["count"];
          if (!Number.isInteger(value3)) report(issues, [...path, "list", "count"], "must be an integer");
        }
        if (Object.hasOwn(value2, "depth")) {
          const value4 = value2["depth"];
          if (!Number.isInteger(value4)) report(issues, [...path, "list", "depth"], "must be an integer");
          if (typeof value4 === "number") {
            if (value4 < 0) report(issues, [...path, "list", "depth"], "must be at least 0");
          }
        }
      }
    }
  }
  return issues.length === count;
}
export const LoadingSpec = standard(checkLoadingSpec, { "$ref":"#/$defs/LoadingSpec", $defs: { "LoadingSpec": $def_LoadingSpec } });

export type ManifestError = { readonly "_tag": "ManifestError"; readonly "code": string; readonly "message": string };
function checkManifestError(value: unknown, path: Path, issues: Issues): value is ManifestError {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["ManifestError"])) report(issues, [...path, "_tag"], "must be \"ManifestError\"");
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
export const ManifestError = standard(checkManifestError, { "$ref":"#/$defs/ManifestError", $defs: { "ManifestError": $def_ManifestError } });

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

export type NotFound = { readonly "_tag": "NotFound"; readonly "available": ReadonlyArray<string>; readonly "kind": "document" | "fragment" | "type"; readonly "name": string };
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
      if (!(value5 === "document" || value5 === "fragment" || value5 === "type")) report(issues, [...path, "kind"], "must be one of \"document\", \"fragment\", \"type\"");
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

export type OperationsDiffSummary = { readonly "added": number; readonly "changed": number; readonly "regressions": number; readonly "removed": number; readonly "renamed": number; readonly "unbounded": number; readonly "unchanged": number };
function checkOperationsDiffSummary(value: unknown, path: Path, issues: Issues): value is OperationsDiffSummary {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "added")) report(issues, path, "must have the property \"added\"");
    if (!Object.hasOwn(value, "removed")) report(issues, path, "must have the property \"removed\"");
    if (!Object.hasOwn(value, "changed")) report(issues, path, "must have the property \"changed\"");
    if (!Object.hasOwn(value, "unchanged")) report(issues, path, "must have the property \"unchanged\"");
    if (!Object.hasOwn(value, "renamed")) report(issues, path, "must have the property \"renamed\"");
    if (!Object.hasOwn(value, "regressions")) report(issues, path, "must have the property \"regressions\"");
    if (!Object.hasOwn(value, "unbounded")) report(issues, path, "must have the property \"unbounded\"");
    if (Object.hasOwn(value, "added")) {
      const value1 = value["added"];
      if (!Number.isInteger(value1)) report(issues, [...path, "added"], "must be an integer");
      if (typeof value1 === "number") {
        if (value1 < 0) report(issues, [...path, "added"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "changed")) {
      const value2 = value["changed"];
      if (!Number.isInteger(value2)) report(issues, [...path, "changed"], "must be an integer");
      if (typeof value2 === "number") {
        if (value2 < 0) report(issues, [...path, "changed"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "regressions")) {
      const value3 = value["regressions"];
      if (!Number.isInteger(value3)) report(issues, [...path, "regressions"], "must be an integer");
      if (typeof value3 === "number") {
        if (value3 < 0) report(issues, [...path, "regressions"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "removed")) {
      const value4 = value["removed"];
      if (!Number.isInteger(value4)) report(issues, [...path, "removed"], "must be an integer");
      if (typeof value4 === "number") {
        if (value4 < 0) report(issues, [...path, "removed"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "renamed")) {
      const value5 = value["renamed"];
      if (!Number.isInteger(value5)) report(issues, [...path, "renamed"], "must be an integer");
      if (typeof value5 === "number") {
        if (value5 < 0) report(issues, [...path, "renamed"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "unbounded")) {
      const value6 = value["unbounded"];
      if (!Number.isInteger(value6)) report(issues, [...path, "unbounded"], "must be an integer");
      if (typeof value6 === "number") {
        if (value6 < 0) report(issues, [...path, "unbounded"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "unchanged")) {
      const value7 = value["unchanged"];
      if (!Number.isInteger(value7)) report(issues, [...path, "unchanged"], "must be an integer");
      if (typeof value7 === "number") {
        if (value7 < 0) report(issues, [...path, "unchanged"], "must be at least 0");
      }
    }
    for (const key8 of Object.keys(value)) {
      if (!(["added","changed","regressions","removed","renamed","unbounded","unchanged"].includes(key8))) {
        report(issues, [...path, key8], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const OperationsDiffSummary = standard(checkOperationsDiffSummary, { "$ref":"#/$defs/OperationsDiffSummary", $defs: { "OperationsDiffSummary": $def_OperationsDiffSummary } });

export type PaginationSpec = { readonly "cursorType"?: string; readonly "direction": "forward" | "backward" | "both"; readonly "embedded": boolean; readonly "method": "cursor" | "offset"; readonly "mode": "SinglePage" | "Infinite"; readonly "pageSize": number; readonly "paginated": boolean; readonly "path": ReadonlyArray<string>; readonly "supportsBackward": boolean; readonly "supportsForward": boolean; readonly "targetType": string };
function checkPaginationSpec(value: unknown, path: Path, issues: Issues): value is PaginationSpec {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "path")) report(issues, path, "must have the property \"path\"");
    if (!Object.hasOwn(value, "method")) report(issues, path, "must have the property \"method\"");
    if (!Object.hasOwn(value, "mode")) report(issues, path, "must have the property \"mode\"");
    if (!Object.hasOwn(value, "pageSize")) report(issues, path, "must have the property \"pageSize\"");
    if (!Object.hasOwn(value, "embedded")) report(issues, path, "must have the property \"embedded\"");
    if (!Object.hasOwn(value, "targetType")) report(issues, path, "must have the property \"targetType\"");
    if (!Object.hasOwn(value, "paginated")) report(issues, path, "must have the property \"paginated\"");
    if (!Object.hasOwn(value, "direction")) report(issues, path, "must have the property \"direction\"");
    if (!Object.hasOwn(value, "supportsForward")) report(issues, path, "must have the property \"supportsForward\"");
    if (!Object.hasOwn(value, "supportsBackward")) report(issues, path, "must have the property \"supportsBackward\"");
    if (Object.hasOwn(value, "cursorType")) {
      const value1 = value["cursorType"];
      if (!(typeof value1 === "string")) report(issues, [...path, "cursorType"], "must be a string");
    }
    if (Object.hasOwn(value, "direction")) {
      const value2 = value["direction"];
      if (!(value2 === "forward" || value2 === "backward" || value2 === "both")) report(issues, [...path, "direction"], "must be one of \"forward\", \"backward\", \"both\"");
    }
    if (Object.hasOwn(value, "embedded")) {
      const value3 = value["embedded"];
      if (!(typeof value3 === "boolean")) report(issues, [...path, "embedded"], "must be a boolean");
    }
    if (Object.hasOwn(value, "method")) {
      const value4 = value["method"];
      if (!(value4 === "cursor" || value4 === "offset")) report(issues, [...path, "method"], "must be one of \"cursor\", \"offset\"");
    }
    if (Object.hasOwn(value, "mode")) {
      const value5 = value["mode"];
      if (!(value5 === "SinglePage" || value5 === "Infinite")) report(issues, [...path, "mode"], "must be one of \"SinglePage\", \"Infinite\"");
    }
    if (Object.hasOwn(value, "pageSize")) {
      const value6 = value["pageSize"];
      if (!Number.isInteger(value6)) report(issues, [...path, "pageSize"], "must be an integer");
    }
    if (Object.hasOwn(value, "paginated")) {
      const value7 = value["paginated"];
      if (!(typeof value7 === "boolean")) report(issues, [...path, "paginated"], "must be a boolean");
    }
    if (Object.hasOwn(value, "path")) {
      const value8 = value["path"];
      if (!Array.isArray(value8)) report(issues, [...path, "path"], "must be an array");
      if (Array.isArray(value8)) {
        for (const [index9, item10] of value8.entries()) {
          if (!(typeof item10 === "string")) report(issues, [...path, "path", index9], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "supportsBackward")) {
      const value11 = value["supportsBackward"];
      if (!(typeof value11 === "boolean")) report(issues, [...path, "supportsBackward"], "must be a boolean");
    }
    if (Object.hasOwn(value, "supportsForward")) {
      const value12 = value["supportsForward"];
      if (!(typeof value12 === "boolean")) report(issues, [...path, "supportsForward"], "must be a boolean");
    }
    if (Object.hasOwn(value, "targetType")) {
      const value13 = value["targetType"];
      if (!(typeof value13 === "string")) report(issues, [...path, "targetType"], "must be a string");
    }
  }
  return issues.length === count;
}
export const PaginationSpec = standard(checkPaginationSpec, { "$ref":"#/$defs/PaginationSpec", $defs: { "PaginationSpec": $def_PaginationSpec } });

export type RefetchSpec = { readonly "direction": "forward" | "backward" | "both"; readonly "embedded": boolean; readonly "method": "cursor" | "offset"; readonly "mode": "SinglePage" | "Infinite"; readonly "pageSize": number; readonly "paginated": boolean; readonly "path": ReadonlyArray<string>; readonly "targetType": string };
function checkRefetchSpec(value: unknown, path: Path, issues: Issues): value is RefetchSpec {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "path")) report(issues, path, "must have the property \"path\"");
    if (!Object.hasOwn(value, "method")) report(issues, path, "must have the property \"method\"");
    if (!Object.hasOwn(value, "mode")) report(issues, path, "must have the property \"mode\"");
    if (!Object.hasOwn(value, "pageSize")) report(issues, path, "must have the property \"pageSize\"");
    if (!Object.hasOwn(value, "embedded")) report(issues, path, "must have the property \"embedded\"");
    if (!Object.hasOwn(value, "targetType")) report(issues, path, "must have the property \"targetType\"");
    if (!Object.hasOwn(value, "paginated")) report(issues, path, "must have the property \"paginated\"");
    if (!Object.hasOwn(value, "direction")) report(issues, path, "must have the property \"direction\"");
    if (Object.hasOwn(value, "direction")) {
      const value1 = value["direction"];
      if (!(value1 === "forward" || value1 === "backward" || value1 === "both")) report(issues, [...path, "direction"], "must be one of \"forward\", \"backward\", \"both\"");
    }
    if (Object.hasOwn(value, "embedded")) {
      const value2 = value["embedded"];
      if (!(typeof value2 === "boolean")) report(issues, [...path, "embedded"], "must be a boolean");
    }
    if (Object.hasOwn(value, "method")) {
      const value3 = value["method"];
      if (!(value3 === "cursor" || value3 === "offset")) report(issues, [...path, "method"], "must be one of \"cursor\", \"offset\"");
    }
    if (Object.hasOwn(value, "mode")) {
      const value4 = value["mode"];
      if (!(value4 === "SinglePage" || value4 === "Infinite")) report(issues, [...path, "mode"], "must be one of \"SinglePage\", \"Infinite\"");
    }
    if (Object.hasOwn(value, "pageSize")) {
      const value5 = value["pageSize"];
      if (!Number.isInteger(value5)) report(issues, [...path, "pageSize"], "must be an integer");
    }
    if (Object.hasOwn(value, "paginated")) {
      const value6 = value["paginated"];
      if (!(typeof value6 === "boolean")) report(issues, [...path, "paginated"], "must be a boolean");
    }
    if (Object.hasOwn(value, "path")) {
      const value7 = value["path"];
      if (!Array.isArray(value7)) report(issues, [...path, "path"], "must be an array");
      if (Array.isArray(value7)) {
        for (const [index8, item9] of value7.entries()) {
          if (!(typeof item9 === "string")) report(issues, [...path, "path", index8], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "targetType")) {
      const value10 = value["targetType"];
      if (!(typeof value10 === "string")) report(issues, [...path, "targetType"], "must be a string");
    }
  }
  return issues.length === count;
}
export const RefetchSpec = standard(checkRefetchSpec, { "$ref":"#/$defs/RefetchSpec", $defs: { "RefetchSpec": $def_RefetchSpec } });

export type RootFieldOverlap = { readonly "canonicalArgs": string; readonly "client"?: string; readonly "equality": "exact" | "conditional"; readonly "field": string; readonly "operations": ReadonlyArray<RootFieldSelectionSite> };
function checkRootFieldOverlap(value: unknown, path: Path, issues: Issues): value is RootFieldOverlap {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "field")) report(issues, path, "must have the property \"field\"");
    if (!Object.hasOwn(value, "equality")) report(issues, path, "must have the property \"equality\"");
    if (!Object.hasOwn(value, "canonicalArgs")) report(issues, path, "must have the property \"canonicalArgs\"");
    if (!Object.hasOwn(value, "operations")) report(issues, path, "must have the property \"operations\"");
    if (Object.hasOwn(value, "canonicalArgs")) {
      const value1 = value["canonicalArgs"];
      if (!(typeof value1 === "string")) report(issues, [...path, "canonicalArgs"], "must be a string");
    }
    if (Object.hasOwn(value, "client")) {
      const value2 = value["client"];
      if (!(typeof value2 === "string")) report(issues, [...path, "client"], "must be a string");
    }
    if (Object.hasOwn(value, "equality")) {
      const value3 = value["equality"];
      if (!(value3 === "exact" || value3 === "conditional")) report(issues, [...path, "equality"], "must be one of \"exact\", \"conditional\"");
    }
    if (Object.hasOwn(value, "field")) {
      const value4 = value["field"];
      if (!(typeof value4 === "string")) report(issues, [...path, "field"], "must be a string");
    }
    if (Object.hasOwn(value, "operations")) {
      const value5 = value["operations"];
      if (!Array.isArray(value5)) report(issues, [...path, "operations"], "must be an array");
      if (Array.isArray(value5)) {
        for (const [index6, item7] of value5.entries()) {
          checkRootFieldSelectionSite(item7, [...path, "operations", index6], issues);
        }
      }
    }
    for (const key8 of Object.keys(value)) {
      if (!(["canonicalArgs","client","equality","field","operations"].includes(key8))) {
        report(issues, [...path, key8], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const RootFieldOverlap = standard(checkRootFieldOverlap, { "$ref":"#/$defs/RootFieldOverlap", $defs: { "RootFieldOverlap": $def_RootFieldOverlap, "RootFieldSelectionSite": $def_RootFieldSelectionSite } });

export type RootFieldSelectionSite = { readonly "alias"?: string; readonly "args": string; readonly "column": number; readonly "file": string; readonly "hasVariables": boolean; readonly "line": number; readonly "operation": string };
function checkRootFieldSelectionSite(value: unknown, path: Path, issues: Issues): value is RootFieldSelectionSite {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "operation")) report(issues, path, "must have the property \"operation\"");
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "line")) report(issues, path, "must have the property \"line\"");
    if (!Object.hasOwn(value, "column")) report(issues, path, "must have the property \"column\"");
    if (!Object.hasOwn(value, "args")) report(issues, path, "must have the property \"args\"");
    if (!Object.hasOwn(value, "hasVariables")) report(issues, path, "must have the property \"hasVariables\"");
    if (Object.hasOwn(value, "alias")) {
      const value1 = value["alias"];
      if (!(typeof value1 === "string")) report(issues, [...path, "alias"], "must be a string");
    }
    if (Object.hasOwn(value, "args")) {
      const value2 = value["args"];
      if (!(typeof value2 === "string")) report(issues, [...path, "args"], "must be a string");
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
    if (Object.hasOwn(value, "hasVariables")) {
      const value5 = value["hasVariables"];
      if (!(typeof value5 === "boolean")) report(issues, [...path, "hasVariables"], "must be a boolean");
    }
    if (Object.hasOwn(value, "line")) {
      const value6 = value["line"];
      if (!Number.isInteger(value6)) report(issues, [...path, "line"], "must be an integer");
      if (typeof value6 === "number") {
        if (value6 < 1) report(issues, [...path, "line"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "operation")) {
      const value7 = value["operation"];
      if (!(typeof value7 === "string")) report(issues, [...path, "operation"], "must be a string");
    }
    for (const key8 of Object.keys(value)) {
      if (!(["alias","args","column","file","hasVariables","line","operation"].includes(key8))) {
        report(issues, [...path, key8], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const RootFieldSelectionSite = standard(checkRootFieldSelectionSite, { "$ref":"#/$defs/RootFieldSelectionSite", $defs: { "RootFieldSelectionSite": $def_RootFieldSelectionSite } });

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

export type SkippedFragment = { readonly "file": string; readonly "fragment": string; readonly "owner": string; readonly "reason": string };
function checkSkippedFragment(value: unknown, path: Path, issues: Issues): value is SkippedFragment {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "fragment")) report(issues, path, "must have the property \"fragment\"");
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "owner")) report(issues, path, "must have the property \"owner\"");
    if (!Object.hasOwn(value, "reason")) report(issues, path, "must have the property \"reason\"");
    if (Object.hasOwn(value, "file")) {
      const value1 = value["file"];
      if (!(typeof value1 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "fragment")) {
      const value2 = value["fragment"];
      if (!(typeof value2 === "string")) report(issues, [...path, "fragment"], "must be a string");
    }
    if (Object.hasOwn(value, "owner")) {
      const value3 = value["owner"];
      if (!(typeof value3 === "string")) report(issues, [...path, "owner"], "must be a string");
    }
    if (Object.hasOwn(value, "reason")) {
      const value4 = value["reason"];
      if (!(typeof value4 === "string")) report(issues, [...path, "reason"], "must be a string");
    }
    for (const key5 of Object.keys(value)) {
      if (!(["file","fragment","owner","reason"].includes(key5))) {
        report(issues, [...path, key5], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const SkippedFragment = standard(checkSkippedFragment, { "$ref":"#/$defs/SkippedFragment", $defs: { "SkippedFragment": $def_SkippedFragment } });

export type TsDiagnostic = { readonly "category": "error" | "warning" | "suggestion" | "message"; readonly "code": number; readonly "column"?: number; readonly "file"?: string; readonly "line"?: number; readonly "message": string; readonly "project"?: string; readonly "source": string };
function checkTsDiagnostic(value: unknown, path: Path, issues: Issues): value is TsDiagnostic {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "category")) report(issues, path, "must have the property \"category\"");
    if (!Object.hasOwn(value, "source")) report(issues, path, "must have the property \"source\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (Object.hasOwn(value, "category")) {
      const value1 = value["category"];
      if (!(value1 === "error" || value1 === "warning" || value1 === "suggestion" || value1 === "message")) report(issues, [...path, "category"], "must be one of \"error\", \"warning\", \"suggestion\", \"message\"");
    }
    if (Object.hasOwn(value, "code")) {
      const value2 = value["code"];
      if (!Number.isInteger(value2)) report(issues, [...path, "code"], "must be an integer");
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
    if (Object.hasOwn(value, "line")) {
      const value5 = value["line"];
      if (!Number.isInteger(value5)) report(issues, [...path, "line"], "must be an integer");
      if (typeof value5 === "number") {
        if (value5 < 1) report(issues, [...path, "line"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "message")) {
      const value6 = value["message"];
      if (!(typeof value6 === "string")) report(issues, [...path, "message"], "must be a string");
    }
    if (Object.hasOwn(value, "project")) {
      const value7 = value["project"];
      if (!(typeof value7 === "string")) report(issues, [...path, "project"], "must be a string");
    }
    if (Object.hasOwn(value, "source")) {
      const value8 = value["source"];
      if (!(typeof value8 === "string")) report(issues, [...path, "source"], "must be a string");
    }
    for (const key9 of Object.keys(value)) {
      if (!(["category","code","column","file","line","message","project","source"].includes(key9))) {
        report(issues, [...path, key9], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const TsDiagnostic = standard(checkTsDiagnostic, { "$ref":"#/$defs/TsDiagnostic", $defs: { "TsDiagnostic": $def_TsDiagnostic } });

export type TypeScriptUnavailable = { readonly "_tag": "TypeScriptUnavailable"; readonly "code": string; readonly "message": string };
function checkTypeScriptUnavailable(value: unknown, path: Path, issues: Issues): value is TypeScriptUnavailable {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "_tag")) report(issues, path, "must have the property \"_tag\"");
    if (!Object.hasOwn(value, "code")) report(issues, path, "must have the property \"code\"");
    if (!Object.hasOwn(value, "message")) report(issues, path, "must have the property \"message\"");
    if (Object.hasOwn(value, "_tag")) {
      const value1 = value["_tag"];
      if (!equalsOneOf(value1, ["TypeScriptUnavailable"])) report(issues, [...path, "_tag"], "must be \"TypeScriptUnavailable\"");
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
export const TypeScriptUnavailable = standard(checkTypeScriptUnavailable, { "$ref":"#/$defs/TypeScriptUnavailable", $defs: { "TypeScriptUnavailable": $def_TypeScriptUnavailable } });

export type UnreadFieldsSummary = { readonly "enabled": boolean; readonly "fragmentsAnalyzed": number; readonly "fragmentsSkipped": number; readonly "skipReason"?: string; readonly "skipped": boolean; readonly "skippedFragments"?: ReadonlyArray<SkippedFragment>; readonly "suppressed": number; readonly "warnings": number };
function checkUnreadFieldsSummary(value: unknown, path: Path, issues: Issues): value is UnreadFieldsSummary {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "enabled")) report(issues, path, "must have the property \"enabled\"");
    if (!Object.hasOwn(value, "skipped")) report(issues, path, "must have the property \"skipped\"");
    if (!Object.hasOwn(value, "fragmentsAnalyzed")) report(issues, path, "must have the property \"fragmentsAnalyzed\"");
    if (!Object.hasOwn(value, "fragmentsSkipped")) report(issues, path, "must have the property \"fragmentsSkipped\"");
    if (!Object.hasOwn(value, "warnings")) report(issues, path, "must have the property \"warnings\"");
    if (!Object.hasOwn(value, "suppressed")) report(issues, path, "must have the property \"suppressed\"");
    if (Object.hasOwn(value, "enabled")) {
      const value1 = value["enabled"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "enabled"], "must be a boolean");
    }
    if (Object.hasOwn(value, "fragmentsAnalyzed")) {
      const value2 = value["fragmentsAnalyzed"];
      if (!Number.isInteger(value2)) report(issues, [...path, "fragmentsAnalyzed"], "must be an integer");
      if (typeof value2 === "number") {
        if (value2 < 0) report(issues, [...path, "fragmentsAnalyzed"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "fragmentsSkipped")) {
      const value3 = value["fragmentsSkipped"];
      if (!Number.isInteger(value3)) report(issues, [...path, "fragmentsSkipped"], "must be an integer");
      if (typeof value3 === "number") {
        if (value3 < 0) report(issues, [...path, "fragmentsSkipped"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "skipReason")) {
      const value4 = value["skipReason"];
      if (!(typeof value4 === "string")) report(issues, [...path, "skipReason"], "must be a string");
    }
    if (Object.hasOwn(value, "skipped")) {
      const value5 = value["skipped"];
      if (!(typeof value5 === "boolean")) report(issues, [...path, "skipped"], "must be a boolean");
    }
    if (Object.hasOwn(value, "skippedFragments")) {
      const value6 = value["skippedFragments"];
      if (!Array.isArray(value6)) report(issues, [...path, "skippedFragments"], "must be an array");
      if (Array.isArray(value6)) {
        for (const [index7, item8] of value6.entries()) {
          checkSkippedFragment(item8, [...path, "skippedFragments", index7], issues);
        }
      }
    }
    if (Object.hasOwn(value, "suppressed")) {
      const value9 = value["suppressed"];
      if (!Number.isInteger(value9)) report(issues, [...path, "suppressed"], "must be an integer");
      if (typeof value9 === "number") {
        if (value9 < 0) report(issues, [...path, "suppressed"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "warnings")) {
      const value10 = value["warnings"];
      if (!Number.isInteger(value10)) report(issues, [...path, "warnings"], "must be an integer");
      if (typeof value10 === "number") {
        if (value10 < 0) report(issues, [...path, "warnings"], "must be at least 0");
      }
    }
    for (const key11 of Object.keys(value)) {
      if (!(["enabled","fragmentsAnalyzed","fragmentsSkipped","skipReason","skipped","skippedFragments","suppressed","warnings"].includes(key11))) {
        report(issues, [...path, key11], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const UnreadFieldsSummary = standard(checkUnreadFieldsSummary, { "$ref":"#/$defs/UnreadFieldsSummary", $defs: { "SkippedFragment": $def_SkippedFragment, "UnreadFieldsSummary": $def_UnreadFieldsSummary } });

export type UsageEntry = { readonly "aliases": ReadonlyArray<string>; readonly "client"?: string; readonly "coordinate": string; readonly "deprecated": boolean; readonly "deprecationReason"?: string; readonly "memberKind": "field" | "inputField" | "enumValue" | "unionMember"; readonly "name": string; readonly "operations": ReadonlyArray<string>; readonly "parentKind": "object" | "interface" | "union" | "enum" | "input"; readonly "parentType": string; readonly "sites": ReadonlyArray<UsageSite>; readonly "type": string; readonly "used": boolean };
function checkUsageEntry(value: unknown, path: Path, issues: Issues): value is UsageEntry {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "coordinate")) report(issues, path, "must have the property \"coordinate\"");
    if (!Object.hasOwn(value, "parentType")) report(issues, path, "must have the property \"parentType\"");
    if (!Object.hasOwn(value, "parentKind")) report(issues, path, "must have the property \"parentKind\"");
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "memberKind")) report(issues, path, "must have the property \"memberKind\"");
    if (!Object.hasOwn(value, "type")) report(issues, path, "must have the property \"type\"");
    if (!Object.hasOwn(value, "deprecated")) report(issues, path, "must have the property \"deprecated\"");
    if (!Object.hasOwn(value, "used")) report(issues, path, "must have the property \"used\"");
    if (!Object.hasOwn(value, "aliases")) report(issues, path, "must have the property \"aliases\"");
    if (!Object.hasOwn(value, "operations")) report(issues, path, "must have the property \"operations\"");
    if (!Object.hasOwn(value, "sites")) report(issues, path, "must have the property \"sites\"");
    if (Object.hasOwn(value, "aliases")) {
      const value1 = value["aliases"];
      if (!Array.isArray(value1)) report(issues, [...path, "aliases"], "must be an array");
      if (Array.isArray(value1)) {
        for (const [index2, item3] of value1.entries()) {
          if (!(typeof item3 === "string")) report(issues, [...path, "aliases", index2], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "client")) {
      const value4 = value["client"];
      if (!(typeof value4 === "string")) report(issues, [...path, "client"], "must be a string");
    }
    if (Object.hasOwn(value, "coordinate")) {
      const value5 = value["coordinate"];
      if (!(typeof value5 === "string")) report(issues, [...path, "coordinate"], "must be a string");
    }
    if (Object.hasOwn(value, "deprecated")) {
      const value6 = value["deprecated"];
      if (!(typeof value6 === "boolean")) report(issues, [...path, "deprecated"], "must be a boolean");
    }
    if (Object.hasOwn(value, "deprecationReason")) {
      const value7 = value["deprecationReason"];
      if (!(typeof value7 === "string")) report(issues, [...path, "deprecationReason"], "must be a string");
    }
    if (Object.hasOwn(value, "memberKind")) {
      const value8 = value["memberKind"];
      if (!(value8 === "field" || value8 === "inputField" || value8 === "enumValue" || value8 === "unionMember")) report(issues, [...path, "memberKind"], "must be one of \"field\", \"inputField\", \"enumValue\", \"unionMember\"");
    }
    if (Object.hasOwn(value, "name")) {
      const value9 = value["name"];
      if (!(typeof value9 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "operations")) {
      const value10 = value["operations"];
      if (!Array.isArray(value10)) report(issues, [...path, "operations"], "must be an array");
      if (Array.isArray(value10)) {
        for (const [index11, item12] of value10.entries()) {
          if (!(typeof item12 === "string")) report(issues, [...path, "operations", index11], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "parentKind")) {
      const value13 = value["parentKind"];
      if (!(equalsOneOf(value13, ["object","interface","union","enum","input"]))) report(issues, [...path, "parentKind"], "must be one of \"object\", \"interface\", \"union\", \"enum\", \"input\"");
    }
    if (Object.hasOwn(value, "parentType")) {
      const value14 = value["parentType"];
      if (!(typeof value14 === "string")) report(issues, [...path, "parentType"], "must be a string");
    }
    if (Object.hasOwn(value, "sites")) {
      const value15 = value["sites"];
      if (!Array.isArray(value15)) report(issues, [...path, "sites"], "must be an array");
      if (Array.isArray(value15)) {
        for (const [index16, item17] of value15.entries()) {
          checkUsageSite(item17, [...path, "sites", index16], issues);
        }
      }
    }
    if (Object.hasOwn(value, "type")) {
      const value18 = value["type"];
      if (!(typeof value18 === "string")) report(issues, [...path, "type"], "must be a string");
    }
    if (Object.hasOwn(value, "used")) {
      const value19 = value["used"];
      if (!(typeof value19 === "boolean")) report(issues, [...path, "used"], "must be a boolean");
    }
    for (const key20 of Object.keys(value)) {
      if (!(["aliases","client","coordinate","deprecated","deprecationReason","memberKind","name","operations","parentKind","parentType","sites","type","used"].includes(key20))) {
        report(issues, [...path, key20], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const UsageEntry = standard(checkUsageEntry, { "$ref":"#/$defs/UsageEntry", $defs: { "ArtifactKind": $def_ArtifactKind, "UsageEntry": $def_UsageEntry, "UsageSite": $def_UsageSite } });

export type UsageSite = { readonly "alias"?: string; readonly "column": number; readonly "document": string; readonly "file": string; readonly "kind": ArtifactKind; readonly "line": number; readonly "operations": ReadonlyArray<string> };
function checkUsageSite(value: unknown, path: Path, issues: Issues): value is UsageSite {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "document")) report(issues, path, "must have the property \"document\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "file")) report(issues, path, "must have the property \"file\"");
    if (!Object.hasOwn(value, "line")) report(issues, path, "must have the property \"line\"");
    if (!Object.hasOwn(value, "column")) report(issues, path, "must have the property \"column\"");
    if (!Object.hasOwn(value, "operations")) report(issues, path, "must have the property \"operations\"");
    if (Object.hasOwn(value, "alias")) {
      const value1 = value["alias"];
      if (!(typeof value1 === "string")) report(issues, [...path, "alias"], "must be a string");
    }
    if (Object.hasOwn(value, "column")) {
      const value2 = value["column"];
      if (!Number.isInteger(value2)) report(issues, [...path, "column"], "must be an integer");
      if (typeof value2 === "number") {
        if (value2 < 1) report(issues, [...path, "column"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "document")) {
      const value3 = value["document"];
      if (!(typeof value3 === "string")) report(issues, [...path, "document"], "must be a string");
    }
    if (Object.hasOwn(value, "file")) {
      const value4 = value["file"];
      if (!(typeof value4 === "string")) report(issues, [...path, "file"], "must be a string");
    }
    if (Object.hasOwn(value, "kind")) {
      const value5 = value["kind"];
      checkArtifactKind(value5, [...path, "kind"], issues);
    }
    if (Object.hasOwn(value, "line")) {
      const value6 = value["line"];
      if (!Number.isInteger(value6)) report(issues, [...path, "line"], "must be an integer");
      if (typeof value6 === "number") {
        if (value6 < 1) report(issues, [...path, "line"], "must be at least 1");
      }
    }
    if (Object.hasOwn(value, "operations")) {
      const value7 = value["operations"];
      if (!Array.isArray(value7)) report(issues, [...path, "operations"], "must be an array");
      if (Array.isArray(value7)) {
        for (const [index8, item9] of value7.entries()) {
          if (!(typeof item9 === "string")) report(issues, [...path, "operations", index8], "must be a string");
        }
      }
    }
    for (const key10 of Object.keys(value)) {
      if (!(["alias","column","document","file","kind","line","operations"].includes(key10))) {
        report(issues, [...path, key10], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const UsageSite = standard(checkUsageSite, { "$ref":"#/$defs/UsageSite", $defs: { "ArtifactKind": $def_ArtifactKind, "UsageSite": $def_UsageSite } });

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
export const DocumentExplainOutput = standard(checkDocumentExplainOutput, { "additionalProperties":false,"properties":{"client":{"type":"string"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"document":{"$ref":"#/$defs/DocumentExplanation"}},"required":["document","diagnostics"],"type":"object", $defs: { "ArtifactKind": $def_ArtifactKind, "CardinalityBound": $def_CardinalityBound, "CardinalityEntry": $def_CardinalityEntry, "Diagnostic": $def_Diagnostic, "DocumentCardinality": $def_DocumentCardinality, "DocumentExplanation": $def_DocumentExplanation, "ExplainKey": $def_ExplainKey, "ExplainList": $def_ExplainList, "ExplainSelection": $def_ExplainSelection, "ExplainVariable": $def_ExplainVariable, "GraphQLValue": $def_GraphQLValue, "ListSpec": $def_ListSpec, "LoadingSpec": $def_LoadingSpec, "PaginationSpec": $def_PaginationSpec, "RefetchSpec": $def_RefetchSpec } });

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

export type DocumentFixtureInput = { readonly "client"?: string; readonly "config"?: string; readonly "fragment"?: boolean; readonly "name": string; readonly "seed"?: number; readonly "type"?: string };
function checkDocumentFixtureInput(value: unknown, path: Path, issues: Issues): value is DocumentFixtureInput {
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
    if (Object.hasOwn(value, "seed")) {
      const value5 = value["seed"];
      if (!Number.isInteger(value5)) report(issues, [...path, "seed"], "must be an integer");
      if (typeof value5 === "number") {
        if (value5 < 0) report(issues, [...path, "seed"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "type")) {
      const value6 = value["type"];
      if (!(typeof value6 === "string")) report(issues, [...path, "type"], "must be a string");
      if (typeof value6 === "string") {
        if (Array.from(value6).length < 1) report(issues, [...path, "type"], "must have at least 1 characters");
      }
    }
    for (const key7 of Object.keys(value)) {
      if (!(["client","config","fragment","name","seed","type"].includes(key7))) {
        report(issues, [...path, key7], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const DocumentFixtureInput = standard(checkDocumentFixtureInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"fragment":{"description":"Resolve only fragment definitions matching name.","type":"boolean"},"name":{"description":"Operation or fragment name to generate a fixture for.","minLength":1,"type":"string"},"seed":{"description":"Deterministic PRNG seed (defaults to 1).","minimum":0,"type":"integer"},"type":{"description":"Concrete object type name to pick for abstract union or interface selections.","minLength":1,"type":"string"}},"required":["name"],"type":"object"});

export type DocumentFixtureOutput = { readonly "client"?: string; readonly "customScalars": ReadonlyArray<CustomScalarFixture>; readonly "data": JsonObject; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "kind": ArtifactKind; readonly "name": string; readonly "rootType": string; readonly "seed": number; readonly "selectedTypes": { readonly [key: string]: string }; readonly "variables"?: JsonObject };
function checkDocumentFixtureOutput(value: unknown, path: Path, issues: Issues): value is DocumentFixtureOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "name")) report(issues, path, "must have the property \"name\"");
    if (!Object.hasOwn(value, "kind")) report(issues, path, "must have the property \"kind\"");
    if (!Object.hasOwn(value, "rootType")) report(issues, path, "must have the property \"rootType\"");
    if (!Object.hasOwn(value, "seed")) report(issues, path, "must have the property \"seed\"");
    if (!Object.hasOwn(value, "data")) report(issues, path, "must have the property \"data\"");
    if (!Object.hasOwn(value, "customScalars")) report(issues, path, "must have the property \"customScalars\"");
    if (!Object.hasOwn(value, "selectedTypes")) report(issues, path, "must have the property \"selectedTypes\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "client")) {
      const value1 = value["client"];
      if (!(typeof value1 === "string")) report(issues, [...path, "client"], "must be a string");
    }
    if (Object.hasOwn(value, "customScalars")) {
      const value2 = value["customScalars"];
      if (!Array.isArray(value2)) report(issues, [...path, "customScalars"], "must be an array");
      if (Array.isArray(value2)) {
        for (const [index3, item4] of value2.entries()) {
          checkCustomScalarFixture(item4, [...path, "customScalars", index3], issues);
        }
      }
    }
    if (Object.hasOwn(value, "data")) {
      const value5 = value["data"];
      if (!isJsonObject(value5)) report(issues, [...path, "data"], "must be an object");
    }
    if (Object.hasOwn(value, "diagnostics")) {
      const value6 = value["diagnostics"];
      if (!Array.isArray(value6)) report(issues, [...path, "diagnostics"], "must be an array");
      if (Array.isArray(value6)) {
        for (const [index7, item8] of value6.entries()) {
          checkDiagnostic(item8, [...path, "diagnostics", index7], issues);
        }
      }
    }
    if (Object.hasOwn(value, "kind")) {
      const value9 = value["kind"];
      checkArtifactKind(value9, [...path, "kind"], issues);
    }
    if (Object.hasOwn(value, "name")) {
      const value10 = value["name"];
      if (!(typeof value10 === "string")) report(issues, [...path, "name"], "must be a string");
    }
    if (Object.hasOwn(value, "rootType")) {
      const value11 = value["rootType"];
      if (!(typeof value11 === "string")) report(issues, [...path, "rootType"], "must be a string");
    }
    if (Object.hasOwn(value, "seed")) {
      const value12 = value["seed"];
      if (!Number.isInteger(value12)) report(issues, [...path, "seed"], "must be an integer");
      if (typeof value12 === "number") {
        if (value12 < 0) report(issues, [...path, "seed"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "selectedTypes")) {
      const value13 = value["selectedTypes"];
      if (!isJsonObject(value13)) report(issues, [...path, "selectedTypes"], "must be an object");
      if (isJsonObject(value13)) {
        for (const [key14, value15] of Object.entries(value13)) {
          if (!(typeof value15 === "string")) report(issues, [...path, "selectedTypes", key14], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "variables")) {
      const value16 = value["variables"];
      if (!isJsonObject(value16)) report(issues, [...path, "variables"], "must be an object");
    }
    for (const key17 of Object.keys(value)) {
      if (!(["client","customScalars","data","diagnostics","kind","name","rootType","seed","selectedTypes","variables"].includes(key17))) {
        report(issues, [...path, key17], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const DocumentFixtureOutput = standard(checkDocumentFixtureOutput, { "additionalProperties":false,"properties":{"client":{"type":"string"},"customScalars":{"items":{"$ref":"#/$defs/CustomScalarFixture"},"type":"array"},"data":{"additionalProperties":true,"type":"object"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"kind":{"$ref":"#/$defs/ArtifactKind"},"name":{"type":"string"},"rootType":{"type":"string"},"seed":{"minimum":0,"type":"integer"},"selectedTypes":{"additionalProperties":{"type":"string"},"type":"object"},"variables":{"additionalProperties":true,"type":"object"}},"required":["name","kind","rootType","seed","data","customScalars","selectedTypes","diagnostics"],"type":"object", $defs: { "ArtifactKind": $def_ArtifactKind, "CustomScalarFixture": $def_CustomScalarFixture, "Diagnostic": $def_Diagnostic } });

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

export type OperationsDiffInput = { readonly "base"?: string; readonly "client"?: string; readonly "config"?: string; readonly "failOn"?: "none" | "regression" | "unbounded" | "removed" | "any"; readonly "markdown"?: boolean };
function checkOperationsDiffInput(value: unknown, path: Path, issues: Issues): value is OperationsDiffInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (Object.hasOwn(value, "base")) {
      const value1 = value["base"];
      if (!(typeof value1 === "string")) report(issues, [...path, "base"], "must be a string");
      if (typeof value1 === "string") {
        if (Array.from(value1).length < 1) report(issues, [...path, "base"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "client")) {
      const value2 = value["client"];
      if (!(typeof value2 === "string")) report(issues, [...path, "client"], "must be a string");
      if (typeof value2 === "string") {
        if (Array.from(value2).length < 1) report(issues, [...path, "client"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "config")) {
      const value3 = value["config"];
      if (!(typeof value3 === "string")) report(issues, [...path, "config"], "must be a string");
      if (typeof value3 === "string") {
        if (Array.from(value3).length < 1) report(issues, [...path, "config"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "failOn")) {
      const value4 = value["failOn"];
      if (!(equalsOneOf(value4, ["none","regression","unbounded","removed","any"]))) report(issues, [...path, "failOn"], "must be one of \"none\", \"regression\", \"unbounded\", \"removed\", \"any\"");
    }
    if (Object.hasOwn(value, "markdown")) {
      const value5 = value["markdown"];
      if (!(typeof value5 === "boolean")) report(issues, [...path, "markdown"], "must be a boolean");
    }
    for (const key6 of Object.keys(value)) {
      if (!(["base","client","config","failOn","markdown"].includes(key6))) {
        report(issues, [...path, key6], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const OperationsDiffInput = standard(checkOperationsDiffInput, {"additionalProperties":false,"properties":{"base":{"description":"Git ref to compare against (defaults to origin/main, main, origin/master, or master).","minLength":1,"type":"string"},"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"failOn":{"description":"Condition that returns an AcidCat negative verdict (exit 1). Defaults to none.","enum":["none","regression","unbounded","removed","any"]},"markdown":{"description":"Include a PR-comment-ready Markdown summary table.","type":"boolean"}},"type":"object"});

export type OperationsDiffOutput = { readonly "baseRef": string; readonly "baseSource": "persisted" | "compiled"; readonly "client"?: string; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "failOn": "none" | "regression" | "unbounded" | "removed" | "any"; readonly "markdown"?: string; readonly "mergeBase": string; readonly "ok": boolean; readonly "operations": ReadonlyArray<DiffOperationEntry>; readonly "summary": OperationsDiffSummary };
function checkOperationsDiffOutput(value: unknown, path: Path, issues: Issues): value is OperationsDiffOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "ok")) report(issues, path, "must have the property \"ok\"");
    if (!Object.hasOwn(value, "baseRef")) report(issues, path, "must have the property \"baseRef\"");
    if (!Object.hasOwn(value, "mergeBase")) report(issues, path, "must have the property \"mergeBase\"");
    if (!Object.hasOwn(value, "baseSource")) report(issues, path, "must have the property \"baseSource\"");
    if (!Object.hasOwn(value, "failOn")) report(issues, path, "must have the property \"failOn\"");
    if (!Object.hasOwn(value, "summary")) report(issues, path, "must have the property \"summary\"");
    if (!Object.hasOwn(value, "operations")) report(issues, path, "must have the property \"operations\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "baseRef")) {
      const value1 = value["baseRef"];
      if (!(typeof value1 === "string")) report(issues, [...path, "baseRef"], "must be a string");
    }
    if (Object.hasOwn(value, "baseSource")) {
      const value2 = value["baseSource"];
      if (!(value2 === "persisted" || value2 === "compiled")) report(issues, [...path, "baseSource"], "must be one of \"persisted\", \"compiled\"");
    }
    if (Object.hasOwn(value, "client")) {
      const value3 = value["client"];
      if (!(typeof value3 === "string")) report(issues, [...path, "client"], "must be a string");
    }
    if (Object.hasOwn(value, "diagnostics")) {
      const value4 = value["diagnostics"];
      if (!Array.isArray(value4)) report(issues, [...path, "diagnostics"], "must be an array");
      if (Array.isArray(value4)) {
        for (const [index5, item6] of value4.entries()) {
          checkDiagnostic(item6, [...path, "diagnostics", index5], issues);
        }
      }
    }
    if (Object.hasOwn(value, "failOn")) {
      const value7 = value["failOn"];
      if (!(equalsOneOf(value7, ["none","regression","unbounded","removed","any"]))) report(issues, [...path, "failOn"], "must be one of \"none\", \"regression\", \"unbounded\", \"removed\", \"any\"");
    }
    if (Object.hasOwn(value, "markdown")) {
      const value8 = value["markdown"];
      if (!(typeof value8 === "string")) report(issues, [...path, "markdown"], "must be a string");
    }
    if (Object.hasOwn(value, "mergeBase")) {
      const value9 = value["mergeBase"];
      if (!(typeof value9 === "string")) report(issues, [...path, "mergeBase"], "must be a string");
    }
    if (Object.hasOwn(value, "ok")) {
      const value10 = value["ok"];
      if (!(typeof value10 === "boolean")) report(issues, [...path, "ok"], "must be a boolean");
    }
    if (Object.hasOwn(value, "operations")) {
      const value11 = value["operations"];
      if (!Array.isArray(value11)) report(issues, [...path, "operations"], "must be an array");
      if (Array.isArray(value11)) {
        for (const [index12, item13] of value11.entries()) {
          checkDiffOperationEntry(item13, [...path, "operations", index12], issues);
        }
      }
    }
    if (Object.hasOwn(value, "summary")) {
      const value14 = value["summary"];
      checkOperationsDiffSummary(value14, [...path, "summary"], issues);
    }
    for (const key15 of Object.keys(value)) {
      if (!(["baseRef","baseSource","client","diagnostics","failOn","markdown","mergeBase","ok","operations","summary"].includes(key15))) {
        report(issues, [...path, key15], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const OperationsDiffOutput = standard(checkOperationsDiffOutput, { "additionalProperties":false,"properties":{"baseRef":{"type":"string"},"baseSource":{"enum":["persisted","compiled"]},"client":{"type":"string"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"failOn":{"enum":["none","regression","unbounded","removed","any"]},"markdown":{"type":"string"},"mergeBase":{"type":"string"},"ok":{"type":"boolean"},"operations":{"items":{"$ref":"#/$defs/DiffOperationEntry"},"type":"array"},"summary":{"$ref":"#/$defs/OperationsDiffSummary"}},"required":["ok","baseRef","mergeBase","baseSource","failOn","summary","operations","diagnostics"],"type":"object", $defs: { "ArtifactKind": $def_ArtifactKind, "CardinalityBound": $def_CardinalityBound, "CardinalityEntry": $def_CardinalityEntry, "Diagnostic": $def_Diagnostic, "DiffOperationEntry": $def_DiffOperationEntry, "DocumentCardinality": $def_DocumentCardinality, "OperationsDiffSummary": $def_OperationsDiffSummary } });

export type FailureGitError = GitError;
function checkFailureGitError(value: unknown, path: Path, issues: Issues): value is FailureGitError {
  const count = issues.length;
  checkGitError(value, path, issues);
  return issues.length === count;
}
export const FailureGitError = standard(checkFailureGitError, { "$ref":"#/$defs/GitError", $defs: { "GitError": $def_GitError } });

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

export type ProjectFixInput = { readonly "client"?: string; readonly "config"?: string; readonly "dryRun"?: boolean };
function checkProjectFixInput(value: unknown, path: Path, issues: Issues): value is ProjectFixInput {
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
    if (Object.hasOwn(value, "dryRun")) {
      const value3 = value["dryRun"];
      if (!(typeof value3 === "boolean")) report(issues, [...path, "dryRun"], "must be a boolean");
    }
    for (const key4 of Object.keys(value)) {
      if (!(["client","config","dryRun"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectFixInput = standard(checkProjectFixInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"dryRun":{"description":"Plan safe fixes and report edits without writing any files.","type":"boolean"}},"type":"object"});

export type ProjectFixOutput = { readonly "applied": ReadonlyArray<AppliedFix>; readonly "client"?: string; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "dryRun": boolean; readonly "filesChanged": ReadonlyArray<string> };
function checkProjectFixOutput(value: unknown, path: Path, issues: Issues): value is ProjectFixOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "dryRun")) report(issues, path, "must have the property \"dryRun\"");
    if (!Object.hasOwn(value, "applied")) report(issues, path, "must have the property \"applied\"");
    if (!Object.hasOwn(value, "filesChanged")) report(issues, path, "must have the property \"filesChanged\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "applied")) {
      const value1 = value["applied"];
      if (!Array.isArray(value1)) report(issues, [...path, "applied"], "must be an array");
      if (Array.isArray(value1)) {
        for (const [index2, item3] of value1.entries()) {
          checkAppliedFix(item3, [...path, "applied", index2], issues);
        }
      }
    }
    if (Object.hasOwn(value, "client")) {
      const value4 = value["client"];
      if (!(typeof value4 === "string")) report(issues, [...path, "client"], "must be a string");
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
    if (Object.hasOwn(value, "dryRun")) {
      const value8 = value["dryRun"];
      if (!(typeof value8 === "boolean")) report(issues, [...path, "dryRun"], "must be a boolean");
    }
    if (Object.hasOwn(value, "filesChanged")) {
      const value9 = value["filesChanged"];
      if (!Array.isArray(value9)) report(issues, [...path, "filesChanged"], "must be an array");
      if (Array.isArray(value9)) {
        for (const [index10, item11] of value9.entries()) {
          if (!(typeof item11 === "string")) report(issues, [...path, "filesChanged", index10], "must be a string");
        }
      }
    }
    for (const key12 of Object.keys(value)) {
      if (!(["applied","client","diagnostics","dryRun","filesChanged"].includes(key12))) {
        report(issues, [...path, key12], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectFixOutput = standard(checkProjectFixOutput, { "additionalProperties":false,"properties":{"applied":{"items":{"$ref":"#/$defs/AppliedFix"},"type":"array"},"client":{"type":"string"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"dryRun":{"type":"boolean"},"filesChanged":{"items":{"type":"string"},"type":"array"}},"required":["dryRun","applied","filesChanged","diagnostics"],"type":"object", $defs: { "AppliedFix": $def_AppliedFix, "Diagnostic": $def_Diagnostic, "FixEdit": $def_FixEdit } });

export type FailureFixConflictError = FixConflictError;
function checkFailureFixConflictError(value: unknown, path: Path, issues: Issues): value is FailureFixConflictError {
  const count = issues.length;
  checkFixConflictError(value, path, issues);
  return issues.length === count;
}
export const FailureFixConflictError = standard(checkFailureFixConflictError, { "$ref":"#/$defs/FixConflictError", $defs: { "FixConflictError": $def_FixConflictError } });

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

export type ProjectInspectInput = { readonly "capabilities"?: boolean; readonly "client"?: string; readonly "config"?: string };
function checkProjectInspectInput(value: unknown, path: Path, issues: Issues): value is ProjectInspectInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (Object.hasOwn(value, "capabilities")) {
      const value1 = value["capabilities"];
      if (!(typeof value1 === "boolean")) report(issues, [...path, "capabilities"], "must be a boolean");
    }
    if (Object.hasOwn(value, "client")) {
      const value2 = value["client"];
      if (!(typeof value2 === "string")) report(issues, [...path, "client"], "must be a string");
      if (typeof value2 === "string") {
        if (Array.from(value2).length < 1) report(issues, [...path, "client"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "config")) {
      const value3 = value["config"];
      if (!(typeof value3 === "string")) report(issues, [...path, "config"], "must be a string");
      if (typeof value3 === "string") {
        if (Array.from(value3).length < 1) report(issues, [...path, "config"], "must have at least 1 characters");
      }
    }
    for (const key4 of Object.keys(value)) {
      if (!(["capabilities","client","config"].includes(key4))) {
        report(issues, [...path, key4], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectInspectInput = standard(checkProjectInspectInput, {"additionalProperties":false,"properties":{"capabilities":{"description":"Report enabled and pruned FLAMME_CAP_* runtime capabilities with first-cause attribution.","type":"boolean"},"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"}},"type":"object"});

export type ProjectInspectOutput = { readonly "capabilities": ReadonlyArray<CapabilityInspectionEntry>; readonly "client"?: string; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "enabledCount": number; readonly "prunedCount": number; readonly "usesVirtualRuntime": boolean; readonly "virtualRuntimeFile"?: string };
function checkProjectInspectOutput(value: unknown, path: Path, issues: Issues): value is ProjectInspectOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "usesVirtualRuntime")) report(issues, path, "must have the property \"usesVirtualRuntime\"");
    if (!Object.hasOwn(value, "enabledCount")) report(issues, path, "must have the property \"enabledCount\"");
    if (!Object.hasOwn(value, "prunedCount")) report(issues, path, "must have the property \"prunedCount\"");
    if (!Object.hasOwn(value, "capabilities")) report(issues, path, "must have the property \"capabilities\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "capabilities")) {
      const value1 = value["capabilities"];
      if (!Array.isArray(value1)) report(issues, [...path, "capabilities"], "must be an array");
      if (Array.isArray(value1)) {
        for (const [index2, item3] of value1.entries()) {
          checkCapabilityInspectionEntry(item3, [...path, "capabilities", index2], issues);
        }
      }
    }
    if (Object.hasOwn(value, "client")) {
      const value4 = value["client"];
      if (!(typeof value4 === "string")) report(issues, [...path, "client"], "must be a string");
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
    if (Object.hasOwn(value, "enabledCount")) {
      const value8 = value["enabledCount"];
      if (!Number.isInteger(value8)) report(issues, [...path, "enabledCount"], "must be an integer");
      if (typeof value8 === "number") {
        if (value8 < 0) report(issues, [...path, "enabledCount"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "prunedCount")) {
      const value9 = value["prunedCount"];
      if (!Number.isInteger(value9)) report(issues, [...path, "prunedCount"], "must be an integer");
      if (typeof value9 === "number") {
        if (value9 < 0) report(issues, [...path, "prunedCount"], "must be at least 0");
      }
    }
    if (Object.hasOwn(value, "usesVirtualRuntime")) {
      const value10 = value["usesVirtualRuntime"];
      if (!(typeof value10 === "boolean")) report(issues, [...path, "usesVirtualRuntime"], "must be a boolean");
    }
    if (Object.hasOwn(value, "virtualRuntimeFile")) {
      const value11 = value["virtualRuntimeFile"];
      if (!(typeof value11 === "string")) report(issues, [...path, "virtualRuntimeFile"], "must be a string");
    }
    for (const key12 of Object.keys(value)) {
      if (!(["capabilities","client","diagnostics","enabledCount","prunedCount","usesVirtualRuntime","virtualRuntimeFile"].includes(key12))) {
        report(issues, [...path, key12], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectInspectOutput = standard(checkProjectInspectOutput, { "additionalProperties":false,"properties":{"capabilities":{"items":{"$ref":"#/$defs/CapabilityInspectionEntry"},"type":"array"},"client":{"type":"string"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"enabledCount":{"minimum":0,"type":"integer"},"prunedCount":{"minimum":0,"type":"integer"},"usesVirtualRuntime":{"type":"boolean"},"virtualRuntimeFile":{"type":"string"}},"required":["usesVirtualRuntime","enabledCount","prunedCount","capabilities","diagnostics"],"type":"object", $defs: { "CapabilityAttribution": $def_CapabilityAttribution, "CapabilityInspectionEntry": $def_CapabilityInspectionEntry, "Diagnostic": $def_Diagnostic } });

export type ProjectTypecheckInput = { readonly "client"?: string; readonly "config"?: string; readonly "failOn"?: "error" | "warning"; readonly "includeKeys"?: boolean; readonly "noUnreadFields"?: boolean; readonly "project"?: ReadonlyArray<string>; readonly "unreadFieldsOnly"?: boolean };
function checkProjectTypecheckInput(value: unknown, path: Path, issues: Issues): value is ProjectTypecheckInput {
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
    if (Object.hasOwn(value, "failOn")) {
      const value3 = value["failOn"];
      if (!(value3 === "error" || value3 === "warning")) report(issues, [...path, "failOn"], "must be one of \"error\", \"warning\"");
    }
    if (Object.hasOwn(value, "includeKeys")) {
      const value4 = value["includeKeys"];
      if (!(typeof value4 === "boolean")) report(issues, [...path, "includeKeys"], "must be a boolean");
    }
    if (Object.hasOwn(value, "noUnreadFields")) {
      const value5 = value["noUnreadFields"];
      if (!(typeof value5 === "boolean")) report(issues, [...path, "noUnreadFields"], "must be a boolean");
    }
    if (Object.hasOwn(value, "project")) {
      const value6 = value["project"];
      if (!Array.isArray(value6)) report(issues, [...path, "project"], "must be an array");
      if (Array.isArray(value6)) {
        for (const [index7, item8] of value6.entries()) {
          if (!(typeof item8 === "string")) report(issues, [...path, "project", index7], "must be a string");
          if (typeof item8 === "string") {
            if (Array.from(item8).length < 1) report(issues, [...path, "project", index7], "must have at least 1 characters");
          }
        }
      }
    }
    if (Object.hasOwn(value, "unreadFieldsOnly")) {
      const value9 = value["unreadFieldsOnly"];
      if (!(typeof value9 === "boolean")) report(issues, [...path, "unreadFieldsOnly"], "must be a boolean");
    }
    for (const key10 of Object.keys(value)) {
      if (!(["client","config","failOn","includeKeys","noUnreadFields","project","unreadFieldsOnly"].includes(key10))) {
        report(issues, [...path, key10], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectTypecheckInput = standard(checkProjectTypecheckInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"failOn":{"description":"Minimum diagnostic severity that returns a negative verdict (exit 1). Defaults to error.","enum":["error","warning"]},"includeKeys":{"description":"Also report FLM1080 info diagnostics for unread explicit cache-key and __typename selections.","type":"boolean"},"noUnreadFields":{"description":"Skip unread fragment field analysis and run TypeScript diagnostics only.","type":"boolean"},"project":{"description":"Tsconfig file or directory path(s) to check (repeatable; shorthand -p on CLI). Defaults to tsconfig.json and auto-expands solution-style references.","items":{"minLength":1,"type":"string"},"type":"array"},"unreadFieldsOnly":{"description":"Skip TypeScript compiler diagnostics and run unread fragment field analysis only.","type":"boolean"}},"type":"object"});

export type ProjectTypecheckOutput = { readonly "client"?: string; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "failOn": "error" | "warning"; readonly "ok": boolean; readonly "projects": ReadonlyArray<string>; readonly "tsDiagnostics": ReadonlyArray<TsDiagnostic>; readonly "unreadFields": UnreadFieldsSummary };
function checkProjectTypecheckOutput(value: unknown, path: Path, issues: Issues): value is ProjectTypecheckOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "ok")) report(issues, path, "must have the property \"ok\"");
    if (!Object.hasOwn(value, "failOn")) report(issues, path, "must have the property \"failOn\"");
    if (!Object.hasOwn(value, "projects")) report(issues, path, "must have the property \"projects\"");
    if (!Object.hasOwn(value, "tsDiagnostics")) report(issues, path, "must have the property \"tsDiagnostics\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (!Object.hasOwn(value, "unreadFields")) report(issues, path, "must have the property \"unreadFields\"");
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
    if (Object.hasOwn(value, "failOn")) {
      const value5 = value["failOn"];
      if (!(value5 === "error" || value5 === "warning")) report(issues, [...path, "failOn"], "must be one of \"error\", \"warning\"");
    }
    if (Object.hasOwn(value, "ok")) {
      const value6 = value["ok"];
      if (!(typeof value6 === "boolean")) report(issues, [...path, "ok"], "must be a boolean");
    }
    if (Object.hasOwn(value, "projects")) {
      const value7 = value["projects"];
      if (!Array.isArray(value7)) report(issues, [...path, "projects"], "must be an array");
      if (Array.isArray(value7)) {
        for (const [index8, item9] of value7.entries()) {
          if (!(typeof item9 === "string")) report(issues, [...path, "projects", index8], "must be a string");
        }
      }
    }
    if (Object.hasOwn(value, "tsDiagnostics")) {
      const value10 = value["tsDiagnostics"];
      if (!Array.isArray(value10)) report(issues, [...path, "tsDiagnostics"], "must be an array");
      if (Array.isArray(value10)) {
        for (const [index11, item12] of value10.entries()) {
          checkTsDiagnostic(item12, [...path, "tsDiagnostics", index11], issues);
        }
      }
    }
    if (Object.hasOwn(value, "unreadFields")) {
      const value13 = value["unreadFields"];
      checkUnreadFieldsSummary(value13, [...path, "unreadFields"], issues);
    }
    for (const key14 of Object.keys(value)) {
      if (!(["client","diagnostics","failOn","ok","projects","tsDiagnostics","unreadFields"].includes(key14))) {
        report(issues, [...path, key14], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const ProjectTypecheckOutput = standard(checkProjectTypecheckOutput, { "additionalProperties":false,"properties":{"client":{"type":"string"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"failOn":{"enum":["error","warning"]},"ok":{"type":"boolean"},"projects":{"items":{"type":"string"},"type":"array"},"tsDiagnostics":{"items":{"$ref":"#/$defs/TsDiagnostic"},"type":"array"},"unreadFields":{"$ref":"#/$defs/UnreadFieldsSummary"}},"required":["ok","failOn","projects","tsDiagnostics","diagnostics","unreadFields"],"type":"object", $defs: { "Diagnostic": $def_Diagnostic, "SkippedFragment": $def_SkippedFragment, "TsDiagnostic": $def_TsDiagnostic, "UnreadFieldsSummary": $def_UnreadFieldsSummary } });

export type FailureTypeScriptUnavailable = TypeScriptUnavailable;
function checkFailureTypeScriptUnavailable(value: unknown, path: Path, issues: Issues): value is FailureTypeScriptUnavailable {
  const count = issues.length;
  checkTypeScriptUnavailable(value, path, issues);
  return issues.length === count;
}
export const FailureTypeScriptUnavailable = standard(checkFailureTypeScriptUnavailable, { "$ref":"#/$defs/TypeScriptUnavailable", $defs: { "TypeScriptUnavailable": $def_TypeScriptUnavailable } });

export type SchemaImpactInput = { readonly "client"?: string; readonly "config"?: string; readonly "failOn"?: "breaking" | "risk" | "deprecated" | "none"; readonly "manifest"?: ReadonlyArray<string>; readonly "nextSchema": string };
function checkSchemaImpactInput(value: unknown, path: Path, issues: Issues): value is SchemaImpactInput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "nextSchema")) report(issues, path, "must have the property \"nextSchema\"");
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
    if (Object.hasOwn(value, "failOn")) {
      const value3 = value["failOn"];
      if (!(value3 === "breaking" || value3 === "risk" || value3 === "deprecated" || value3 === "none")) report(issues, [...path, "failOn"], "must be one of \"breaking\", \"risk\", \"deprecated\", \"none\"");
    }
    if (Object.hasOwn(value, "manifest")) {
      const value4 = value["manifest"];
      if (!Array.isArray(value4)) report(issues, [...path, "manifest"], "must be an array");
      if (Array.isArray(value4)) {
        for (const [index5, item6] of value4.entries()) {
          if (!(typeof item6 === "string")) report(issues, [...path, "manifest", index5], "must be a string");
          if (typeof item6 === "string") {
            if (Array.from(item6).length < 1) report(issues, [...path, "manifest", index5], "must have at least 1 characters");
          }
        }
      }
    }
    if (Object.hasOwn(value, "nextSchema")) {
      const value7 = value["nextSchema"];
      if (!(typeof value7 === "string")) report(issues, [...path, "nextSchema"], "must be a string");
      if (typeof value7 === "string") {
        if (Array.from(value7).length < 1) report(issues, [...path, "nextSchema"], "must have at least 1 characters");
      }
    }
    for (const key8 of Object.keys(value)) {
      if (!(["client","config","failOn","manifest","nextSchema"].includes(key8))) {
        report(issues, [...path, key8], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const SchemaImpactInput = standard(checkSchemaImpactInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"failOn":{"description":"Minimum severity that produces a negative verdict (exit 1). Defaults to breaking.","enum":["breaking","risk","deprecated","none"]},"manifest":{"description":"Deployed persisted.json manifest path(s) to validate against the proposed schema (repeatable).","items":{"minLength":1,"type":"string"},"type":"array"},"nextSchema":{"description":"Proposed next schema as an SDL file path, introspection JSON path, inline SDL, or GraphQL URL.","minLength":1,"type":"string"}},"required":["nextSchema"],"type":"object"});

export type SchemaImpactOutput = { readonly "changes": ReadonlyArray<ImpactChange>; readonly "client"?: string; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "failOn": "breaking" | "risk" | "deprecated" | "none"; readonly "ok": boolean; readonly "summary": ImpactSummary };
function checkSchemaImpactOutput(value: unknown, path: Path, issues: Issues): value is SchemaImpactOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "ok")) report(issues, path, "must have the property \"ok\"");
    if (!Object.hasOwn(value, "failOn")) report(issues, path, "must have the property \"failOn\"");
    if (!Object.hasOwn(value, "summary")) report(issues, path, "must have the property \"summary\"");
    if (!Object.hasOwn(value, "changes")) report(issues, path, "must have the property \"changes\"");
    if (!Object.hasOwn(value, "diagnostics")) report(issues, path, "must have the property \"diagnostics\"");
    if (Object.hasOwn(value, "changes")) {
      const value1 = value["changes"];
      if (!Array.isArray(value1)) report(issues, [...path, "changes"], "must be an array");
      if (Array.isArray(value1)) {
        for (const [index2, item3] of value1.entries()) {
          checkImpactChange(item3, [...path, "changes", index2], issues);
        }
      }
    }
    if (Object.hasOwn(value, "client")) {
      const value4 = value["client"];
      if (!(typeof value4 === "string")) report(issues, [...path, "client"], "must be a string");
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
    if (Object.hasOwn(value, "failOn")) {
      const value8 = value["failOn"];
      if (!(value8 === "breaking" || value8 === "risk" || value8 === "deprecated" || value8 === "none")) report(issues, [...path, "failOn"], "must be one of \"breaking\", \"risk\", \"deprecated\", \"none\"");
    }
    if (Object.hasOwn(value, "ok")) {
      const value9 = value["ok"];
      if (!(typeof value9 === "boolean")) report(issues, [...path, "ok"], "must be a boolean");
    }
    if (Object.hasOwn(value, "summary")) {
      const value10 = value["summary"];
      checkImpactSummary(value10, [...path, "summary"], issues);
    }
    for (const key11 of Object.keys(value)) {
      if (!(["changes","client","diagnostics","failOn","ok","summary"].includes(key11))) {
        report(issues, [...path, key11], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const SchemaImpactOutput = standard(checkSchemaImpactOutput, { "additionalProperties":false,"properties":{"changes":{"items":{"$ref":"#/$defs/ImpactChange"},"type":"array"},"client":{"type":"string"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"failOn":{"enum":["breaking","risk","deprecated","none"]},"ok":{"type":"boolean"},"summary":{"$ref":"#/$defs/ImpactSummary"}},"required":["ok","failOn","summary","changes","diagnostics"],"type":"object", $defs: { "AffectedDeployedOperation": $def_AffectedDeployedOperation, "AffectedSourceSite": $def_AffectedSourceSite, "ArtifactKind": $def_ArtifactKind, "Diagnostic": $def_Diagnostic, "ImpactChange": $def_ImpactChange, "ImpactSummary": $def_ImpactSummary } });

export type FailureManifestError = ManifestError;
function checkFailureManifestError(value: unknown, path: Path, issues: Issues): value is FailureManifestError {
  const count = issues.length;
  checkManifestError(value, path, issues);
  return issues.length === count;
}
export const FailureManifestError = standard(checkFailureManifestError, { "$ref":"#/$defs/ManifestError", $defs: { "ManifestError": $def_ManifestError } });

export type SchemaUsageInput = { readonly "client"?: string; readonly "config"?: string; readonly "overlaps"?: boolean; readonly "type"?: string; readonly "unused"?: boolean };
function checkSchemaUsageInput(value: unknown, path: Path, issues: Issues): value is SchemaUsageInput {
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
    if (Object.hasOwn(value, "overlaps")) {
      const value3 = value["overlaps"];
      if (!(typeof value3 === "boolean")) report(issues, [...path, "overlaps"], "must be a boolean");
    }
    if (Object.hasOwn(value, "type")) {
      const value4 = value["type"];
      if (!(typeof value4 === "string")) report(issues, [...path, "type"], "must be a string");
      if (typeof value4 === "string") {
        if (Array.from(value4).length < 1) report(issues, [...path, "type"], "must have at least 1 characters");
      }
    }
    if (Object.hasOwn(value, "unused")) {
      const value5 = value["unused"];
      if (!(typeof value5 === "boolean")) report(issues, [...path, "unused"], "must be a boolean");
    }
    for (const key6 of Object.keys(value)) {
      if (!(["client","config","overlaps","type","unused"].includes(key6))) {
        report(issues, [...path, key6], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const SchemaUsageInput = standard(checkSchemaUsageInput, {"additionalProperties":false,"properties":{"client":{"description":"Scope the command to one client of a multi-client project.","minLength":1,"type":"string"},"config":{"description":"Use an explicit config file instead of searching.","minLength":1,"type":"string"},"overlaps":{"description":"Include non-failing same-client Query root-field overlaps with canonicalized arguments.","type":"boolean"},"type":{"description":"Optional schema type name (e.g. Species) or coordinate (e.g. Species.name) to filter by.","minLength":1,"type":"string"},"unused":{"description":"Return only coordinates unselected by analyzed documents (not a global safe-to-delete proof).","type":"boolean"}},"type":"object"});

export type SchemaUsageOutput = { readonly "client"?: string; readonly "clients"?: ReadonlyArray<string>; readonly "diagnostics": ReadonlyArray<Diagnostic>; readonly "documents": number; readonly "entries": ReadonlyArray<UsageEntry>; readonly "overlaps"?: ReadonlyArray<RootFieldOverlap>; readonly "unusedNote"?: string; readonly "unusedOnly": boolean };
function checkSchemaUsageOutput(value: unknown, path: Path, issues: Issues): value is SchemaUsageOutput {
  const count = issues.length;
  if (!isJsonObject(value)) report(issues, path, "must be an object");
  if (isJsonObject(value)) {
    if (!Object.hasOwn(value, "documents")) report(issues, path, "must have the property \"documents\"");
    if (!Object.hasOwn(value, "unusedOnly")) report(issues, path, "must have the property \"unusedOnly\"");
    if (!Object.hasOwn(value, "entries")) report(issues, path, "must have the property \"entries\"");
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
    if (Object.hasOwn(value, "entries")) {
      const value9 = value["entries"];
      if (!Array.isArray(value9)) report(issues, [...path, "entries"], "must be an array");
      if (Array.isArray(value9)) {
        for (const [index10, item11] of value9.entries()) {
          checkUsageEntry(item11, [...path, "entries", index10], issues);
        }
      }
    }
    if (Object.hasOwn(value, "overlaps")) {
      const value12 = value["overlaps"];
      if (!Array.isArray(value12)) report(issues, [...path, "overlaps"], "must be an array");
      if (Array.isArray(value12)) {
        for (const [index13, item14] of value12.entries()) {
          checkRootFieldOverlap(item14, [...path, "overlaps", index13], issues);
        }
      }
    }
    if (Object.hasOwn(value, "unusedNote")) {
      const value15 = value["unusedNote"];
      if (!(typeof value15 === "string")) report(issues, [...path, "unusedNote"], "must be a string");
    }
    if (Object.hasOwn(value, "unusedOnly")) {
      const value16 = value["unusedOnly"];
      if (!(typeof value16 === "boolean")) report(issues, [...path, "unusedOnly"], "must be a boolean");
    }
    for (const key17 of Object.keys(value)) {
      if (!(["client","clients","diagnostics","documents","entries","overlaps","unusedNote","unusedOnly"].includes(key17))) {
        report(issues, [...path, key17], "must not be present");
      }
    }
  }
  return issues.length === count;
}
export const SchemaUsageOutput = standard(checkSchemaUsageOutput, { "additionalProperties":false,"properties":{"client":{"type":"string"},"clients":{"items":{"type":"string"},"type":"array"},"diagnostics":{"items":{"$ref":"#/$defs/Diagnostic"},"type":"array"},"documents":{"minimum":0,"type":"integer"},"entries":{"items":{"$ref":"#/$defs/UsageEntry"},"type":"array"},"overlaps":{"items":{"$ref":"#/$defs/RootFieldOverlap"},"type":"array"},"unusedNote":{"type":"string"},"unusedOnly":{"type":"boolean"}},"required":["documents","unusedOnly","entries","diagnostics"],"type":"object", $defs: { "ArtifactKind": $def_ArtifactKind, "Diagnostic": $def_Diagnostic, "RootFieldOverlap": $def_RootFieldOverlap, "RootFieldSelectionSite": $def_RootFieldSelectionSite, "UsageEntry": $def_UsageEntry, "UsageSite": $def_UsageSite } });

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

export const documentFixture = {
  id: "document.fixture",
  "description": "Generate a deterministic JSON test fixture from the compiled IR of an operation or fragment for @flamme-graphql/runtime/testing.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: DocumentFixtureInput,
  output: DocumentFixtureOutput,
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

export const operationsDiff = {
  id: "operations.diff",
  "description": "Compare current compiled operations against a git merge-base (in-memory compile or base persisted.json) and report static list-cardinality regressions.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: OperationsDiffInput,
  output: OperationsDiffOutput,
  failures: { "CompileFailed": FailureCompileFailed, "ConfigError": FailureConfigError, "GitError": FailureGitError, "SchemaError": FailureSchemaError },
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

export const projectFix = {
  id: "project.fix",
  "description": "Apply proven-safe, AST-span-backed diagnostic quick fixes atomically across project source files.",
  "destructive": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: ProjectFixInput,
  output: ProjectFixOutput,
  failures: { "ConfigError": FailureConfigError, "FixConflictError": FailureFixConflictError, "SchemaError": FailureSchemaError },
} as const;

export const projectGenerate = {
  id: "project.generate",
  "description": "Compile GraphQL documents and write generated artifacts or declarations.",
  "destructive": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: ProjectGenerateInput,
  output: ProjectGenerateOutput,
  failures: { "CompileFailed": FailureCompileFailed, "ConfigError": FailureConfigError, "SchemaError": FailureSchemaError },
} as const;

export const projectInit = {
  id: "project.init",
  "description": "Create flamme.config.ts, extend tsconfig.json, and ignore .flamme/ in .gitignore.",
  "destructive": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: ProjectInitInput,
  output: ProjectInitOutput,
  failures: { "ConfigError": FailureConfigError },
} as const;

export const projectInspect = {
  id: "project.inspect",
  "description": "Inspect enabled and pruned compiler-detected runtime capabilities with first-cause file and directive attribution.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: ProjectInspectInput,
  output: ProjectInspectOutput,
  failures: { "CompileFailed": FailureCompileFailed, "ConfigError": FailureConfigError, "SchemaError": FailureSchemaError },
} as const;

export const projectTypecheck = {
  id: "project.typecheck",
  "description": "Run TypeScript 7.1 --noEmit diagnostics and default-on FLM1079 unread-fragment-field warnings in one shared session.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: ProjectTypecheckInput,
  output: ProjectTypecheckOutput,
  failures: { "ConfigError": FailureConfigError, "SchemaError": FailureSchemaError, "TypeScriptUnavailable": FailureTypeScriptUnavailable },
} as const;

export const schemaImpact = {
  id: "schema.impact",
  "description": "Compare the current workspace schema against a proposed next schema and optional deployed persisted.json manifests.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: SchemaImpactInput,
  output: SchemaImpactOutput,
  failures: { "ConfigError": FailureConfigError, "ManifestError": FailureManifestError, "SchemaError": FailureSchemaError },
} as const;

export const schemaUsage = {
  id: "schema.usage",
  "description": "Index authored GraphQL usage of schema types, fields, enums, inputs, and unions, plus optional same-client Query root overlaps.",
  "readOnly": true,
  "idempotent": true,
  "audience": ["cli","mcp"],
  input: SchemaUsageInput,
  output: SchemaUsageOutput,
  failures: { "CompileFailed": FailureCompileFailed, "ConfigError": FailureConfigError, "NotFound": FailureNotFound, "SchemaError": FailureSchemaError },
} as const;

export const declarations = {
  capabilities: [documentExplain, documentFixture, fragmentRefs, lspServe, mcpServe, operationsDiff, projectCheck, projectFix, projectGenerate, projectInit, projectInspect, projectTypecheck, schemaImpact, schemaUsage],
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
            "diff": {
              "capability": "operations.diff"
            },
            "explain": {
              "arguments": [
                "name"
              ],
              "capability": "document.explain"
            },
            "fix": {
              "capability": "project.fix"
            },
            "fixture": {
              "arguments": [
                "name"
              ],
              "capability": "document.fixture"
            },
            "generate": {
              "capability": "project.generate"
            },
            "impact": {
              "arguments": [
                "nextSchema"
              ],
              "capability": "schema.impact"
            },
            "init": {
              "capability": "project.init"
            },
            "inspect": {
              "capability": "project.inspect"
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
            },
            "typecheck": {
              "capability": "project.typecheck"
            },
            "usage": {
              "arguments": [
                "type"
              ],
              "capability": "schema.usage"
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
      "description": "The MCP server served by flamme mcp for coding agents.",
      "options": {
        "mcp": {
          "skills": [
            "flamme"
          ]
        }
      }
    }
  }
} as const;
