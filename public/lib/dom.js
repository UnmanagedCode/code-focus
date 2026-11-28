// The single DOM sink. Every node is built with createElement + setAttribute + createTextNode.
// Attributes that can carry script or load URLs are refused; there is no HTML-string path.

const REFUSED_ATTR = /^on/i;
// A src prefix also covers the other src-like attributes.
const REFUSED_NAMES = /^(style|href|src|xlink:href)/i;
const REFUSED_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'img', 'link', 'base']);

export function el(tag, attrs, ...children) {
  if (REFUSED_TAGS.has(tag.toLowerCase())) throw new Error(`dom: element "${tag}" is not allowed`);
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (REFUSED_ATTR.test(k) || REFUSED_NAMES.test(k)) throw new Error(`dom: attribute "${k}" is not allowed`);
    if (v == null || v === false) continue;
    node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.appendChild(typeof c === 'object' && c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function listen(node, type, fn) {
  node.addEventListener(type, fn);
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}
