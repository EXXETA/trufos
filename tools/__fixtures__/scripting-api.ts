// A line comment before the doc comment of an exported type
/** Referenced by the API through another type. */
export type Nested = { readonly value: string };

/** Referenced by the API. */
export interface Referenced {
  readonly nested: Nested;
}

/** Declared in the file, but not referenced by the API. */
export interface Unrelated {
  readonly other: string;
}

export interface GlobalScriptingApi {
  readonly api: {
    readonly referenced: Referenced;
  };
}
