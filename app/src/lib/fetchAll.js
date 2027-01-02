/**
 * Read every row of a query, 1000 at a time.
 * Supabase caps each request at the project's "Max rows" (1000 by default) —
 * .limit(10000) does NOT get past it, so big tables silently come back cut off.
 *
 * build: () => a fresh query builder, e.g. () => supabase.from('ruta').select('id, nks').order('id')
 *        (give it a stable order so pages don't overlap).
 * Returns { data, error } like a normal Supabase call.
 */
export async function fetchAll(build, size = 1000) {
  const data = [];
  for (let from = 0; ; from += size) {
    const { data: page, error } = await build().range(from, from + size - 1);
    if (error) return { data, error };
    data.push(...(page || []));
    if (!page || page.length < size) return { data, error: null };
  }
}
