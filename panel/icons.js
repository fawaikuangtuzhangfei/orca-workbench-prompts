// 20 px line icons. Only static paths are used to build the SVG nodes.
const paths = {
  bolt: 'M11.5 2 3 11h6l-.5 7 8.5-10h-6z',
  external: 'M11 3h6v6m0-6-9 9m0-8H4q-1 0-1 1v11q0 1 1 1h11q1 0 1-1v-4',
  grip: 'M7 5h.01M13 5h.01M7 10h.01M13 10h.01M7 15h.01M13 15h.01',
  top: 'M4 3h12M10 17V7m-4 4 4-4 4 4',
  sort: 'M6 16V4L3 7m3-3 3 3m5-3v12l-3-3m3 3 3-3',
  down: 'm5 8 5 5 5-5',
  book: 'M10 5Q6 2 2 4v12q4-2 8 1 4-3 8-1V4q-4-2-8 1v12',
  compact: 'M3 5h2m3 0h9M3 10h2m3 0h9M3 15h2m3 0h9',
  arrow: 'm8 5 5 5-5 5',
  link: 'm8 12 4-4M8 7l3-3a4 4 0 0 1 6 6l-3 3M12 13l-3 3a4 4 0 0 1-6-6l3-3',
  plus: 'M10 4v12M4 10h12',
  dots: 'M4 10h.1M10 10h.1M16 10h.1',
  close: 'm5 5 10 10M15 5 5 15',
  back: 'm9 4-6 6 6 6M3 10h14',
  search: 'M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zm-1.5 4 4.5 4.5',
  copy: 'M8 7h8q1 0 1 1v8q0 1-1 1H8q-1 0-1-1V8q0-1 1-1zM4 13q-1 0-1-1V4q0-1 1-1h8q1 0 1 1',
  check: 'm3 10 5 5 9-10',
  edit: 'm12 5 3 3M3 17l4-1L17 6q1-1 0-2l-1-1q-1-1-2 0L4 13z',
  pinned: 'm12 2 6 6-2 1-4 3v4l-8-8h4l3-4zM8 12l-5 5',
  trash: 'M3 5h14M8 5V3h4v2M5 5l1 12h8l1-12M8.5 8v6m3-6v6',
  brace: 'M7 3H6q-2 0-2 2v3q0 2-2 2 2 0 2 2v3q0 2 2 2h1M13 3h1q2 0 2 2v3q0 2 2 2-2 0-2 2v3q0 2-2 2h-1',
  import: 'M10 2v10m-4-4 4 4 4-4M3 12v4q0 1 1 1h12q1 0 1-1v-4',
  export: 'M10 12V2M6 6l4-4 4 4M3 12v4q0 1 1 1h12q1 0 1-1v-4',
  keys: 'M2 5h16v11H2zM5 8h.2M8 8h.2M11 8h.2M14 8h.2M5 11h.2M8 11h.2M11 11h.2M14 11h.2M7 13.5h6',
  notes: 'M14 2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6zM6 7h4m-4 4h8m-8 3h5',
}
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('stroke-width', ['dots', 'grip'].includes(name) ? '3' : '1.65')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}
