# 首轮执行说明

`rules-development-first.json` 是不可覆盖的第一次完整执行。其 60 个错误来自 runner 将尚未模型评审的 `task.semanticStatus=review` 当作未知标签；最初接口草案使用 pending，而实际模块用 review 表示同一未评审状态。这是评测接口适配错误，不是 60 次模型误判，也没有发生真实模型调用。

适配器随后只对“没有 modelJudgement 且 semanticStatus=review”映射为 pending，并保留 finalObservedStates 原值；冻结数据、标签、基线及哈希未变。第二轮无接口异常，真实暴露了多行栏目正文被结构核验当作空的 40 个问题。第二轮 UUID 报告及后续报告均保留，开发调优过程不可称未见盲测。

在本说明写入时，封存集还没有执行分类；其后是否运行以 holdout-first-attempt ledger 和首次报告为准。静态哈希、schema 与组隔离测试只验证数据本身。
