/** Export provenance independently of page availability, including manually edited text. */
export function materialRecord(material = {}) {
  const name = String(material.name || material.originalName || '未命名材料');
  const edited = material.edited === true;
  // An edit invalidates the old line mapping, even if an older saved record retained pages.
  const pages = !edited && Array.isArray(material.pages) ? structuredClone(material.pages) : [];
  return {
    name,
    originalName: String(material.originalName || name),
    kind: ['pdf', 'image', 'text'].includes(material.kind) ? material.kind : 'text',
    edited,
    pages,
    warnings: Array.isArray(material.warnings) ? material.warnings.filter(warning => typeof warning === 'string') : [],
    sourceText: edited
      ? '当前导出的文本包含人工校正；原始分页与行号映射已失效，请对照原件核对。'
      : pages.length
        ? '当前导出的文本来自下列分页提取或识别记录；识别结果仍需对照原件核对。'
        : '当前导出的文本由用户提供；没有自动分页识别记录。',
  };
}
