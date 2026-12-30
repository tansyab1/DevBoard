import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import formats from "ajv-formats";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const CONTRACT_PATH = "specs/api/openapi.yaml";
const PROBLEM_TYPE = "application/problem+json";
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;

type Method = (typeof METHODS)[number];

/** The parts of OpenAPI 3.1 that the contract uses for an answer. */
interface DeclaredResponse {
  headers?: Record<string, { required?: boolean; schema: { type?: string } }>;
  content?: Record<string, unknown>;
}
interface Contract {
  paths: Record<
    string,
    Partial<Record<Method, { responses: Record<string, DeclaredResponse | { $ref: string }> }>>
  >;
  components: { responses: Record<string, DeclaredResponse> };
}

export interface ExpectedAnswer {
  method: string;
  /** The requested path or URL, with or without a query, or a path template of the contract. */
  path: string;
  /** The status that the test expects. A declared error would pass unnoticed without it. */
  status: number;
}

const contract = parse(
  readFileSync(join(import.meta.dirname, "..", "..", CONTRACT_PATH), "utf8"),
) as Contract;

// OpenAPI 3.1 schemas are JSON Schema 2020-12. The contract writes "or null" as a union of types.
const ajv = new Ajv2020({ allErrors: true, allowUnionTypes: true });
formats(ajv);
// Ajv reads the whole document as a schema, so its top-level fields must be known names. Strict mode
// stays on: a misspelt keyword inside a schema is still an error.
ajv.addVocabulary(Object.keys(contract));
ajv.addSchema(contract, CONTRACT_PATH);

/** A JSON pointer into the contract, as a URI fragment. */
const pointer = (...keys: string[]) =>
  `#/${keys.map((key) => encodeURIComponent(key.replaceAll("~", "~0").replaceAll("/", "~1"))).join("/")}`;

function schemaAt(location: string): ValidateFunction {
  const validate = ajv.getSchema(`${CONTRACT_PATH}${location}`);
  if (!validate) throw new Error(`${CONTRACT_PATH} has no schema at ${location}`);
  return validate as ValidateFunction;
}

function describeError({ keyword, params, message = "is not valid" }: ErrorObject): string {
  const { additionalProperty, allowedValues, allowedValue } = params as {
    additionalProperty?: string;
    allowedValues?: unknown[];
    allowedValue?: unknown;
  };
  if (keyword === "additionalProperties") return `unknown field "${additionalProperty}"`;
  if (keyword === "enum") return `must be one of ${allowedValues?.map(String).join(", ")}`;
  if (keyword === "const") return `must be ${String(allowedValue)}`;
  return message;
}

/** What is wrong with a value. The value itself is not shown, because it may be private. */
function schemaProblems(label: string, location: string, value: unknown): string[] {
  const validate = schemaAt(location);
  if (validate(value)) return [];
  return (validate.errors ?? []).map((error) => {
    const place = [label, error.instancePath].filter(Boolean).join(" ");
    return `${place}: ${describeError(error)}`;
  });
}

function findOperation(method: string, path: string) {
  const { pathname } = new URL(path, "http://localhost");
  const segments = pathname.split("/");
  const template = Object.keys(contract.paths).find((candidate) => {
    const declared = candidate.split("/");
    return (
      declared.length === segments.length &&
      declared.every((part, index) =>
        part.startsWith("{") ? segments[index] !== "" : part === segments[index],
      )
    );
  });
  const pathItem = template === undefined ? undefined : contract.paths[template];
  if (template === undefined || !pathItem) {
    throw new Error(`${method} ${pathname}: the path is not in the contract`);
  }
  const declaredMethods = METHODS.filter((name) => name in pathItem);
  const name = declaredMethods.find((candidate) => candidate === method.toLowerCase());
  const operation = name && pathItem[name];
  if (!operation) {
    const declared = declaredMethods.join(", ").toUpperCase();
    throw new Error(
      `${method} ${template}: the method is not in the contract; declared is ${declared}`,
    );
  }
  return { method: name, template, responses: operation.responses };
}

/** The declared response and where it stands, which is another place if it is a reference. */
function findResponse(
  { method, template, responses }: ReturnType<typeof findOperation>,
  status: string,
) {
  const response = responses[status];
  if (!response) return undefined;
  if (!("$ref" in response)) {
    return { response, keys: ["paths", template, method, "responses", status] };
  }
  const name = response.$ref.replace("#/components/responses/", "");
  const shared = contract.components.responses[name];
  if (!shared) throw new Error(`${CONTRACT_PATH} has no response ${response.$ref}`);
  return { response: shared, keys: ["components", "responses", name] };
}

function headerProblems(headers: Headers, declared: DeclaredResponse, keys: string[]): string[] {
  return Object.entries(declared.headers ?? {}).flatMap(([name, { required, schema }]) => {
    const label = `header ${name}`;
    const text = headers.get(name);
    if (text === null) return required ? [`${label}: is missing`] : [];
    const value = schema.type === "integer" && /^-?\d+$/.test(text) ? Number(text) : text;
    return schemaProblems(label, pointer(...keys, "headers", name, "schema"), value);
  });
}

function parseJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

async function bodyProblems(
  answer: Response,
  declared: DeclaredResponse,
  keys: string[],
): Promise<string[]> {
  const text = await answer.clone().text();
  const [type] = Object.keys(declared.content ?? {});
  if (type === undefined) return text === "" ? [] : ["body: must be empty"];

  const actualType = answer.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const typeProblems =
    actualType === type ? [] : [`content-type: expected ${type}, got ${actualType ?? "none"}`];
  if (text === "") return [...typeProblems, "body: is empty"];
  const body = parseJson(text);
  if (!body) return [...typeProblems, "body: is not JSON"];
  return [
    ...typeProblems,
    ...schemaProblems("body", pointer(...keys, "content", type, "schema"), body.value),
    ...(type === PROBLEM_TYPE ? problemStatusProblems(answer.status, body.value) : []),
  ];
}

/** RFC 9457 §3.1.2: `status` repeats the status of the answer. A schema cannot say that. */
function problemStatusProblems(status: number, body: unknown): string[] {
  const hasOtherStatus =
    typeof body === "object" && body !== null && "status" in body && body.status !== status;
  return hasOtherStatus ? [`body /status: must be ${status}, the status of the answer`] : [];
}

/**
 * Fails, with every problem in the message, unless the answer has the expected status and that
 * status, its content type, headers and body are what the contract declares for the operation.
 * Call it before the body is read; the body can still be read afterwards.
 */
export async function expectContractResponse(
  answer: Response,
  { method, path, status }: ExpectedAnswer,
): Promise<void> {
  const operation = findOperation(method, path);
  const title = `${operation.method.toUpperCase()} ${operation.template}`;
  if (answer.status !== status) {
    throw new Error(`${title}: status: expected ${status}, got ${answer.status}`);
  }
  const declared = findResponse(operation, String(status));
  if (!declared) {
    const statuses = Object.keys(operation.responses).join(", ");
    throw new Error(`${title}: status: ${status} is not declared; declared are ${statuses}`);
  }

  const { response, keys } = declared;
  const problems = [
    ...headerProblems(answer.headers, response, keys),
    ...(await bodyProblems(answer, response, keys)),
  ];
  if (problems.length === 0) return;
  const lines = [...new Set(problems)].map((problem) => `- ${problem}`);
  throw new Error(
    [`${title} answered ${status}, which breaks ${CONTRACT_PATH}:`, ...lines].join("\n"),
  );
}
