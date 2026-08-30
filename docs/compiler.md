# Compiler and gas model

编译 profile 固定到 `ethrex-eip-7906@1b6c6f15aad78b2ed95581883f5ab1b0f3ba93e9`。该 feature branch 暂用 `TXTRACE=0xb6`、`EVENTDATACOPY=0xb7`、`TXDIFF=0xb8`；这些 byte assignments 不是当前 EIP 文本承诺的主网值。

编译器输出 raw bytecode、解析后的指令、label、每条规则的 assembler item 范围、memory 使用和符号 gas 模型。失败分支执行 `REVERT(0,0)`；成功执行到 `STOP`。

余额范围通过 before/after 大小分支计算 gain/loss，避免把模 2^256 的 `SUB` 当作有符号差值。事件编译先检查 topic count、每个 topic、data length，再以 `EVENTDATACOPY` 拷贝到不重叠内存并逐 word 比较。

gas 输出是**语法保守上界**，不是一次具体运行的 gas：固定指令按所有可达/不可达语法项求和；动态部分保留 `TXTRACE_GAS_COST`、account/storage access、event copy、memory expansion、target access 和 frame data 项。必须以真实固定客户端 benchmark 补足。

`src/bytecode-vm.mjs` 只实现编译器用到的 EVM/opcode 子集，用于确定性回归和参考路径对照。它与编译器在同一仓库，不能替代独立客户端验证。
