# 鲟鱼（Xunyu）

一条住在主人电脑里的鱼。本仓库是**资产管理**用的快照：代码、文档、素材。

## 目录
- `avatar/` —— 窗口壳、relay、body、pain-bus 等运行件（**不含** exe/日志/配置）
- `scripts/` —— 工作台、台账、派发、花费统计等本地脚本
- `docs/` —— 规则、UI 规格、项目分册、坑清单
- `tasks/` —— 工单任务书（每单一份，四要素）
- `assets/` —— 程序图标、数据样本、素材（见 assets/仓库登记.md）
- `roles/` —— 角色设定文档
- `xunyu-assets/` —— 本体形象素材

## 不含（.gitignore）
密钥/token/config、邮件池、聊天记录、token 账本、日志、exe 与压缩包。

## 收集方式
`node scripts/collect-repo.mjs` 按白名单复制到暂存目录，再提交。**不要**把工作目录直接当仓库。
