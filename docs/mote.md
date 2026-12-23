# Mote 能为 Forma 做什么

截至 2026-12-23，核对版本为 [3merillon/mote 的 874911a](https://github.com/3merillon/mote/tree/874911a89ce10bebf8ec249afe9793b22275d2b8)。可将 Mote 作为大范围自然环境的候选渲染后端。默认路径继续允许轻量的 GPU 光栅化或 CPU 软件绘制。应用中的物品身份、业务状态、尺寸判定和写入权限保留在 Forma。

可以打开[交互剖面](http://127.0.0.1:5350/lab.html?scene=trail&explain=field)。调节坡度，再把场值倍率从 1 拖到 10。

## 一块斜坡，三种表示

将坡面写成 `y = m x`，设正侧在坡上。采样点是 `(0, 1)`，长度单位为米。

| 表示 | 如何回答问题 | 坡度为 1 时 |
| --- | --- | --- |
| 一般标量场 | 取 `F(x,y) = k (y − m x)`。只要 k 为正，零面与内外关系不变 | k 为 1 时场值是 1，k 为 10 时是 10 |
| 有符号距离场 SDF | 到最近表面的欧氏距离带上符号。此平面为 `(y − m x) / √(1 + m²)` | 两个倍率下均为 +0.7071 m |
| 三维高斯表示 | 用具有空间范围、方向和外观属性的高斯体表示场景，投影并合成像素 | 能画出坡面，单凭这些像素不能保证得出 0.7071 m 的净空 |

一般体渲染中的密度还可以是非负的消光系数，表面须另选等值阈值。表中的正负和零面对应 [Mote 的场约定](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/shaders/field.wgsl#L1-L15)。同一形状可以有许多标量场表示。标准 SDF 额外保留距离的尺度，离散采样、形变或组合后需要重新检查误差。参见 [DeepSDF 对有符号距离的说明](https://arxiv.org/abs/1901.05103)。

[经典 3D Gaussian Splatting](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/) 通过标定视图、几何与外观优化获得各向异性高斯体，再按可见性合成。Mote 从程序生成的场提取表面点，在生成时求方向和材质，绘制时通过深度与编号选取可见点。两者都使用 splat，场景的来源、如何处理遮挡和能否直接用于测距有差异。[生成过程](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/shaders/emit.wgsl#L1-L9)和[可见性算法](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/shaders/splat.wgsl#L1-L12)都可以独立查看。

## 已经落在原型里的部分

在步道中，`sampleSurface` 从高度函数采样坐标、有限差分法线和颜色。运动时和停下后分别使用不同密度。不可变点集在 WebGL2 中重复使用，CPU 可以在 Canvas 2D 上使用自己的深度缓冲区绘制同一批点。采样点用带径向亮度变化的不透明圆盘表示。路线沿地表投影，圈长由业务数据给出。画廊和摆钟则使用共享实体，两个后端分别使用 WebGL2 网格以及 Rust / WebAssembly 解析几何和距离场算子。

这是一份独立实现。仅覆盖单值高度场、两个整体采样级别及有限视角。没有移植 Mote 的八叉细分、体积地形、行星坐标、连续父子过渡或 WebGPU 原子写入。也未引入照片训练的 3DGS、Mote 的代码或素材。调节相机不会改变验算读数。

## 源码中值得复用的设计

| Mote 的做法 | Forma 可验证的下一步 |
| --- | --- |
| [由父块补充细节](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/shaders/field.wgsl#L4-L15) | 世界种子、尺度和局部编辑形成缓存键。只有视线附近的小块新增细节。用户返回同一地点应得到同一地形，物件 ID 保持稳定。 |
| [按屏幕误差和预测视点排序](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/shaders/choose.wgsl#L1-L12)，[独立调度后台生成](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/gpu/governor.ts#L1-L12) | 拿取中的物件和垂直测量优先。在给定内存和帧时间内逐块补充背景，细节不足时保留粗表示。记录完工延迟和过渡裂缝。 |
| [按页剔除遮挡](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/shaders/behind.wgsl#L1-L8) | 遮挡只影响绘制。被挡住的物件仍参与业务约束，不能从订单或碰撞检测中消失。 |
| [通过独立逐像素射线作参照](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/shaders/check-exact.wgsl#L1-L15) | 对同一相机分别检查漏点、遮挡次序、深度误差和拾取对象。A4 已将独立参照用于业务结果，完整的视觉误差门槛仍待实现。 |

## 怎样接入原版

1. 先把 [Mote 的 Scene 与 GPU 缓冲区](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/scene/scene.ts) 放进可选环境层。只在支持的设备、需要大范围体积地形的场景按需加载。不要把渲染页号或 splat 编号作为长期对象标识。
2. 对齐米制坐标、局部原点、相机和深度约定。返回带帧版本的颜色、深度、区块标识。与近景网格或 SDF 合成时，检查远近互遮、透明边缘和上下文丢失。设备降级沿用用户的世界版本和应用状态。
3. 对同一条路线和同一画质目标，对照启动延迟、显示帧时间、运动像素数、细节收敛、内存、水位下降后的拾取一致性与整机能耗，再决定启用范围。换渲染后端不能改变任何数值校验或提交权限。

该版本的 [package.json](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/package.json) 标为私有应用包。直接引用需要适配其内部接口。移入代码前还应核对 [MIT 许可](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/LICENSE)和[上采样器的独立声明](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/gpu/LICENSE-pmndrs-upscaler.txt)。

## 硬件门槛与本机实测

作者在 [README](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/README.md#requirements) 中列出桌面 Chrome 或 Edge 157+，1080p 约需 4.2 GB GPU 内存，其中地形存储约 3.1 GB。容量与设备上限有关，见[地形分配逻辑](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/world/ground.ts#L24-L48)。这些数字来自作者。

在 Apple M4 和 Chrome 159.0.8154.113 上，`npm run check:webgpu` 依据[设备检查代码](https://github.com/3merillon/mote/blob/874911a89ce10bebf8ec249afe9793b22275d2b8/src/gpu/device.ts#L6-L28)复查四项功能，均可用。工作组共享内存上限 32 KiB，所需 25 KiB，非回退设备的申请成功。没有加载上游地形或测试原版速度。Forma 的 WebGL2 实测与这项 WebGPU 设备检查分开记录。
