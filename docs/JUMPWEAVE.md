# 跳织 / Jumpweave

一个很窄的路线整理器：输入是平面 SVG 内 1–16 个独立的、同颜色同线宽的 manual_stitch 路径。每块只能是一段由绝对 M/L 坐标组成的有序针迹；其内部点与方向保持不变。使用者可固定“先 A 后 B”的关系，并指定整张 SVG 坐标系内的起针原点。界面比较原文件顺序与子集动态规划找出的顺序，显示逐段块间直线距离；相等成本解按输入次序稳定择一。

SVG 导入不执行脚本或外部资源。只接受根元素直属路径、有限的毫米画幅与 viewBox、同色同线宽、fill="none"、唯一简单 ID 和画幅内坐标；拒绝 transform、分组、曲线、闭合路径、多色、多线宽、未知命令/属性和未知 Ink/Stitch 设置。失败导入不替换现有项目。实现细节及依据见 [Jumpweave Ink/Stitch source note](JUMPWEAVE-SOURCES.md)。

导出把原有 path 元素按选定次序移到 SVG 根元素中，不重写其 d 几何；同时为这些路径明确输出 inkstitch:ties="3"、inkstitch:force_lock_stitches="false"，并把全局 inkstitch:collapse_len_mm 与 inkstitch:min_stitch_len_mm 设为 0。此窄配置只对来源审阅的 Ink/Stitch 手工针迹分支提供设置层面的可追踪解释；EVERONE 未运行 Ink/Stitch、生成机台文件、模拟或实绣。首个块起点是几何跳转目标，不能当成机针在该点已落下。路径解析、短针/重复针过滤、下游写出和机器实际运动仍由 Ink/Stitch/机台决定。

“块间距离减少”只比较原点→首块入口以及每个块出口→下一块入口的有限平面直线毫米长度；不计块内针迹长度，不回终点到起点，不含布料变形、剪线、锁针、跳针避障、机台加速度、时间或实绣质量。没有宣称任意矢量自动路由或刺绣工艺优化。
