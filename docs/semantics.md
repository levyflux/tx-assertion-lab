# Reference semantics

## Verdict lattice

```text
definite violation -> fail
no violation + missing required evidence -> indeterminate
all rules pass + every deny domain complete -> pass
```

`fail` 优先于 `indeterminate`，但所有缺失证据仍保留在 findings 中。

## Canonical diff

模型记录 balances、storage、code、nonce、events 五类最终效果。地址/bytes 小写化，数量转十进制字符串，状态项排序，净零项移除，资源重复项拒绝；事件保留顺序。每域必须显式声明 completeness。`false` 表示未建立完整枚举，不表示空集合。

`accountShield` 认领指定地址的全部已观察净状态效果；`balanceDelta`、`storageTransition`、代码规则认领对应资源；`eventPattern` 按 emitter-local occurrence 选择事件、再认领其 global index。规则间重复认领或 shield 重叠会在规范化阶段拒绝。

`unmatched.<domain> = deny` 同时要求：不存在未认领效果，并且该域完整。否则分别 `fail` 或 `indeterminate`。

## Rule precision

- `accountShield`：余额、storage、code、nonce 均无净变化。中间写入后恢复不可见。
- `balanceDelta`：`after-before`；`excludingGasPrecharge` 对 payer 加回预扣 gas。缺少 payer 元数据即 indeterminate。
- `storageTransition`：指定 address/slot 的 before/after 精确相等。
- `codeTransition`：指定地址代码哈希 before/after 精确相等。
- `deployment`：为了 IR 兼容保留此名，语义仅为 empty-code-hash 到指定 codeHash 的迁移。它不证明 CREATE/CREATE2 provenance，也不能排除导致相同哈希迁移的其他机制。
- `eventPattern`：指定 emitter 的第 N 个事件必须精确匹配 topic 数组和 data。

## Observability boundary

离线 canonical diff 能表达的全局事实多于草案 opcode 可枚举的事实。`TXDIFF` 可直接查询地址，但 `TXTRACE` 目前不能全局枚举任意 nonce-only/codehash change。编译器因此逐项报告能力并拒绝无法忠实执行的策略。

JSON Schema 用于工具互操作；运行时规范化器仍是语义验证源，另外检查 uint256/int256 范围、min≤max、实际迁移和重复认领等跨字段约束。
