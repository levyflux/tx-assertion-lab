# tx-assertion-lab

EIP-7906 交易结果断言编译器、参考解释器与跨客户端一致性实验室。

项目解决的问题不是“再模拟一次交易”，而是把钱包、智能账户和协议对**最终结果的允许边界**写成确定性策略，并验证三个执行路径是否一致：

```text
reference(policy, canonical_diff)
  == test_evm(compile(policy), canonical_diff)
  == participating_clients(frame_transaction)
```

## 状态与边界

**研究级完整原型；不是生产安全软件，也不是主网兼容承诺。**

已实现：

- 严格、版本化的策略 IR 与 canonical diff；
- `accountShield`、`balanceDelta`、`storageTransition`、`codeTransition`、`deployment`、`eventPattern` 六类规则；
- 五个效果域的显式 completeness 与 default-deny；
- `pass` / `fail` / fail-closed `indeterminate`；
- EIP-7906 字节码编译器、指令清单和符号 gas 上界；
- 独立的小型测试 EVM，用于比较参考解释器与编译产物；
- EIP-8141/EIP-7906 `POST_TX` 后缀与必需目标结构校验；
- execution-specs/ethrex 快照桥接格式、命令/文件客户端 runner；
- 差异分类、receipt/diff/verdict 对比与 delta-debugging 最小化；
- JSON Schema、CLI、示例及自动化测试。

尚未被证据证明：

- 没有真实运行 execution-specs 或 ethrex；当前 adapter 是明确的快照交换契约，仍需客户端侧 shim；
- 没有证明目标账户强制携带且不可替换 assertion frame；结构检查无法替代账户代码/状态证明；
- 没有测得真实客户端 gas 分布；`TXTRACE_GAS_COST` 等上游值仍未定；
- `deployment` 只断言“空代码哈希 → 指定代码哈希”，不证明变化来自 `CREATE/CREATE2`；
- 测试 EVM 是编译器测试 oracle，不是第三方客户端或共识证明。

## 快速开始

需要 Node.js 22+，无第三方运行依赖。

```bash
npm test
npm run example
npm run compile:example
npm run frames:example
npm run differential:example
```

CLI：

```bash
node ./src/cli.mjs evaluate --policy ./examples/shield-policy.json --diff ./examples/shield-diff.json
node ./src/cli.mjs inspect-compile --policy ./examples/compiled-policy.json
node ./src/cli.mjs compile --policy ./examples/compiled-policy.json
node ./src/cli.mjs validate-frames --transaction ./examples/frames.json --required-target 0x5555555555555555555555555555555555555555
node ./src/cli.mjs differential --policy ./examples/differential-policy.json --vector ./test/fixtures/differential-vector.json --manifest ./examples/clients.json
```

退出码：`0` 成功/通过，`1` 输入无效，`2` 确定失败/不可忠实编译/客户端分歧，`3` 证据不完整或 runner 失败。

## 能力矩阵

| 策略 | 参考解释器 | 固定 profile 编译 | 主要边界 |
| --- | --- | --- | --- |
| `accountShield` | 是 | 是 | 仅净状态，不可见“改后恢复” |
| `balanceDelta/raw` | 是 | 是 | 编译器使用无符号分支避免 int256 wrap |
| `balanceDelta/excludingGasPrecharge` | 是 | 拒绝 | 尚无已证明安全的 257-bit 加法实现 |
| `storageTransition` | 是 | 是 | 精确 before/after |
| `codeTransition` | 是 | 是 | 精确代码哈希迁移 |
| `deployment` | 是 | 是 | 只证明空代码哈希迁移，不证明来源 |
| `eventPattern` | 是 | 是 | emitter-local occurrence、精确 topics/data |

全局 default-deny 编译支持 balances、storage、events 的可枚举子集。nonce-only 与任意 code change 无全局枚举能力时会拒绝编译；允许零余额变化的 balance 规则也不能靠计数完整证明，因此拒绝。编译器从不静默弱化策略。

## 额外交易成本

离线解释器与 differential runner 不增加链上成本。链上 `POST_TX` 断言会增加：EIP-8141 每 frame 固有成本（当前草案为 475 gas）、frame data、断言目标访问、断言字节码、`TXTRACE`/`TXDIFF`/事件数据访问和内存扩展。

编译产物输出符号上界，不伪造总价。当前 EIP 文本未固定 `TXTRACE_GAS_COST`，opcode byte 也由固定 ethrex feature-branch profile 临时提供；真实成本必须在固定客户端上测量。

## 安全模型

- `pass` 只表示策略在声明的证据模型上通过，不等于交易整体安全。
- completeness=false 永远不是“没有变化”，需要该域的规则会变成 `indeterminate`。
- 任意客户端分歧先标记为 `unresolved-divergence`；没有权威期望与可复现证据前，不标记客户端 bug。
- command-mode manifest 会执行本地命令。只运行自己审查过的 manifest；runner 不提供进程级沙箱。
- 客户端声称的 completeness 由 adapter 继承，转换只能证明确定性派生，不能证明捕获范围完整。

## 目录

```text
src/normalize.mjs      策略与 canonical diff 验证
src/evaluate.mjs       参考语义与 verdict
src/compiler.mjs       固定 profile 的 EVM 字节码编译器
src/bytecode-vm.mjs    编译器子集测试 EVM
src/adapters.mjs       快照/规范化结果适配
src/differential.mjs   多客户端 runner 与比较
src/minimize.mjs       分歧用例最小化
src/frames.mjs         POST_TX 结构约束
schemas/               输入交换 Schema
docs/                  语义、规范锁、适配和审查记录
test/                  单元、性质、CLI、失败路径测试
```

进一步阅读：[语义](docs/semantics.md)、[编译器与 gas](docs/compiler.md)、[客户端适配](docs/adapters.md)、[规范锁](docs/spec-lock.md)、[三轮审查](docs/review-ledger.md)。

## 项目价值与继续投资门槛

目标用户是执行客户端/EIP 实现者、智能账户与钱包安全工程师、协议审计人员。价值来自可复现的规范问题、最小一致性向量和上游贡献，而不是代码量。当前原型证明架构可执行；下一道价值门槛仍是：至少接入一个真实客户端、形成公开可复现向量，并让 EIP/客户端维护者实质讨论或接受。

本项目采用 [Apache License 2.0](LICENSE)，允许商业使用、修改与分发，并包含明确的贡献者专利授权；使用者仍须遵守许可证中的通知、变更声明及其他条件。
