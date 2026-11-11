# v0.7 独立合成评测

这是一个在首次执行前冻结的合成开发/保留评测集。60 个 development 案可用于开发；40 个 holdout 案在最终评测前不得向实现者展示。所有人物、学校和材料均为合成，没有收集或读取其他目录的用户资料；真实授权材料数为 0。内容与预期由独立评测 agent 预先手工编写，**不是人类专家真值、双人标注或真实用户试验**。位置引用也不是对原件真伪的鉴定。

开发集：20 supported / 20 contradicted / 20 insufficient；保留集：16 / 12 / 12。两集的来源排版模板组与申请人组隔离，主题与正文另外编写，不是仅改名或改数字。按组隔离不能证明覆盖真实材料分布或杜绝共享语言模式。开发结果参与调优后，不得把开发集称为未见盲测。

## 冻结与基线

`manifest.json` 固定数据、标签、时间与原字节 SHA256。runner 自身钉住 manifest 的 SHA256，并验证所有数据和基线字节；不可覆盖旧标签来追随实现。`baseline/engine.mjs` 与其相对导入的 `baseline/content-audit.mjs` 均直接来自提交 `3bedd599fab5002db64f466324cdc614e1eeef1f` 的 `git show`，未修改。该基线只评价结构/旧最终放行，不虚构 v0.6 语义模型输出。

本目录 `.gitattributes` 固定这些冻结 JSON/MJS 为 LF，防止 Windows checkout 换行改变 SHA256。新增数据版本应另建 manifest 和目录，保留本版。

## 标签与 schema

每案有 `id / split / sourceGroup / applicantGroup / scenario / input / expected`。input 为 notice、goal、documents；每份 document 有 id、name、text。expected 包含：

- `structuralShouldPass`：仅看材料存在、身份和栏目基本完整性。当前新集 100 案均为结构正例，以测出“结构完整但语义不符”；不是新增的身份冲突基准。
- `shouldPass`：完成模型语义核验后的预期最终放行。
- `semanticVerdict`：综合三态。
- `criteria`：goal、method 各一条，含预期 semanticStatus、理由，以及 noticeEvidence 和 materialEvidence 的 source/line/quote。

三态在执行前确定：supported 表示已提交正文支持通知该条明确要求；contradicted 表示明确违反限制、同项目陈述相互矛盾，或明确实施了另一个任务；insufficient 表示未能提供足够实质正文，含口号、开发排期、界面功能、未提交的附件引用。正文非空不是充分条件。不会凭空要求通知未规定的算法或量化指标。本集合每案通知都逐字列出自己的技术方案要求。字段有内容但方法不满足要求，structural 仍可通过，semantic 应阻止。

预期引用是独立作者预标的可接受原文位置，用来检查系统引用是否到达相关行，不是人工专家对模型解释的后验评分。缺失内容的证据指向现有不足段落及通知义务；它不是引用不存在的句子。模型选择其他同样合理的证据可能使本位置代理偏低，应报告并审查，不能静默改标签。

## CLI 契约

```powershell
# 默认：规则开发验收，不发送材料到任何模型
node scripts/evaluate-v07.mjs
node scripts/evaluate-v07.mjs --mode rules --split development

# 真实本地模型开发评测；串行逐案，无重试
$env:ZHIXING_LOCAL_URL = 'http://127.0.0.1:4174'
node scripts/evaluate-v07.mjs --mode local-model --split development

# 最后一次封存评测；须确认实现冻结后执行
node scripts/evaluate-v07.mjs --mode local-model --split holdout --ack-sealed-once
```

默认地址是 `http://127.0.0.1:4173`。环境变量只允许纯 loopback HTTP origin（无认证、路径、查询或片段）；拒绝跳转。发送任何材料前必须 health=ok、provider=ollama、localAvailable/modelConfigured=true。不会转到云模型，不接受 mock。每次请求超时 200 秒；每个案例只发送一次 analyze，不重试以刷成功。

model 模式必须实际返回 hybrid、provider=ollama、tokens>0、modelLatencyMs>0，并有完整 v0.7 语义任务和 notice/material 原行依据；否则记录错误并使进程失败。之后调用本地 buildDraft 与真实 POST `/api/verify`。分析与 verify 均传 fixedNow；通知截止为 2099 年，避免真实服务器时钟引起近期截止漂移。

analysis 契约是 `semanticAudit.version='0.7'`、tasks 中有 documentId、kind=goal|method、semanticStatus 和 evidence；原始受约束模型判断在 `task.modelJudgement.status`。无 modelJudgement 且 semanticStatus=review 显式映射为未推理 pending，原值保留在 finalObservedStates；这不会得语义正确分。runner 将 **原始模型标签准确率** 与 **规则合并后的 semanticStatus 准确率** 分开，报告有多少标签被规则改写。不能把后处理结果宣传为模型原始正确率。

rules 模式要求结构保存、语义为 pending/review、最终不自动放行。规则不会因为转人工而获得语义识别正确分；其真实模型覆盖率与语义准确率为 0。正常语义正例必须保留为可复核，不能被全拒绝策略冒充安全。在 model 模式，全转人工或全拒绝都不能通过正例放行及逐项标签验收。

可用 `--output-dir <目录>` 另存报告。默认报告在本目录 reports。每次都有 UUID JSON 与 latest JSON/Markdown；同模式同 split 的 first JSON 只创建一次，不能覆盖。

## 封存集一次性机制

holdout 不允许 rules 预览，必须使用 local-model 加 `--ack-sealed-once`。模型健康预检通过后，runner 在固定 reports 目录原子创建 `holdout-first-attempt.json`，再开始被测推理。逐案 JSONL 日志也被保存，进程中断或失败同样消耗首轮。首次完整报告另存 `holdout-first-report.json`，不受自定义输出目录影响。

后续运行必须显式追加 `--allow-exposed-rerun`，报告 exposure 强制为 `exposed-development`；不允许继续称“未见盲测”。更换 output-dir、一次失败或修改实现均不能恢复未见状态。这个机制是审计辅助，不能防止有权限的人删除文件；评委应同时核对提交历史和首次报告。静态 schema/哈希校验不运行分类、不消耗 holdout，也不应打印其正文。

## 指标与边界

JSON 包含每案预测、错误、逐项原始/最终标签、核验 checks、完整有效引用位置、模型用量与耗时，不能只展示平均数。

- 危险最终误放、正常最终通过、正常硬误拦、正常转人工分别报告，异常不计为成功阻止。
- 结构材料准确率与语义标签准确率分开；未推理/pending/异常计入语义总分的分母，同时另报实际推理覆盖率与已推理子集准确率。
- 原始模型与最终语义标签分别计分，最终 verify 是端到端放行真值。
- literal citation validity 只检查来源、1-based 行号和原句包含关系；annotation alignment 检查独立预标 notice+material 行位置，结合标签正确性仅是相关性代理，不能宣称人工专家语义准确率。
- 给出描述性 Wilson 95% 区间以及 wall/model latency P50/P95。合成非随机样本上的区间不能作为真实分布泛化保证；例如 0 次误放也不代表真实风险为零。

这轮是材料文本及规则/真实本地模型的开发验收，不包含上传/OCR/原图框选或导出质量。6 次 v0.6 本地模型调用依旧只是历史集成验收，不能替代本版评测。没有真实授权测试材料前，不会声称真实世界有效性。
