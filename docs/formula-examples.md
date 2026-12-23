# 多变量公式与独立算例

`checkFormulaExamples(expression, count, samples, options?)` 在本地验证 1–8 个同量纲输入的标量公式，变量按物件顺序为 `a` 至 `h`。`samples` 是 2–24 个输入互不重复的 `{values: number[], expected: number}`；每行 `values` 长度必须等于 `count`。所有输入和预期均为绝对值不超过 1e9 的有限数。每式沿用 `compileExpression` 的长度、节点和深度限制，无动态代码执行。名称必须来自所声明变量；公式必须引用至少一个变量，且输出量纲与输入一致。常数字面量在加减中按同量纲解释，在乘除中作为无量纲系数；不同物理单位的换算和外部物理数据不由此校验。

返回 `{formula, original, corrected, passed, checked, method, rows}`。`method: 'examples'` 表示原式在所有给定样例上通过；每行包含 `values`、`expected`、`before` 和 `after`。分数对比容差为 `1e-10 * max(1, |实际|, |预期|)`，允许舍入误差，也意味着容差内的差异无法区分。公式在任一样例上除零或得到非有限数、无效语法、未知变量或输出量纲错误均直接拒绝。

默认不修改公式。只有调用方明确声明关系为仿射且设置 `{allowAffineRepair:true}` 时，原式与样例不符才尝试修复。拟合只使用前 `count + 1` 个点，至少还须一个不同的留出点；所有留出点都必须通过。列缩放后消元主元小于 `1e-9`、秩不足、系数绝对值超过 1e12、非有限计算或任一训练点及留出点不通过均拒绝。修复结果的 `method` 是 `affine`、`corrected` 为 `true`，`before` 保留原读数。有限样例通过并不证明关系在未见输入或真实世界成立；线性声明也只是调用方的假设。

`splitFormulaPrompt(text, count)` 解析尾部唯一的 `验算：` 段并返回 `{prompt, samples, allowAffineRepair}`。`prompt` 不包含该验算段，可用于向模型提交题目；算例由调用方保留用于检查。每行格式为逗号分隔的输入、`→`、预期结果，行与行之间使用中文或英文分号或换行；最多 4096 个字符。只有提示正文中独立成句的 `假定线性`、`假定仿射` 或 `仿射` 开启修复，反向表述会取消授权。调用方应确认正文中没有自行重复写入保密算例，解析器只剥离明确标识的尾部验算段。

```ts
const {prompt, samples, allowAffineRepair} = splitFormulaPrompt(
  '新增指标：用第一项的两倍加第二项再减第三项。假定线性。验算：0,0,0→0；1,0,0→2；0,1,0→1；0,0,1→-1；4,8,5→11', 3,
)
// 只发送 prompt 给模型，候选公式由模型返回。
const result = checkFormulaExamples('a+b-c', 3, samples, {allowAffineRepair})
// result.corrected === true，留出点也已检查。
```

输入仅应为普通 JSON 数据；存取器和稀疏数组被拒绝。JavaScript Proxy 的反射陷阱不构成沙箱。输入上限、8 变量与 24 样例共同限定计算量；此接口不请求外部服务或改变场景。
