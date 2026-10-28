export const MATERIAL_LIMIT = 40;

// Commit the material list synchronously only after capacity and names are valid.
// The notice's reserved source label must never refer to a personal document.
export function appendMaterials(current, incoming, limit = MATERIAL_LIMIT) {
  if (current.length + incoming.length > limit) throw new Error(`当前最多支持${limit}份材料，请先移除不需要的文件。`);
  const names = new Set(current.map((item) => item.name));
  names.add('通知原文');
  const additions = incoming.map((item) => {
    const base = item.name === '通知原文' ? '通知原文（材料）' : item.name;
    let name = base, suffix = 2;
    while (names.has(name)) name = `${base} (${suffix++})`;
    names.add(name);
    return { ...item, name };
  });
  current.push(...additions);
  return additions;
}
