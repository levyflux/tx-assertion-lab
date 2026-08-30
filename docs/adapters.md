# Client adapters and differential workflow

接受三种输出格式：canonical `tx-assertion-lab/client-result@0.1.0`，以及 `execution-specs-snapshot@0.1.0` / `ethrex-snapshot@0.1.0` 快照桥接格式。桥接输入包含 pre/post address snapshots、events、receipt、completeness 和 specRevision；adapter 确定性生成五域 canonical diff。

这里的名称代表交换契约，不代表已经能直接解析对应仓库的原生测试输出。真实接入需要小型 client-side shim，把固定 commit 的输出映射到该契约，并附上 producer/version/commit。

command client 的参数数组必须包含字面量 `{vector}`，通过 `spawn(..., shell:false)` 执行，有 timeout 和 stdout+stderr 总量限制。它仍会运行任意本地 executable、继承当前环境，也不隔离子进程树，所以 manifest 必须视为可执行代码并先审查。file client 只读取 JSON。

比较 fingerprint 覆盖非空 `caseId`、canonical diff、receipt、总 verdict 及每条规则 status/code，防止把过期/串线结果误判为 agreement。任何不同只标记 `unresolved-divergence`。runner failure 与语义 divergence 分开。最小化器对规则和五域效果做 ddmin，并通过调用方 predicate 保持目标现象。

Completeness 是生产者声明。adapter 能证明规范化与派生过程确定，但无法单独证明生产者捕获了全局状态。
