import zlib from 'node:zlib';

/** As the hosts send it: brotli at its best level. */
const kbOf = source => zlib.brotliCompressSync(source).length / 1024;
const slashes = path => path.replaceAll('\\', '/');

/**
 * What a browser downloads before the first screen: the built files that hold these source modules, every file they
 * import, and their styles (TGLA-446).
 *
 * @param {object} build
 * @param {readonly any[]} build.output Files of a Vite build (chunks and assets)
 * @param {string} build.folder Root of the project
 * @param {readonly string[]} build.roots Source modules of the first screen, from that root: the entry, the app, the page, the texts
 * @param {readonly string[]} [build.absent] Source modules that this build leaves out altogether
 * @param {{ kb: number, files: number }} build.limits
 * @returns {{ files: { file: string, kb: number }[], kb: number, problems: string[] }}
 */
export function startupReport({ output, folder, roots, absent = [], limits }) {
  const chunks = output.filter(({ type }) => type === 'chunk');
  const byName = new Map(output.map(file => [file.fileName, file]));
  const holderOf = new Map(chunks.flatMap(chunk => chunk.moduleIds.map(id => [slashes(id), chunk.fileName])));
  const problems = [];

  const needed = new Set();
  const queue = [];
  for (const root of roots) {
    const holder = holderOf.get(`${slashes(folder)}/${root}`);
    if (holder) queue.push(holder);
    else problems.push(`No built file holds ${root}`);
  }
  for (const module of absent) {
    const holder = holderOf.get(`${slashes(folder)}/${module}`);
    if (holder) problems.push(`${holder} holds ${module}, which this build should leave out`);
  }
  while (queue.length > 0) {
    const name = queue.pop();
    if (needed.has(name) || !byName.has(name)) continue;
    needed.add(name);
    const { imports = [], viteMetadata } = byName.get(name);
    queue.push(...imports, ...(viteMetadata?.importedCss ?? []));
  }

  for (const name of needed) {
    const development = byName.get(name).moduleIds?.find(id => /\.development\.js$/.test(id));
    if (development) problems.push(`${name} holds ${slashes(development).split('/').at(-1)}: this is a development build`);
  }

  const files = [...needed]
    .map(file => ({ file, kb: kbOf(byName.get(file).code ?? byName.get(file).source) }))
    .sort((a, b) => b.kb - a.kb);
  const kb = files.reduce((total, file) => total + file.kb, 0);
  if (kb > limits.kb) problems.push(`The first screen weighs ${kb.toFixed(1)} KB, above the limit of ${limits.kb} KB`);
  if (files.length > limits.files) problems.push(`The first screen needs ${files.length} files, above the limit of ${limits.files}`);
  return { files, kb, problems };
}
