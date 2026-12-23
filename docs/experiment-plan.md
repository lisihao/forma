# 有限网格实验计划

`solveExperiment(plan)` 对一至三个决策变量的有限网格穷举；`verifyExperiment(plan, result, oracle?)` 逆序再次遍历，检查计数、可行性和最优值，接受任何同分最优点。它们从 `src/modeling/experiment-plan.ts` 导出。JSON 格式可参考 [`solar-storage.json`](../examples/exploration/solar-storage.json)、[`box.json`](../examples/exploration/box.json) 和 [`fall-energy.json`](../examples/exploration/fall-energy.json)。

计划包含 `variables`、`inputs`、`objective` 和 `constraints`。每个变量给出 `unit`、`min`、`max`、`step`；输入给出 `unit`、`value`；目标给出 `direction`（`min` 或 `max`）、`formula`、`unit`；约束是单个比较表达式字符串。网格从 min 起每次加 step，取不超过 max 的点；max 无须恰好落在网格上。变量和输入名以英文字母开头，后接字母、数字或下划线，最多 32 字符；函数名和对象原型名称不能作为变量名。

表达式支持加减乘除、括号以及现有解析器的 `abs`、`round`、`ceil`、`floor`、`min`、`max`；约束使用 `<=`、`>=`、`==`、`!=`、`<` 或 `>`。公式中不允许数字字面量，常数也应作为带单位的命名输入，例如 `two` 的值为 2、单位为 `1`。没有循环、动态代码或网络访问。各项运算使用 IEEE 754 双精度，最优值使用精确浮点比较，并非实数算术证明；约束比较两侧不同但差值落在约 8 个浮点精度单位以内时拒绝计算，例如 `0.1 + 0.2 == 0.3` 不会被静默判为不等。该保守检查不能识别所有累积误差，也不是十进制精确算术；近似阈值需由计划显式表达。即使某点不可行，也会计算该点全部公式，除零或其他非有限结果使整个求解失败。

单位为 `1` 或由字母开头的大小写敏感原子及 `*`、`/` 和整数指数（如 `kg*m^2/s^2`）构成的量纲表达式，乘除按从左到右处理，不支持单位括号。`1` 仅用于单独表示无量纲。加减、比较及目标声明必须量纲一致。原子是符号，不自动换算或认定别名；例如 `cm` 和 `m` 是不同原子。如需换算，应声明带相应量纲和值的命名输入并显式相乘。量纲一致并不证明换算系数或物理规律正确。

最多 100,000 个网格点、32 个输入、16 条约束；公式和约束的字符数之和乘以网格点数不得超过 20,000,000。网格边界和步长必须为绝对值不超过 1e9 的有限数字，其 JavaScript 十进制字符串最多六位小数且不能是指数记法；步长须为正。输入值同样限定为绝对值不超过 1e9 的有限数字。每个表达式遵守底层解析器的长度、节点及深度上限。该预算限制确定的输入规模和表达式工作量，并非墙上时间保证；主线程调用会同步阻塞，外部独立检查器的耗时不受此预算控制。非法计划、未知名称、量纲不符、预算超限和计算错误抛出错误；不能将这些错误解释为无解。

结果为 `{status, tested, feasible, best?}`。`optimal` 和 `infeasible` 只针对声明的离散网格及当前公式；前者的 `best` 含变量值和目标分数。`verifyExperiment` 返回 `{ok, reason, oracleChecked}`。可单独传入宿主持有的 `(values, inputs) => ({feasible, score?})` 作为第三参数，逐点对比可行性，并对可行点按相对/绝对混合容差 `1e-9 * max(1, |expected|, |actual|)` 对比分数。检查器应来自独立数据或实现，而非由生成计划者自己提供的自证样例。无 oracle 时，复算只能发现结果篡改和网格求解错误，不能独立验证计划本身；即便有 oracle，有限样本的一致性也不能证明真实世界满足假设或测量可靠。示例中的发电、价格和重力等均为演示假设，不是现场数据。

## 单点与人工验例

从 `src/modeling/experiment-evidence.ts` 导入 `evaluateExperiment` 和 `checkExperiment`。例如：

```js
const plan = {
  variables: {x: {unit: 'm', min: 0, max: 2, step: 1}},
  inputs: {cap: {unit: 'm', value: 1}},
  objective: {direction: 'max', formula: 'x', unit: 'm'},
  constraints: ['x <= cap'],
}
evaluateExperiment(plan, {x: 1}) // {score: 1, feasible: true, checks: [true]}
checkExperiment(plan, [
  {values: {x: 0}, score: 0, feasible: true},
  {values: {x: 2}, score: 2, feasible: false},
])
// {ok: true, total: 2, passed: 2, failed: 0, examples: [...]}
```

每条报告包括从零开始的 `index`、`ok`、`expected`、`actual` 和 `differences`（可能含 `score`、`feasible`）。样例分数和可行性须与结果严格相等；样例数量为 2–16，变量必须恰好是声明中的决策变量且位于网格上。示例可以来自调用方独立记录的数据；验例通过只能证明这些点与给定预期一致，不证明其他点、全局最优或物理假设。修改计划后须重新执行验例与穷举。检验器只接受普通数据对象与密集普通数组，拒绝存取器属性，不运行这些 getter；请先将外部输入解析为 JSON 数据。JavaScript Proxy 的反射陷阱以及调用方传入的函数并非沙箱，不能承诺无副作用。
