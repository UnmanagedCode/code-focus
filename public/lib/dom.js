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

// Icon geometry copied from lucide-react 1.53.0 (ISC licence), each icon's `__iconData.node` without `key`.
export const ICONS = Object.freeze({
  plus: [['path', { d: 'M5 12h14' }], ['path', { d: 'M12 5v14' }]],
  pencil: [
    ['path', { d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' }],
    ['path', { d: 'm15 5 4 4' }],
  ],
  'trash-2': [
    ['path', { d: 'M10 11v6' }],
    ['path', { d: 'M14 11v6' }],
    ['path', { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6' }],
    ['path', { d: 'M3 6h18' }],
    ['path', { d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' }],
  ],
  x: [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]],
  check: [['path', { d: 'M20 6 9 17l-5-5' }]],
  'chevron-right': [['path', { d: 'm9 18 6-6-6-6' }]],
  'grip-vertical': [
    ['circle', { cx: '9', cy: '12', r: '1' }],
    ['circle', { cx: '9', cy: '5', r: '1' }],
    ['circle', { cx: '9', cy: '19', r: '1' }],
    ['circle', { cx: '15', cy: '12', r: '1' }],
    ['circle', { cx: '15', cy: '5', r: '1' }],
    ['circle', { cx: '15', cy: '19', r: '1' }],
  ],
  search: [['path', { d: 'm21 21-4.34-4.34' }], ['circle', { cx: '11', cy: '11', r: '8' }]],
});
const SVG_NS = 'http://www.w3.org/2000/svg';
const ICON_TAGS = new Set(['path', 'circle', 'line', 'rect', 'polyline']);
const ICON_ATTRS = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };

/** A decorative lucide icon from `ICONS`; its geometry comes from the constant only. Throws on an unknown name. */
export function icon(name, cls = '') {
  const shapes = Object.hasOwn(ICONS, name) ? ICONS[name] : null;
  if (!shapes) throw new Error(`dom: unknown icon "${name}"`);
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries(ICON_ATTRS)) svg.setAttribute(k, v);
  svg.setAttribute('class', `icon ${cls}`.trim());
  for (const [tag, attrs] of shapes) {
    if (!ICON_TAGS.has(tag)) throw new Error(`dom: icon element "${tag}" is not allowed`);
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.appendChild(node);
  }
  return svg;
}
