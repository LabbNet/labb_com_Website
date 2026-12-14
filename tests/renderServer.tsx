// Render a server component tree that contains async server components (main's AdminBar is one: it
// checks superadmin in the database). react-dom/server's renderToStaticMarkup can't await them, so this
// awaits every async function component first and renders what they returned. Sync components (Link,
// Flash...) are left for React to render; only their children are walked.
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const isAsync = (f: unknown): f is (props: unknown) => Promise<ReactNode> =>
  typeof f === "function" && f.constructor?.name === "AsyncFunction";

async function resolve(node: ReactNode | Promise<ReactNode>): Promise<ReactNode> {
  const n = await node;
  if (Array.isArray(n)) return Promise.all(n.map((c) => resolve(c)));
  if (!isValidElement(n)) return n;
  const el = n as ReactElement<{ children?: ReactNode }>;
  if (isAsync(el.type)) return resolve(el.type(el.props));
  if (el.props && "children" in el.props) {
    const kids = await resolve(el.props.children);
    return cloneElement(el, undefined, ...(Array.isArray(kids) ? kids : [kids]));
  }
  return el;
}

/** The static HTML of a server component tree, async components included. */
export async function renderServer(tree: ReactNode | Promise<ReactNode>): Promise<string> {
  return renderToStaticMarkup(<>{await resolve(tree)}</>);
}
