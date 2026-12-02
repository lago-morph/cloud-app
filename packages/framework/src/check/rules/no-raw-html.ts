/**
 * `no-raw-html` (CHECK-REQ-001, last paragraph; hard rule 2).
 *
 * Browser code: no raw-HTML insertion. Rejects the DOM sinks (`innerHTML`/`outerHTML` writes,
 * `insertAdjacentHTML`, `document.write(ln)`, `createContextualFragment`, `setHTMLUnsafe`) and
 * React's `dangerouslySetInnerHTML`. The framework's own rule instead of a third-party plugin (no
 * plugin is pinned in parameters.md; DEC-0182).
 *
 * Server code (DEC-0839; plan PL-03, G3 Q3-11 (a)): HTML is built with the framework's `html`
 * tagged template, which escapes what it inserts. Rejects HTML built without it:
 * - a string concatenation (`+`, also on the right of `+=`) or an interpolating template literal, untagged, tagged with
 *   `String.raw` or with any tag other than the framework's `html`, whose own text looks like
 *   markup (a tag such as `<p`, `</p`, `<!--` or `<!doctype`), wherever it appears;
 * - the same constructs without visible markup when they are the body of `c.html()` (Hono's
 *   `Context`) or of a `new Response()` whose `content-type` header is HTML, directly or through
 *   a `const` in the same file (also inside `?:`, `&&`, `||`, `??`).
 * Each construct is reported once. Test code is not judged.
 *
 * Shared code (DEC-0842; WP-03 evaluation N-2): the markup half only. Shared code cannot import
 * the `html` helper and the browser cannot insert HTML, so markup built from values there has no
 * safe use: shared code returns data, and server code (with `html`) or browser code (with
 * elements and `textContent`) builds the HTML.
 */
import type { TSESTree } from "@typescript-eslint/utils";
import { codeKind, createRule, report, typeInfo, type RuleContext } from "../rule-kit.js";
import { isHonoType, memberName, resolveCallee } from "../resolve.js";

const PROPERTY_SINKS = new Set(["innerHTML", "outerHTML"]);
const METHOD_SINKS = new Set(["insertAdjacentHTML", "createContextualFragment", "setHTMLUnsafe"]);
const HINT = "raw HTML in the page can run injected script; set textContent or build elements instead";
const SERVER_HINT =
  "values inserted this way are not escaped, so user text can run as script in the page; build it with the framework's html tagged template (html`<p>${value}</p>`), which escapes each value (skill/reference/pages-and-headers.md)";
const SHARED_HINT =
  "shared code cannot import the framework's html helper, so values inserted this way are not escaped and user text can run as script in the page; return the data from shared code and build the HTML in server code with the html tagged template, or in browser code with elements and textContent (skill/reference/pages-and-headers.md)";

/** Text that looks like an HTML tag, comment or doctype. */
const MARKUP = /<[a-z][a-z0-9-]*(?=[\s/>]|$)|<\/[a-z]|<!--|<!doctype/i;

function isDocument(node: TSESTree.Node): boolean {
  return (node.type === "Identifier" && node.name === "document") || (node.type === "MemberExpression" && memberName(node) === "document");
}

function browserListener(context: RuleContext): ReturnType<Parameters<typeof createRule>[1]> {
  return {
    AssignmentExpression(node) {
      if (node.left.type !== "MemberExpression") return;
      const name = memberName(node.left);
      if (name !== undefined && PROPERTY_SINKS.has(name)) report(context, node.left, `Writing ${name}: ${HINT}.`);
    },
    CallExpression(node) {
      if (node.callee.type !== "MemberExpression") return;
      const name = memberName(node.callee);
      if (name === undefined) return;
      if (METHOD_SINKS.has(name)) report(context, node.callee, `${name}(): ${HINT}.`);
      else if ((name === "write" || name === "writeln") && isDocument(node.callee.object)) report(context, node.callee, `document.${name}(): ${HINT}.`);
    },
    JSXAttribute(node) {
      if (node.name.type === "JSXIdentifier" && node.name.name === "dangerouslySetInnerHTML") {
        report(context, node, `dangerouslySetInnerHTML: ${HINT}.`);
      }
    },
  };
}

/** A built string: how it was built, its own (static) text, and whether it inserts any value. */
interface Built {
  readonly how: string;
  readonly text: string;
  readonly dynamic: boolean;
}

function isConcat(node: TSESTree.Node | undefined): node is TSESTree.BinaryExpression {
  return node?.type === "BinaryExpression" && node.operator === "+";
}

function serverListener(context: RuleContext, shared: boolean): ReturnType<Parameters<typeof createRule>[1]> {
  const found = new Map<TSESTree.Node, string>();

  /** How a tagged template is built; undefined for the framework's `html`. */
  const tagKind = (node: TSESTree.TaggedTemplateExpression): string | undefined => {
    const resolved = resolveCallee(typeInfo(context), node.tag);
    if (resolved?.origin === "framework" && resolved.name === "html") return undefined;
    if (resolved?.origin === "lib" && resolved.name === "raw") return "String.raw";
    return "a template tag other than the framework's html";
  };

  /** The parts of a `+` chain (left-associative), in order. */
  const concatParts = (node: TSESTree.Expression | TSESTree.PrivateIdentifier, out: TSESTree.Node[]): void => {
    if (isConcat(node)) {
      concatParts(node.left, out);
      concatParts(node.right, out);
    } else out.push(node);
  };

  const describe = (node: TSESTree.Node): Built | undefined => {
    if (node.type === "TemplateLiteral") {
      return { how: "an untagged template literal", text: node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(" "), dynamic: node.expressions.length > 0 };
    }
    if (node.type === "TaggedTemplateExpression") {
      const how = tagKind(node);
      if (how === undefined) return undefined;
      return { how, text: node.quasi.quasis.map((q) => q.value.cooked ?? q.value.raw).join(" "), dynamic: node.quasi.expressions.length > 0 };
    }
    if (isConcat(node)) {
      const parts: TSESTree.Node[] = [];
      concatParts(node, parts);
      let text = "";
      let dynamic = false;
      for (const part of parts) {
        if (part.type === "Literal") text += String(part.value);
        else if (part.type === "TemplateLiteral") {
          text += part.quasis.map((q) => q.value.cooked ?? q.value.raw).join(" ");
          if (part.expressions.length > 0) dynamic = true;
        } else {
          // A value stands between its neighbours: `"<" + n + "ms"` is not the tag `<ms`.
          text += " ";
          dynamic = true;
        }
      }
      return { how: "string concatenation", text, dynamic };
    }
    return undefined;
  };

  const flag = (node: TSESTree.Node, how: string): void => {
    if (!found.has(node)) found.set(node, `HTML built with ${how}${shared ? " in shared code" : ""}: ${shared ? SHARED_HINT : SERVER_HINT}.`);
  };

  /** The built strings an expression may evaluate to, following `const`s in this file. */
  const builtSources = (node: TSESTree.Node, depth = 0): TSESTree.Node[] => {
    if (depth > 8) return [];
    switch (node.type) {
      case "TemplateLiteral":
      case "TaggedTemplateExpression":
      case "BinaryExpression": {
        const built = describe(node);
        return built?.dynamic === true ? [node] : [];
      }
      case "ConditionalExpression":
        return [...builtSources(node.consequent, depth + 1), ...builtSources(node.alternate, depth + 1)];
      case "LogicalExpression":
        return [...builtSources(node.left, depth + 1), ...builtSources(node.right, depth + 1)];
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
        return builtSources(node.expression, depth + 1);
      case "Identifier": {
        let scope: ReturnType<typeof context.sourceCode.getScope> | null = context.sourceCode.getScope(node);
        while (scope !== null) {
          const variable = scope.set.get(node.name);
          if (variable !== undefined) {
            const def = variable.defs[0];
            if (variable.defs.length !== 1 || def?.type !== "Variable" || def.parent.kind !== "const" || def.node.init === null) return [];
            return builtSources(def.node.init, depth + 1);
          }
          scope = scope.upper;
        }
        return [];
      }
      default:
        return [];
    }
  };

  const judgeBody = (body: TSESTree.Node | undefined): void => {
    if (body === undefined || body.type === "SpreadElement") return;
    for (const source of builtSources(body)) {
      const built = describe(source);
      if (built !== undefined) flag(source, built.how);
    }
  };

  /** A `{ headers: { "content-type": "…html…" } }` init (object literals only). */
  const declaresHtml = (init: TSESTree.Node | undefined): boolean => {
    if (init?.type !== "ObjectExpression") return false;
    for (const prop of init.properties) {
      if (prop.type !== "Property" || prop.computed) continue;
      const key = prop.key.type === "Identifier" ? prop.key.name : prop.key.type === "Literal" ? String(prop.key.value) : "";
      if (key !== "headers" || prop.value.type !== "ObjectExpression") continue;
      for (const header of prop.value.properties) {
        if (header.type !== "Property" || header.computed) continue;
        const name = header.key.type === "Identifier" ? header.key.name : header.key.type === "Literal" ? String(header.key.value) : "";
        const value = header.value;
        if (name.toLowerCase() === "content-type" && value.type === "Literal" && typeof value.value === "string" && /html/i.test(value.value)) return true;
      }
    }
    return false;
  };

  const judgeMarkup = (node: TSESTree.Node): void => {
    const built = describe(node);
    if (built?.dynamic === true && MARKUP.test(built.text)) flag(node, built.how);
  };

  return {
    TemplateLiteral(node) {
      if (node.parent.type === "TaggedTemplateExpression" || isConcat(node.parent)) return;
      judgeMarkup(node);
    },
    TaggedTemplateExpression(node) {
      if (isConcat(node.parent)) return;
      judgeMarkup(node);
    },
    BinaryExpression(node) {
      if (!isConcat(node) || isConcat(node.parent)) return;
      judgeMarkup(node);
    },
    CallExpression(node) {
      if (shared || node.callee.type !== "MemberExpression" || memberName(node.callee) !== "html") return;
      if (isHonoType(typeInfo(context), node.callee.object, ["Context"])) judgeBody(node.arguments[0]);
    },
    NewExpression(node) {
      if (!shared && node.callee.type === "Identifier" && node.callee.name === "Response" && declaresHtml(node.arguments[1])) judgeBody(node.arguments[0]);
    },
    "Program:exit"() {
      for (const [node, message] of found) report(context, node, message);
    },
  };
}

export const noRawHtml = createRule("No raw-HTML insertion in browser code; HTML from server code only through the html helper; no HTML built from values in shared code", (context) => {
  const kind = codeKind(context);
  if (kind === "browser") return browserListener(context);
  if (kind === "server" || kind === "shared") return serverListener(context, kind === "shared");
  return {};
});
