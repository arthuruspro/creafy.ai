// Node's test runner loads TypeScript with strip-types, but it does not resolve
// the extensionless imports Next uses, or `next/server` without `.js`.
const RELATIVE = /^\.{1,2}\//;

export async function resolve(specifier, context, nextResolve) {
  if (RELATIVE.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
    return nextResolve(`${specifier}.ts`, context);
  }
  if (specifier === "next/server") {
    return nextResolve("next/server.js", context);
  }
  return nextResolve(specifier, context);
}
