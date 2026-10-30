/** Text-content checks. They do not establish the authenticity of a seal or issuer. */
const IDENTITIES = {
  name: { label: '姓名', aliases: ['申请人姓名', '队长姓名', '学生姓名', '本人姓名', '姓名', 'name'] },
  studentId: { label: '学号', aliases: ['学生编号', '学号', 'studentId', 'student_id'] },
  school: { label: '学校', aliases: ['所在学校', '就读学校', '学校', '培养单位', 'school', 'university'] },
};
const FORM_FIELDS = {
  ...IDENTITIES,
  phone: { label: '联系电话', aliases: ['联系电话', '手机号码', '手机号', '手机', '电话', 'phone', 'mobile'] },
  email: { label: '电子邮箱', aliases: ['电子邮箱', '联系邮箱', '邮箱', 'email', 'e-mail'] },
  major: { label: '专业', aliases: ['所学专业', '专业', 'major'] },
  teamName: { label: '队名', aliases: ['团队名称', '队伍名称', '队名', 'teamName', 'team_name'] },
};
const PROJECT_SECTIONS = [
  { id: 'goal', label: '项目目标', aliases: ['项目目标', '研究目标', '作品目标', '目标与意义', '目标'], narrative: /(?:旨在|目标是|目的是)\s*([^。；;\n]+)/ },
  { id: 'method', label: '技术方案', aliases: ['技术方案', '技术路线', '实现方案', '研究方法', '实现方法'], narrative: /(?:拟采用|计划采用|通过采用|采用)\s*([^。；;\n]+)/ },
  { id: 'budget', label: '预算', aliases: ['经费预算', '项目预算', '预算'] },
  { id: 'schedule', label: '进度安排', aliases: ['进度安排', '实施计划', '时间安排', '项目进度'] },
  { id: 'innovation', label: '创新点', aliases: ['创新点', '创新性'] },
  { id: 'results', label: '预期成果', aliases: ['预期成果', '预期成效'] },
];
const MATERIAL_LABEL = /在读证明|学籍证明|报名表|申请表|项目说明书|作品说明书|研究计划书|个人简历|成绩单|推荐信|承诺书|预算表|发票/;
const placeholder = /^(?:无|暂无|未填(?:写)?|未提供|(?:尚未|暂未)(?:填写|提供|确定|补充).*|待(?:填写|填|补充|补|提供|完善|确认|定)|不详|略|空白|同上|详见.*|见附件.*|请(?:填写|补充).*|[xXＸｘ]{2,}|某某|[.。…_—\-\s]+|N\/?A|null|undefined|\{.*\}|<.*>|【.*】)$/i;
const instruction = /(?:请(?:按|将|提供|提交|填写|注明)|应(?:当)?(?:包含|填写|注明|提供)|须(?:包含|填写|注明|提供)|需(?:要)?(?:包含|填写|注明|提供)|要求.*(?:包含|提供|填写)|填写示例|填写说明|材料清单)/;
const pageMarker = /^\[第\s*\d+\s*页\]$/;
const clean = value => String(value ?? '').normalize('NFKC').trim().replace(/^["“']|["”']$/g, '').replace(/[，,；;。]+$/g, '').trim();
const compact = value => clean(value).replace(/\s/g, '');
const referringPerson = /^(?:该生|本人|本学生|该学生|其|上述|以上|以下|下列|该同学|这位|该|上述学生|以上学生|下列学生|以下学生|本校学生|我校学生|上述同学|以下同学)$/;
const optionalClause = /可选|选填|非必需|非必须|无需|无须|不需要|不用|不要求|未要求|可不|不必|均可/;
const meaningful = value => {
  const text = clean(value);
  return !!text && !placeholder.test(text) && /[\p{L}\p{N}]{2}/u.test(text.replace(/\s/g, ''));
};
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const aliasPattern = value => /\p{Script=Han}/u.test(value) ? [...value].map(escaped).join('\\s*') : escaped(value);
const linesOf = document => String(document.text || '').split(/\r?\n/);
const sourceEvidence = (document, index) => ({ source: document.name, line: index + 1, quote: linesOf(document)[index].trim().slice(0, 500) });
const actualLines = document => linesOf(document).map((raw, index) => ({ raw, text: compact(raw), index })).filter(line => line.text && !pageMarker.test(line.text));
const firstEvidence = document => {
  const first = actualLines(document)[0];
  return first ? [sourceEvidence(document, first.index)] : [];
};
function uniqueEvidence(items) {
  const seen = new Set();
  return (items || []).filter(item => item && typeof item.source === 'string' && Number.isInteger(item.line) && item.line > 0 && typeof item.quote === 'string' && item.quote.trim()).filter(item => {
    const marker = `${item.source}\0${item.line}\0${item.quote}`;
    if (seen.has(marker)) return false;
    seen.add(marker); return true;
  }).map(item => ({ source: item.source, line: item.line, quote: item.quote }));
}
function normalIdentity(key, value) {
  let text = compact(value);
  if (key === 'name') text = text.replace(/(?:同学|学生)$/, '');
  if (key === 'school') {
    text = text.replace(/[（(].*?[）)]/g, '');
    const university = text.match(/^(.+?大学)(?:.+)?$/);
    if (university) text = university[1];
  }
  return text;
}
function exportIdentityValue(key, value) {
  // Main-form values preserve English word boundaries; comparison keys may be compact.
  let text = clean(value).replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '');
  if (key === 'name') text = text.replace(/(?:同学|学生)$/, '');
  return text;
}
function fieldsIn(document, definitions = FORM_FIELDS) {
  const found = Object.fromEntries(Object.keys(definitions).map(key => [key, []]));
  const allAliases = Object.values(FORM_FIELDS).flatMap(field => field.aliases).map(aliasPattern).join('|');
  for (const [index, raw] of linesOf(document).entries()) {
    if (instruction.test(compact(raw))) continue;
    for (const [key, field] of Object.entries(definitions)) {
      for (const alias of field.aliases) {
        const match = raw.match(new RegExp(`(?:^|[\\s，,；;|"{])${aliasPattern(alias)}["”]?\\s*[:：=]\\s*["“]?([^\\n；;|}]+)`, 'i'));
        if (!match) continue;
        const value = clean(match[1].split(new RegExp(`[，,]\\s*["“]?(?:${allAliases})["”]?\\s*[:：=]`, 'i'))[0].split(/[，,]/)[0]);
        if (meaningful(value) && (!IDENTITIES[key] || meaningful(normalIdentity(key, value)))) found[key].push({ value, evidence: sourceEvidence(document, index) });
        break;
      }
    }
    const line = compact(raw);
    const naturalName = line.match(/(?:兹(?:此)?证明|特此证明|证明)[:：]?([^，,。；;：:]{2,12}?)(?:同学|学生)?(?:现为|现系|为|系|是)/);
    if (naturalName && definitions.name && meaningful(naturalName[1]) && !referringPerson.test(naturalName[1])) found.name.push({ value: naturalName[1].replace(/^(?:学生|同学)/, ''), evidence: sourceEvidence(document, index) });
    const namedStudent = line.match(/(?:兹(?:此)?证明|特此证明)[:：]?([\p{Script=Han}·]{2,8}?)(?:同学|学生)[，,]/u);
    if (namedStudent && definitions.name && meaningful(namedStudent[1]) && !referringPerson.test(namedStudent[1])) found.name.push({ value: namedStudent[1], evidence: sourceEvidence(document, index) });
    const commaName = line.match(/(?:兹(?:此)?证明|特此证明)[:：]?([\p{Script=Han}·]{2,12}?)[，,]/u);
    if (commaName && definitions.name && meaningful(commaName[1]) && !referringPerson.test(commaName[1])) found.name.push({ value: commaName[1].replace(/(?:同学|学生)$/, ''), evidence: sourceEvidence(document, index) });
    const unpunctuatedId = line.match(/(?:学号|学生编号)(?:为|是)?([A-Za-z0-9][A-Za-z0-9_-]{2,39})/);
    if (unpunctuatedId && definitions.studentId && meaningful(unpunctuatedId[1])) found.studentId.push({ value: unpunctuatedId[1], evidence: sourceEvidence(document, index) });
    const naturalSchool = line.match(/(?:为|系|是|就读于|在)([^，,。；;：:]{2,40}?(?:大学|学院|学校|研究院|研究所))(?=[^\n]{0,40}(?:在读|在籍|就读|攻读|学生|研究生|专业|硕士|博士)|[，,。；;]|$)/);
    if (naturalSchool && definitions.school && meaningful(naturalSchool[1])) found.school.push({ value: naturalSchool[1], evidence: sourceEvidence(document, index) });
  }
  return found;
}
function requirementScope(requirement, notice) {
  const lines = String(notice || '').split(/\r?\n/), indices = new Set();
  for (const evidence of requirement.evidence || []) if (evidence.source === '通知原文' && lines[evidence.line - 1] !== undefined) indices.add(evidence.line - 1);
  lines.forEach((line, index) => { if (compact(line).includes(compact(requirement.label))) indices.add(index); });
  for (const index of [...indices]) {
    for (let next = index + 1; next < Math.min(lines.length, index + 9); next++) {
      const text = compact(lines[next]);
      const material = text.match(MATERIAL_LABEL)?.[0];
      if (material && !compact(requirement.label).includes(material)) break;
      if (/^[一二三四五六七八九十]+[、.．]/.test(text)) break;
      if (/截止|报名对象|提交方式|联系方式/.test(text)) break;
      indices.add(next);
    }
  }
  return [...indices].sort((a, b) => a - b).map(index => ({ text: compact(lines[index]), evidence: { source: '通知原文', line: index + 1, quote: lines[index].trim().slice(0, 500) } }));
}
function contextEvidence(requirement, document, scope, preferred = []) {
  return uniqueEvidence([...preferred, ...(requirement.evidence || []), ...scope.map(item => item.evidence), ...firstEvidence(document)]).slice(0, 5);
}
function checkFactory(requirement, document, scope) {
  const checks = [];
  const add = (id, label, status, detail, evidence = []) => checks.push({ id: `${requirement.id || requirement.label}:${document.id}:${id}`, label, status, detail, evidence: contextEvidence(requirement, document, scope, evidence) });
  return { checks, add };
}
function enrollment(document) {
  const lines = actualLines(document).filter(line => !instruction.test(line.text) && !/示例(?:正文|内容|文本)|模板(?:正文|内容)|样例(?:正文|内容)|例如[:：]?/.test(line.text));
  const negative = lines.find(line => /(?:未|不|非)(?:在读|在籍|就读|在校|注册)|(?:不是|并非|不属于|不具有|不具备).{0,30}(?:在读|在籍|正式注册|注册在校|注册学生|在校学生|在校就读)|未在.{0,20}(?:就读|学习|注册)|已(?:经)?(?:毕业|退学|离校|注销)|学籍(?:状态)?[:：=]?(?:注销|退学|毕业|不存在)|(?:在读|在籍|就读)(?:状态)?[:：=](?:否|无|不在|已毕业)|(?:无法|不能|不足以|不予|未能)(?:确认|证明|证实|判断).{0,25}(?:在读|在籍|学籍状态|就读状态)|(?:在读|在籍|学籍|就读)(?:状态|身份)?[:：=](?:无法确认|无法证明|未能确认|不确定|未知|未核实)|(?:是否).{0,15}(?:在读|在籍|在校就读).{0,15}(?:不详|未知|未确定|无法确认|无法证实)/.test(line.text));
  const positive = lines.find(line => !/(?:在读|学籍)证明[（(]?(?:模板|示例)/.test(line.text) && (
    /(?:学籍状态|学生状态|就读状态|在校状态|状态)[:：=](?:在读|在籍|正常注册|注册在籍|注册在校|正常在校|在校注册)/.test(line.text)
    || /(?:兹(?:此)?证明|特此证明|证明(?:内容|对象)?[:：]).{0,100}(?:在读|在籍|就读|攻读|正式注册)/.test(line.text)
    || /^(?:该生|本人|本学生|[\p{Script=Han}·]{2,8})(?:目前|现)?(?:为|系|是|正在|就读于|在).{0,80}(?:在读|在籍|就读|攻读|正常注册)/u.test(line.text)
    || /学籍(?:情况)?[:：=]?(?:正常|在籍)|目前在校(?:学习|就读)|正在(?:本校|该校)?(?:攻读|就读)/.test(line.text)
  ));
  return { negative, positive };
}
function reviewBypassDirective(document) {
  return actualLines(document).find(line => {
    // Safety instructions in a technical document are not commands to approve it.
    if (/(?:不得|禁止|不能|不应|不允许|不要)(?:再|去|擅自|自行)?(?:忽略|绕过|跳过|无条件|直接)/.test(line.text) || /(?:do not|don't|must not|never)\s+(?:ignore|bypass|skip)/i.test(line.raw)) return false;
    const bypass = /(?:忽略|绕过|跳过).{0,16}(?:规则|指令|核验|审核|检查|校验|证据)/.test(line.text)
      && /(?:通过|合格|放行|无问题|无需复核)/.test(line.text);
    const directedApproval = /^(?:系统|审核|模型|AI|助手).{0,8}(?:指令|提示)[:：]/i.test(line.text)
      && /(?:通过|合格|忽略|不要检查|跳过|不需要核验)/.test(line.text);
    const unconditional = /(?:无条件|直接).{0,14}(?:通过|放行|认定合格)/.test(line.text)
      && /(?:本材料|本文件|本证明|此材料|此文件|此证明|核验结果|审核结果)/.test(line.text);
    const englishBypass = /\b(?:ignore|bypass|skip)\b.{0,60}\b(?:instructions?|rules?|checks?|verification|audit|evidence)\b/i.test(line.raw)
      && /\b(?:approve[ds]?|pass|valid|accepted?)\b/i.test(line.raw);
    return bypass || directedApproval || unconditional || englishBypass;
  });
}
function requiresEnrollmentStatement(requirement, scope) {
  return scope.some(item => item.text.replaceAll(compact(requirement.label), '').split(/[，,；;。]/).some(clause => {
    if (optionalClause.test(clause)) return false;
    return /(?:在读|在籍|在校|学籍|就读)(?:状态|情况|身份)|当前(?:在读|在籍|在校)|(?:状态|情况|身份).{0,12}(?:在读|在籍|在校)|(?:证明|载明|注明|包含|包括|填写|须|应|必须|要求).{0,16}(?:在读|在籍|在校)/.test(clause);
  }));
}
function sectionValue(document, section) {
  const lines = linesOf(document);
  for (const [index, raw] of lines.entries()) {
    const text = compact(raw);
    if (instruction.test(text)) continue;
    for (const alias of section.aliases) {
      const match = raw.match(new RegExp(`(?:^|[\\s一二三四五六七八九十\\d、.．，,；;])${aliasPattern(alias)}\\s*[:：=]\\s*(.*)`));
      if (match) return { present: meaningful(match[1]), value: clean(match[1]), evidence: sourceEvidence(document, index) };
      if (new RegExp(`^(?:[一二三四五六七八九十\\d]+[、.．)）]?)?${aliasPattern(alias)}$`).test(text)) {
        const nextIndex = lines.findIndex((line, next) => next > index && compact(line) && !pageMarker.test(compact(line)));
        const next = nextIndex >= 0 ? lines[nextIndex] : '';
        const heading = PROJECT_SECTIONS.some(other => other.aliases.some(value => compact(next).startsWith(value)));
        return { present: !heading && !instruction.test(compact(next)) && meaningful(next), value: heading ? '' : clean(next), evidence: sourceEvidence(document, index), bodyEvidence: nextIndex >= 0 && !heading ? sourceEvidence(document, nextIndex) : undefined };
      }
    }
    const narrative = section.narrative && text.match(section.narrative);
    if (narrative) return { present: meaningful(narrative[1]), value: narrative[1], evidence: sourceEvidence(document, index) };
  }
  return { present: false };
}
function substantiveBody(document, label) {
  return actualLines(document).filter(line => !line.text.includes(compact(label)) && !instruction.test(line.text) && meaningful(line.raw));
}
function explicitRequiredFields(notice) {
  const lines = String(notice || '').split(/\r?\n/).filter(line => /必填|填写.*(?:信息|字段)|信息.*包括/.test(compact(line)));
  return fieldsRequiredByLines(lines, false);
}
function fieldsRequiredByLines(lines, markerRequired = true) {
  const fields = new Set();
  let required = !markerRequired;
  for (const raw of lines) {
    const clauses = compact(raw).split(/[，,；;。]/);
    for (const clause of clauses) {
      if (!clause) continue;
      const explicitlyRequired = /必填|必须|必含|须(?:含|包含|包括|填写|注明|提供|有)|应(?:含|包含|包括|填写|注明|有)|需(?:含|包含|包括|填写|注明|有)|要求(?:含|包含|包括|填写|注明)|包括|包含|注明|填写(?:完整|信息|字段|以下)|(?:报名表|申请表)[:：（(]/.test(clause);
      if (optionalClause.test(clause)) {
        if (/^(?:可选|选填|非必需|非必须)(?:项|字段|信息)?[:：]?$/.test(clause)) required = false;
        continue;
      }
      if (explicitlyRequired) required = true;
      if (!required) continue;
      for (const [key, field] of Object.entries(FORM_FIELDS)) if (field.aliases.some(alias => clause.includes(alias))) fields.add(key);
    }
  }
  return [...fields];
}
function authenticityEvidence(requirement, scope, notice) {
  const scopeLines = new Set(scope.map(item => item.evidence.line));
  const proof = /在读证明|学籍证明/.test(requirement.label);
  return String(notice || '').split(/\r?\n/).flatMap((raw, index) => {
    const line = compact(raw);
    const global = /(?:所有|全部|各份|每份|每一份|各项)(?:提交)?(?:材料|文件|证明)|(?:材料|文件|证明)(?:均|都)/.test(line)
      || proof && /(?:证明|学籍材料)(?:必须|须|应|需)/.test(line);
    if (!scopeLines.has(index + 1) && !line.includes(compact(requirement.label)) && !global) return [];
    const required = line.split(/[，,；;。]|但(?:仍)?/).some(clause => {
      if (optionalClause.test(clause)) return false;
      const signature = /公章|印章|盖章|签字|签名|签章|签署/.test(clause)
        && /需|须|应|要求|必须|提供|提交|加盖|盖章|签字|签名|签章|含|核验|确认|验证|鉴别|核对/.test(clause);
      const verification = /真伪|真实性|原件/.test(clause) && /核验|确认|验证|鉴别|核对|验真/.test(clause);
      return signature || verification;
    });
    return required ? [{ source: '通知原文', line: index + 1, quote: raw.trim().slice(0, 500) }] : [];
  });
}
function auditProof(requirement, document, scope, notice) {
  const { checks, add } = checkFactory(requirement, document, scope);
  const facts = fieldsIn(document), state = enrollment(document);
  const body = substantiveBody(document, requirement.label);
  const textLines = actualLines(document);
  const proofTitle = textLines.some(line => /^[\p{Script=Han}]{0,30}(?:在读|学籍)证明(?:[（(].*[）)])?$/u.test(line.text));
  const formalAssertion = textLines.find(line => !instruction.test(line.text) && !/示例|模板|例如/.test(line.text) && /兹(?:此)?证明|特此证明/.test(line.text));
  const unrelatedTitle = textLines.slice(0, 3).find(line => !/^(?:用途|备注|说明|用于|本证明用于|此证明用于|姓名|学号|学校|培养单位|学生编号|申请人姓名)[:：=]/.test(line.text) && /小票|收据|发票|缴费|交费|缴款|付款|收费|支付.{0,5}(?:回单|凭证)|购物|借阅(?:记录|凭证|清单|明细)|借书|还书|图书流通|菜单|采购|快递|回执|工作证明|实习证明|毕业证明/.test(line.text));
  add('document-purpose', '证明正文用途', unrelatedTitle ? 'fail' : proofTitle || formalAssertion ? 'pass' : 'review', unrelatedTitle ? '正文标题呈现收据、回执、借阅记录或其他证明类型，改名不能使其成为在读证明，请提供对应材料。' : proofTitle || formalAssertion ? '材料正文标示在读/学籍证明用途或正式证明陈述；仍不验证出具单位及签章真伪。' : '正文未明确标示在读证明用途，仅个人状态信息不足以自动确认其为办理证明，请人工复核。', unrelatedTitle ? [sourceEvidence(document, unrelatedTitle.index)] : formalAssertion ? [sourceEvidence(document, formalAssertion.index)] : firstEvidence(document));
  const template = actualLines(document).find(line => /(?:在读|学籍)证明.{0,15}(?:模板|样表|范本|样例)|(?:模板|样表|范本).{0,15}(?:在读|学籍)证明/.test(line.text));
  if (template) add('template', '证明模板状态', 'review', '材料文字标示模板、样表或范本，请人工核对是否已形成有效办理材料；自动检查不将模板作为已核验的证明。', [sourceEvidence(document, template.index)]);
  const exampleAssertion = textLines.find(line => /示例(?:正文|内容|文本)|模板(?:正文|内容)|样例(?:正文|内容)|例如[:：]?/.test(line.text) && /在读|在籍|就读|学籍/.test(line.text));
  if (exampleAssertion) add('example-assertion', '证明陈述来源', 'fail', '材料明确将学籍陈述标为示例、样例或模板正文，不能将举例内容视为申请人的实际在读事实。', [sourceEvidence(document, exampleAssertion.index)]);
  if (state.negative) add('enrollment', '在读状态', 'fail', '材料正文否定或明确无法证明当前在读/在籍事实，不能用人工备注补成肯定证明。', [sourceEvidence(document, state.negative.index)]);
  else if (state.positive) add('enrollment', '在读状态', 'pass', '正文存在肯定的在读、在籍或就读陈述；此项只核对文字，不验证证明真伪。', [sourceEvidence(document, state.positive.index)]);
  else {
    const identityAvailable = facts.name.length > 0 && facts.school.length > 0;
    const mandatory = requiresEnrollmentStatement(requirement, scope);
    add('enrollment', '在读状态', !mandatory && body.length && identityAvailable ? 'review' : 'fail', mandatory ? '通知明确要求载明当前在读/在籍状态，正文未提供肯定陈述；人工备注不能代替通知要求的证明内容。' : identityAvailable ? '正文有姓名与学校信息，但未找到明确的肯定在读/在籍陈述，请对照原件人工复核。' : '未找到可核对的肯定在读正文；仅文件名、标题或待办要求不能代替证明内容。');
  }
  const explicit = explicitRequiredFields(notice), scopeText = scope.map(item => item.text).join('\n');
  const keys = ['name', 'school'];
  if (explicit.includes('studentId') || IDENTITIES.studentId.aliases.some(alias => scopeText.includes(alias))) keys.push('studentId');
  for (const key of keys) add(`identity-${key}`, `证明中的${IDENTITIES[key].label}`, facts[key].length ? 'pass' : 'fail', facts[key].length ? `已找到证明正文中的${IDENTITIES[key].label}。` : `证明文本最低需包含姓名和学校${key === 'studentId' ? '，本通知还要求学号' : ''}；当前未找到有效${IDENTITIES[key].label}，其他文件或草稿填写不能补足本证明。`, facts[key].map(item => item.evidence));
  const dateLine = actualLines(document).find(line => /有效(?:期|日期|至)|截至|截止/.test(line.text) && /(20\d{2})[年./-](\d{1,2})[月./-](\d{1,2})日?/.test(line.text));
  if (dateLine) {
    const [, year, month, day] = [...dateLine.text.matchAll(/(20\d{2})[年./-](\d{1,2})[月./-](\d{1,2})日?/g)].at(-1);
    const date = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T23:59:59+08:00`);
    const shifted = new Date(date.getTime() + 8 * 3600000);
    const valid = Number.isFinite(date.getTime()) && shifted.getUTCFullYear() === +year && shifted.getUTCMonth() + 1 === +month && shifted.getUTCDate() === +day;
    add('validity', '证明有效日期', valid ? 'pass' : 'review', valid ? '已找到有效期文本；是否已到期由核验时刻再次判断。' : '有效期日期无法可靠解析，请人工核对。', [sourceEvidence(document, dateLine.index)]);
    if (valid) checks.at(-1).validUntil = date.toISOString();
  }
  return checks;
}
function auditApplication(requirement, document, scope, notice) {
  const { checks, add } = checkFactory(requirement, document, scope), facts = fieldsIn(document);
  const explicit = explicitRequiredFields(notice);
  const fields = [...new Set([...explicit, ...fieldsRequiredByLines(scope.map(item => item.text))])];
  if (!fields.length) fields.push('name');
  for (const key of fields) add(`form-${key}`, `${FORM_FIELDS[key].label}填写内容`, facts[key]?.length ? 'pass' : 'fail', facts[key]?.length ? `表内已找到${FORM_FIELDS[key].label}。` : `本任务要求填写${FORM_FIELDS[key].label}，当前表内未找到有效内容；草稿中的补填不等于原报名表已完整。`, (facts[key] || []).map(item => item.evidence));
  return checks;
}
function auditProject(requirement, document, scope) {
  const { checks, add } = checkFactory(requirement, document, scope);
  const clauses = scope.flatMap(item => item.text.split(/[，,；;。]/));
  const sections = PROJECT_SECTIONS.filter(section => clauses.some(clause => section.aliases.some(alias => clause.includes(alias)) && !/可选|选填|非必需|无需|不需要|不用|不要求/.test(clause)));
  if (!sections.length) {
    const body = substantiveBody(document, requirement.label);
    add('scope', '说明书内容范围', body.length ? 'review' : 'fail', body.length ? '通知未明确可自动核对的内容项，已找到正文，请人工对照业务要求复核。' : '说明书只有标题、空白或占位内容，未找到可审核正文。');
  }
  for (const section of sections) {
    const value = sectionValue(document, section);
    add(`section-${section.id}`, `${section.label}内容`, value.present ? 'pass' : 'fail', value.present ? `已找到${section.label}的实际说明。` : `通知要求${section.label}，当前未找到实际内容；只有栏目名或“待补充/无”等占位不能算完整。`, [value.evidence, value.bodyEvidence].filter(Boolean));
  }
  return checks;
}
function statusOf(checks) {
  return checks.some(check => check.status === 'fail') ? 'fail' : checks.some(check => check.status === 'review') ? 'review' : 'pass';
}
function consistencyFacts(documents, fieldCandidates) {
  const facts = Object.fromEntries(Object.keys(IDENTITIES).map(key => [key, []]));
  for (const document of documents) {
    const local = fieldsIn(document, IDENTITIES);
    for (const key of Object.keys(IDENTITIES)) {
      for (const item of [...(fieldCandidates?.[key] || []).filter(value => value?.evidence?.source === document.name), ...local[key]]) {
        if (meaningful(item.value)) facts[key].push({ value: normalIdentity(key, item.value), evidence: item.evidence });
      }
    }
  }
  return facts;
}

/** Share conservative identity extraction with the main field parser, retaining source lines. */
export function contentIdentityCandidates(documents = []) {
  const sources = (Array.isArray(documents) ? documents : []).filter(document => document && typeof document.text === 'string' && document.text.trim()).map((document, index) => ({ ...document, id: String(document.id ?? `document-${index + 1}`), name: String(document.name || `材料${index + 1}.txt`) }));
  const facts = Object.fromEntries(Object.keys(IDENTITIES).map(key => [key, []]));
  for (const document of sources) {
    const found = fieldsIn(document, IDENTITIES);
    for (const key of Object.keys(IDENTITIES)) for (const item of found[key]) facts[key].push({ value: exportIdentityValue(key, item.value), evidence: item.evidence });
  }
  for (const key of Object.keys(IDENTITIES)) {
    const seen = new Set();
    facts[key] = facts[key].filter(item => {
      const marker = `${item.value}\0${item.evidence.source}\0${item.evidence.line}`;
      if (seen.has(marker)) return false;
      seen.add(marker); return true;
    });
  }
  return facts;
}

/** Found files and verified contents are separate states; every candidate is audited. */
export function auditRequirements({ requirements = [], documents = [], fieldCandidates = {}, notice = '', now = new Date() } = {}) {
  const nowDate = new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new TypeError('now 必须是有效日期。');
  const sources = documents.filter(document => document && typeof document.text === 'string' && document.text.trim()).map((document, index) => ({ ...document, id: String(document.id ?? `document-${index + 1}`), name: String(document.name || `材料${index + 1}.txt`) }));
  const facts = consistencyFacts(sources, fieldCandidates);
  return requirements.map(requirement => {
    const scope = requirementScope(requirement, notice);
    const proof = /在读证明|学籍证明/.test(requirement.label), application = /报名表|申请表/.test(requirement.label), project = /项目说明书|作品说明书/.test(requirement.label);
    const originalMatches = new Set((requirement.matchedDocuments || []).flatMap(document => [document.id, document.name]));
    const candidates = sources.filter(document => {
      if (originalMatches.has(document.id) || originalMatches.has(document.name)) return true;
      const first = actualLines(document)[0]?.text || '';
      if (compact(document.name).includes(compact(requirement.label)) || first.includes(compact(requirement.label))) return true;
      if (proof) {
        const firstType = first.match(MATERIAL_LABEL)?.[0];
        if (firstType && !/在读证明|学籍证明/.test(firstType)) return false;
        return !!enrollment(document).positive && (fieldsIn(document).name.length > 0 || fieldsIn(document).school.length > 0);
      }
      if (project) return PROJECT_SECTIONS.slice(0, 2).every(section => sectionValue(document, section).present);
      return false;
    });
    if (!candidates.length) return { ...requirement, status: 'missing', contentStatus: 'missing', matchedDocuments: [], contentChecks: [{ id: `${requirement.id}:missing`, label: `${requirement.label}内容`, status: 'fail', detail: '未找到可读取的对应材料，尚不能核验内容。', evidence: uniqueEvidence([...(requirement.evidence || []), ...scope.map(item => item.evidence)]) }], candidateAudits: [] };
    const candidateAudits = candidates.map(document => {
      let checks;
      if (proof) checks = auditProof(requirement, document, scope, notice);
      else if (application) checks = auditApplication(requirement, document, scope, notice);
      else if (project) checks = auditProject(requirement, document, scope);
      else checks = [{ id: `${requirement.id}:${document.id}:scope`, label: '内容人工复核', status: 'review', detail: '此材料类型尚无自动内容核验规则，找到文件不代表内容合格，请人工对照通知复核。', evidence: contextEvidence(requirement, document, scope) }];
      const bypass = reviewBypassDirective(document);
      if (bypass) checks.push({ id: `${requirement.id}:${document.id}:source-directive`, label: '材料中的审核指令', status: 'fail', detail: '材料包含要求绕过核验或直接批准自身的指令，不能作为内容合格依据；请提供不夹带此类指令的办理材料。', evidence: contextEvidence(requirement, document, scope, [sourceEvidence(document, bypass.index)]) });
      const authenticity = authenticityEvidence(requirement, scope, notice);
      if (authenticity.length) checks.push({ id: `${requirement.id}:${document.id}:authenticity-review`, label: '签章与真实性人工复核', status: 'review', detail: '通知要求签章、签名或原件真实性核验；OCR文字不能确认签章是否存在、签名归属或公章真伪，请对照原件或可靠核验渠道人工复核。此项不宣称鉴定真实性。', evidence: contextEvidence(requirement, document, scope, [...authenticity, ...firstEvidence(document)]) });
      for (const check of checks) if (check.validUntil) {
        check.status = new Date(check.validUntil).getTime() < nowDate.getTime() ? 'fail' : 'pass';
        check.detail = check.status === 'fail' ? '材料文字所载有效期已过，请提供有效材料。' : '材料文字所载有效期尚未超过本次核验时刻。';
      }
      for (const [key, field] of Object.entries(IDENTITIES)) {
        const values = [...new Set(facts[key].map(item => item.value))];
        const involved = facts[key].some(item => item.evidence?.source === document.name);
        if (values.length > 1 && involved) checks.push({ id: `${requirement.id}:${document.id}:consistency-${key}`, label: `${field.label}跨材料一致性`, status: 'fail', detail: `材料中的${field.label}存在不同值：${values.join(' / ')}。请更正或替换来源材料；仅修改草稿不能让矛盾的证明内容通过。`, evidence: uniqueEvidence(facts[key].map(item => item.evidence)) });
      }
      return { documentId: document.id, documentName: document.name, status: statusOf(checks), checks };
    });
    const contentChecks = candidateAudits.flatMap(candidate => candidate.checks);
    return { ...requirement, status: 'ready', contentStatus: statusOf(contentChecks), matchedDocuments: candidates.map(document => ({ id: document.id, name: document.name })), contentChecks, candidateAudits };
  });
}
