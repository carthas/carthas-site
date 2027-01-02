import { parse } from "@astrojs/compiler-rs";

type Node = { type: string; [key: string]: unknown };

const raw = new Set(["site/layouts/Page.astro", "site/components/Drawing.astro"]);
const spoken = new Set(["alt", "title", "placeholder", "aria-label", "aria-description", "aria-roledescription"]);
const address = new Set([
  "href", "src", "srcset", "action", "formaction", "poster", "data", "ping", "cite", "background", "xlink:href",
]);
const banned = new Set(["base", "embed", "iframe", "object"]);
const linked = new Set(["og:url", "og:image", "twitter:image"]);

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value;
}

function walk(value: unknown, visit: (node: Node) => void) {
  if (isNode(value)) visit(value);
  if (typeof value === "object" && value !== null) Object.values(value).forEach(item => walk(item, visit));
}

// The parser reports a namespaced name either whole or as two parts.
function nameOf(value: unknown): string {
  if (!isNode(value)) return String(value);
  return value.type === "JSXNamespacedName" ? `${nameOf(value.namespace)}:${nameOf(value.name)}` : nameOf(value.name);
}

function literal(value: unknown) {
  return isNode(value) && value.type === "Literal" ? value.value : undefined;
}

// Find words that an expression can print. Conditions, keys and call arguments are not printed,
// and nested elements are reviewed on their own.
function prints(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(prints);
  if (!isNode(value)) return false;
  switch (value.type) {
    case "Literal": return typeof value.value === "string" && /\S/.test(value.value);
    case "TemplateLiteral": return (value.quasis as Node[]).some(part =>
      /\S/.test((part.value as { raw: string }).raw)) || prints(value.expressions);
    case "ConditionalExpression": return prints(value.consequent) || prints(value.alternate);
    case "LogicalExpression": return prints(value.left) || prints(value.right);
    case "BinaryExpression": return value.operator === "+" && (prints(value.left) || prints(value.right));
    case "ArrayExpression": return prints(value.elements);
    case "SequenceExpression": return prints(value.expressions);
    case "ParenthesizedExpression": case "TSAsExpression": case "TSNonNullExpression":
      return prints(value.expression);
    case "CallExpression": return prints(value.callee) ||
      (value.arguments as Node[]).some(item => item.type === "ArrowFunctionExpression" && prints(item.body));
    case "MemberExpression": return prints(value.object);
    default: return false;
  }
}

// A template may shape content, never write it, trust it or choose its address unchecked.
export async function review(path: string, source: string) {
  const { ast, diagnostics } = await parse(source);
  if (diagnostics.length) return ["does not parse"];
  const { frontmatter, body } = ast as unknown as { frontmatter: Node | null; body: Node[] };
  const issues = new Set<string>();
  let links = false;
  walk(body, node => {
    if (node.type === "JSXText" && /\S/.test(String(node.value))) issues.add("words");
    if (node.type === "JSXSpreadAttribute") issues.add("spread attributes");
    if (node.type !== "JSXElement" && node.type !== "JSXFragment") return;
    if ((node.children as Node[]).some(item => item.type === "JSXExpressionContainer" && prints(item.expression))) {
      issues.add("words");
    }
    if (node.type === "JSXFragment") return;
    const opening = node.openingElement as Node;
    const tag = nameOf(opening.name);
    const native = /^[a-z]/.test(tag);
    const attributes = new Map((opening.attributes as Node[])
      .filter(item => item.type === "JSXAttribute").map(item => [nameOf(item.name), item.value]));
    if (banned.has(tag) || ((tag === "script" || tag === "style") && !raw.has(path))) issues.add(`element ${tag}`);
    // Without is:inline Astro would move or bundle these, and the page policy would refuse the result.
    if ((tag === "script" || tag === "style") && !attributes.has("is:inline")) issues.add(`bundled ${tag}`);
    if (tag === "img" && (!attributes.has("alt") || /^\s*$/.test(String(literal(attributes.get("alt")) ?? "x")))) {
      issues.add("image alternative");
    }
    const named = tag === "meta" && ["property", "name"].some(key => linked.has(String(literal(attributes.get(key)))));
    for (const [name, value] of attributes) {
      if (/^(client|server|define|transition):/.test(name)) issues.add(`directive ${name}`);
      if (/^(set:html|is:inline|is:raw)$/.test(name) && !raw.has(path)) issues.add(`directive ${name}`);
      if (/^on/i.test(name) || name === "style" || name === "srcdoc") issues.add(`attribute ${name}`);
      const expression = isNode(value) && value.type === "JSXExpressionContainer" ? value.expression : value;
      if (spoken.has(name) && prints(expression)) issues.add("words");
      if (native && (address.has(name) || (named && name === "content"))) {
        const checked = isNode(expression) && expression.type === "CallExpression" && nameOf(expression.callee) === "link";
        if (checked) links = true;
        else issues.add(`unchecked ${name}`);
      }
    }
  });
  // A local function called link would satisfy the test above without checking anything.
  let imported = false;
  walk(frontmatter, node => {
    if (node.type === "ImportDeclaration" && String(literal(node.source)).endsWith("/link.ts")) {
      imported ||= (node.specifiers as Node[]).some(item =>
        nameOf(item.imported) === "link" && nameOf(item.local) === "link");
    }
  });
  if (links && !imported) issues.add("unchecked link function");
  return [...issues].sort();
}
